// Investigation agent (T16, DESIGN 5 "After the investigation agent", 7, 14).
// Gemini Pro gathers evidence with at most AGENT_MAX_TOOL_CALLS tool calls inside AGENT_TIMEOUT_MS.
// It never decides: it returns findings (URL + verbatim quote) and the pipeline re-runs signals and rules.
import { generateText, stepCountIs, tool } from 'ai';
import { z } from 'zod';
import { cachedCall, ProviderUnavailable } from '@/lib/cache';
import { AGENT_MAX_TOOL_CALLS, AGENT_TIMEOUT_MS, TTL_SECONDS } from '@/lib/config/thresholds';
import { fetchJson } from '@/lib/http';
import { generateStructured, proModel } from '@/lib/llm/vertex';
import { unwrapUrl } from '@/lib/collectors/crust';
import type {
  AgentFinding, AgentStep, Evidence, EvidenceBundle, NormalisedApplication, Signal, StreamEvent,
} from '@/lib/types';

type ToolName = Exclude<AgentStep['tool'], 'none'>;
type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const CRUST_BASE = 'https://api.crustdata.com';
const CRUST_VERSION = '2025-11-01';
const FIRECRAWL_SCRAPE = 'https://api.firecrawl.dev/v2/scrape';
const WEB_SEARCH_TIMEOUT_MS = 15_000;
const PERSON_RESULT_LIMIT = 3;
const MAX_SEARCH_RESULTS = 8;
const MAX_SCRAPE_CHARS = 8000;
const STEP_EVIDENCE_MAX = 3;
const QUOTE_PREVIEW_CHARS = 200;
const FOUND_MAX_CHARS = 160;

/** Signals the agent may try to resolve (DESIGN 5). */
export const AGENT_FLAGS = ['E1', 'E2', 'C5', 'A5', 'R1'] as const;

export interface ToolResult {
  /** Pages/records the tool returned. A finding may only cite one of these urls and quote its text. */
  items: { url: string; text: string }[];
  credits?: number;
}
export type ToolImpl = (input: Record<string, unknown>) => Promise<ToolResult>;
export type ToolImpls = Record<ToolName, ToolImpl>;

export interface RawFinding { signalId: string; resolves: boolean; summary: string; url: string; quote: string }

export interface AgentDeps {
  tools?: Partial<ToolImpls>;
  /**
   * The model loop. Calls `callTool(name, input)` as often as it likes: the budget is enforced there,
   * not here. The default implementation is Gemini Pro tool calling.
   */
  runLoop?: (a: {
    system: string;
    prompt: string;
    callTool: (name: ToolName, input: Record<string, unknown>) => Promise<string>;
    signal: AbortSignal;
  }) => Promise<void>;
  /** Turns the gathered tool output into raw findings. Default: generateStructured on Gemini Flash (reading task, keeps within the deadline). */
  extract?: (a: { system: string; prompt: string; slug: string }) => Promise<RawFinding[] | null>;
  timeoutMs?: number;
  maxToolCalls?: number;
}

let overrides: AgentDeps | null = null;
/** Tests inject mocks here; null restores the real implementation. */
export function setAgentRunner(d: AgentDeps | null): void {
  overrides = d;
}

// ---------------------------------------------------------------- real tools

function crustHeaders(endpoint: string): Record<string, string> {
  const k = process.env.CRUSTDATA_API_KEY;
  if (!k) throw new ProviderUnavailable('crustdata', endpoint, 'http_error', 401, 'missing key');
  return { Authorization: `Bearer ${k}`, 'x-api-version': CRUST_VERSION, 'content-type': 'application/json' };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}...` : s);

const realTools: ToolImpls = {
  async crustdata_web_search(input) {
    const query = String(input.query ?? '').trim();
    const endpoint = '/web/search/live';
    const body = { query, sources: ['web'] };
    const r = await cachedCall<Json>({
      provider: 'crustdata', endpoint, params: body, ttlSeconds: TTL_SECONDS.newsSearch,
      timeoutMs: WEB_SEARCH_TIMEOUT_MS,
      fetcher: async (signal) => {
        const res = await fetchJson<Json>(`${CRUST_BASE}${endpoint}`, {
          method: 'POST', signal, timeoutMs: WEB_SEARCH_TIMEOUT_MS, headers: crustHeaders(endpoint), body: JSON.stringify(body),
        });
        return { data: res.data, status: res.status, creditsUsed: body.sources.length };
      },
    });
    const rows: Json[] = Array.isArray(r.data?.results) ? r.data.results : [];
    const items = rows
      .filter((x) => x?.url && x?.title)
      .slice(0, MAX_SEARCH_RESULTS)
      .map((x) => ({ url: unwrapUrl(String(x.url)), text: `${x.title}. ${x.snippet ?? ''}`.trim() }));
    return { items, credits: r.creditsUsed };
  },

  async crustdata_person_search(input) {
    const name = String(input.name ?? '').trim();
    const company = String(input.company ?? '').trim();
    const endpoint = '/person/search';
    const conditions: Json[] = [{ field: 'basic_profile.name', type: '=', value: name }];
    if (company) conditions.push({ field: 'experience.employment_details.current.company_name', type: '(.)', value: company });
    const body = { filters: { op: 'and', conditions }, limit: PERSON_RESULT_LIMIT };
    const r = await cachedCall<Json>({
      provider: 'crustdata', endpoint, params: body, ttlSeconds: TTL_SECONDS.crustdataPerson,
      fetcher: async (signal) => {
        const res = await fetchJson<Json>(`${CRUST_BASE}${endpoint}`, {
          method: 'POST', signal, headers: crustHeaders(endpoint), body: JSON.stringify(body),
        });
        return { data: res.data, status: res.status, creditsUsed: res.data?.profiles?.length ? 0.33 : 0 };
      },
    });
    const profiles: Json[] = Array.isArray(r.data?.profiles) ? r.data.profiles : [];
    const items: ToolResult['items'] = [];
    for (const p of profiles) {
      const url = p?.social_handles?.professional_network_identifier?.profile_url;
      if (!url) continue;
      const cur: Json[] = p?.experience?.employment_details?.current ?? [];
      const jobs = cur.map((j) => `${j?.title ?? 'no title'} at ${j?.name ?? 'unknown employer'}`).join('; ');
      items.push({ url: String(url), text: `${p?.basic_profile?.name ?? name}: ${p?.basic_profile?.current_title ?? ''} | current: ${jobs || 'none listed'}` });
    }
    return { items, credits: r.creditsUsed };
  },

  async firecrawl_scrape(input) {
    const url = String(input.url ?? '').trim();
    const key = process.env.FIRECRAWL_API_KEY;
    const body = { url, formats: ['markdown'], onlyMainContent: true };
    const r = await cachedCall<Json>({
      provider: 'firecrawl', endpoint: '/v2/scrape', params: body, ttlSeconds: TTL_SECONDS.firecrawlPage,
      fetcher: async (signal) => {
        if (!key) throw new ProviderUnavailable('firecrawl', '/v2/scrape', 'http_error', 401, 'missing key');
        const res = await fetchJson<Json>(FIRECRAWL_SCRAPE, {
          method: 'POST', signal, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
        });
        const c = Number(res.data?.data?.metadata?.creditsUsed);
        return { data: res.data, status: res.status, creditsUsed: Number.isFinite(c) ? c : 1 };
      },
    });
    const md = r.data?.data?.markdown;
    const finalUrl = String(r.data?.data?.metadata?.url ?? url);
    if (typeof md !== 'string' || !md.trim()) return { items: [], credits: r.creditsUsed };
    const text = md.slice(0, MAX_SCRAPE_CHARS);
    const items = [{ url, text }];
    if (finalUrl !== url) items.push({ url: finalUrl, text });
    return { items, credits: r.creditsUsed };
  },
};

// ---------------------------------------------------------------- helpers

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const normUrl = (u: string) => u.trim().replace(/\/+$/, '');

function openFlags(signals: Signal[]): Signal[] {
  return signals.filter(
    (s) => (AGENT_FLAGS as readonly string[]).includes(s.id)
      && (s.status === 'WARN' || s.status === 'UNKNOWN' || (s.status === 'FAIL' && s.severity !== 'H')),
  );
}

const SYSTEM = [
  'You are an evidence-gathering assistant for a business verification team.',
  'You never approve or reject anything. You only look for public evidence that explains open flags.',
  'Use the tools sparingly: you have a hard budget of tool calls. Prefer precise queries.',
  'Only rely on what the tools return. If nothing supports a flag, say so.',
].join(' ');

function loopPrompt(app: NormalisedApplication, ev: EvidenceBundle, flags: Signal[], max: number): string {
  const founders = (app.founders ?? []).map((f) => f.name).join(', ');
  return [
    `Applicant: ${app.legalName} (trading as ${app.brand ?? 'n/a'}), website ${app.domain}.`,
    founders ? `Declared founders: ${founders}.` : '',
    ev.entity?.name ? `Closest company record found: ${ev.entity.name} (${ev.entity.confidence} confidence).` : 'No company record was found.',
    `Open flags (set "flag" on each tool call to the signal id you are targeting):`,
    ...flags.map((s) => `- ${s.id} ${s.label ?? ''} [${s.status}]: ${s.reason}`),
    `You may make at most ${max} tool calls in total. Then stop.`,
  ].filter(Boolean).join('\n');
}

const findingsSchema = z.object({
  findings: z.array(z.object({
    signalId: z.string(),
    resolves: z.boolean(),
    summary: z.string(),
    url: z.string(),
    quote: z.string(),
  })),
});

function extractPrompt(flags: Signal[], corpus: Map<string, string>): string {
  const docs = [...corpus.entries()].map(([url, text]) => `URL: ${url}\nTEXT: ${text}`).join('\n---\n');
  return [
    'For each open flag below, say whether the tool output resolves it.',
    'Set resolves=true only if a quoted line in the output directly shows the flag is a false alarm. Otherwise resolves=false and url/quote may be empty strings.',
    '"url" must be one of the URLs below and "quote" must be copied word for word from that URL\'s TEXT.',
    'Open flags:',
    ...flags.map((s) => `- ${s.id}: ${s.reason}`),
    'Tool output:',
    docs || '(none)',
  ].join('\n');
}

function validate(raw: RawFinding[], flags: Signal[], corpus: Map<string, string>, urlTool: Map<string, ToolName>): AgentFinding[] {
  const ids = new Set(flags.map((s) => s.id));
  const byUrl = new Map([...corpus].map(([u, t]) => [normUrl(u), t]));
  const out: AgentFinding[] = [];
  const seen = new Set<string>();
  for (const f of raw) {
    if (!f.resolves || !ids.has(f.signalId) || seen.has(f.signalId)) continue;
    const text = byUrl.get(normUrl(f.url));
    const quote = norm(f.quote ?? '');
    if (text === undefined || quote.length === 0 || !norm(text).includes(quote)) continue;
    seen.add(f.signalId);
    out.push({
      signalId: f.signalId,
      resolves: true,
      summary: f.summary,
      evidence: [{ source: `agent:${urlTool.get(normUrl(f.url)) ?? 'tool'}`, url: f.url, quote: f.quote.trim() }],
    });
  }
  return out;
}

const TOOL_NAMES: ToolName[] = ['crustdata_web_search', 'crustdata_person_search', 'firecrawl_scrape'];

// ---------------------------------------------------------------- default model calls

const realLoop: NonNullable<AgentDeps['runLoop']> = (async ({ system, prompt, callTool, signal }) => {
  process.env.AI_SDK_LOG_WARNINGS ??= 'false';
  const flag = z.string().optional().describe('Signal id this call targets, e.g. C5');
  let used = 0;
  const run = (name: ToolName) => async (input: Record<string, unknown>) => {
    used++;
    return callTool(name, input);
  };
  await generateText({
    model: proModel(),
    temperature: 0,
    system,
    prompt,
    abortSignal: signal,
    tools: {
      crustdata_web_search: tool({
        description: 'Search the web and news. Returns titles, snippets and URLs.',
        inputSchema: z.object({ query: z.string(), flag }),
        execute: run('crustdata_web_search'),
      }),
      crustdata_person_search: tool({
        description: 'Look up a person by full name and current company on the professional network database.',
        inputSchema: z.object({ name: z.string(), company: z.string(), flag }),
        execute: run('crustdata_person_search'),
      }),
      firecrawl_scrape: tool({
        description: 'Fetch one web page as markdown text.',
        inputSchema: z.object({ url: z.string(), flag }),
        execute: run('firecrawl_scrape'),
      }),
    },
    stopWhen: [stepCountIs(AGENT_MAX_TOOL_CALLS + 2), () => used >= AGENT_MAX_TOOL_CALLS],
  });
});

async function realExtract({ system, prompt, slug }: { system: string; prompt: string; slug: string }): Promise<RawFinding[] | null> {
  const r = await generateStructured({
    schema: findingsSchema, schemaName: 'agentFindings', prompt, system, model: 'flash',
    endpoint: 'agent-findings', fixtureSlug: slug,
  });
  return r ? r.findings : null;
}

// ---------------------------------------------------------------- main

export async function investigate(
  app: NormalisedApplication,
  ev: EvidenceBundle,
  signals: Signal[],
  emit: (e: StreamEvent) => void,
  caseId: string,
): Promise<{ findings: AgentFinding[]; steps: AgentStep[] }> {
  const flags = openFlags(signals);
  if (flags.length === 0) return { findings: [], steps: [] };

  const d = overrides ?? {};
  const tools: ToolImpls = { ...realTools, ...(d.tools ?? {}) };
  const maxCalls = d.maxToolCalls ?? AGENT_MAX_TOOL_CALLS;
  const timeoutMs = d.timeoutMs ?? AGENT_TIMEOUT_MS;
  const loop = d.runLoop ?? realLoop;
  const extract = d.extract ?? realExtract;

  const steps: AgentStep[] = [];
  const corpus = new Map<string, string>();
  const urlTool = new Map<string, ToolName>();
  const ac = new AbortController();
  const deadline = new Promise<'timeout'>((res) => {
    const t = setTimeout(() => { ac.abort(); res('timeout'); }, timeoutMs);
    ac.signal.addEventListener('abort', () => clearTimeout(t), { once: true });
  });
  const finish = () => ac.abort();

  const callTool = async (name: ToolName, input: Record<string, unknown>): Promise<string> => {
    if (!TOOL_NAMES.includes(name) || ac.signal.aborted) return 'Tool budget exhausted. Stop and answer.';
    if (steps.length >= maxCalls) return 'Tool budget exhausted. Stop and answer.';
    const index = steps.length + 1;
    const flag = typeof input.flag === 'string' ? input.flag : undefined;
    const { flag: _flag, ...clean } = input;
    void _flag;
    const step: AgentStep = { index, tool: name, input: clean, flag, found: '', evidence: [], ms: 0 };
    steps.push(step); // reserve the slot before awaiting so parallel calls cannot exceed the budget
    const t0 = Date.now();
    let reply: string;
    try {
      const r = await Promise.race([
        tools[name](clean),
        deadline.then(() => { throw new Error('agent timeout'); }),
      ]);
      for (const it of r.items) {
        corpus.set(it.url, it.text);
        urlTool.set(normUrl(it.url), name);
      }
      step.evidence = r.items.slice(0, STEP_EVIDENCE_MAX).map<Evidence>((it) => ({
        source: `agent:${name}`, url: it.url, quote: clip(it.text, QUOTE_PREVIEW_CHARS),
      }));
      step.found = r.items.length === 0 ? 'nothing found' : clip(`${r.items.length} result(s): ${r.items[0].text}`, FOUND_MAX_CHARS);
      reply = r.items.length === 0
        ? 'No results.'
        : r.items.map((it) => `URL: ${it.url}\n${it.text}`).join('\n---\n');
    } catch (e) {
      step.found = e instanceof ProviderUnavailable ? 'unavailable' : e instanceof Error && e.message === 'agent timeout' ? 'timed out' : 'unavailable';
      reply = 'Tool unavailable. Try another approach or stop.';
    }
    step.ms = Date.now() - t0;
    emit({ type: 'agent_step', caseId, step: { ...step }, at: Date.now() });
    return reply;
  };

  const work = (async () => {
    await loop({ system: SYSTEM, prompt: loopPrompt(app, ev, flags, maxCalls), callTool, signal: ac.signal });
    if (ac.signal.aborted || corpus.size === 0) return [] as AgentFinding[];
    const raw = await extract({ system: SYSTEM, prompt: extractPrompt(flags, corpus), slug: `agent-${app.domain.replace(/[^a-z0-9]+/g, '-')}` });
    return raw ? validate(raw, flags, corpus, urlTool) : [];
  })().catch(() => [] as AgentFinding[]); // failures degrade: no findings, the flags stay open

  const outcome = await Promise.race([work, deadline]);
  const findings = outcome === 'timeout' ? [] : outcome;
  finish();

  // Steps still in flight when the deadline hit are closed out as timed out.
  for (const step of steps) {
    if (step.found !== '') continue;
    step.found = 'timed out';
    emit({ type: 'agent_step', caseId, step: { ...step }, at: Date.now() });
  }

  for (const f of findings) {
    const url = f.evidence[0]?.url;
    const step = steps.find((s) => s.evidence.some((e) => e.url === url) || (url && urlTool.get(normUrl(url)) === s.tool && s.found !== 'unavailable'));
    if (step) {
      step.resolvedFlag = f.signalId;
      step.evidence = [...f.evidence, ...step.evidence.filter((e) => e.url !== url)];
      emit({ type: 'agent_step', caseId, step: { ...step }, at: Date.now() });
    }
  }
  return { findings, steps };
}

export const agentHooks = { investigate };
