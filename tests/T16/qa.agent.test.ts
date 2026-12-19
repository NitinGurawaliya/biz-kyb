import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { ProviderUnavailable } from '@/lib/cache';
import { investigate, setAgentRunner, type ToolImpls } from '@/lib/agent/investigate';
import { InvestigationTimeline } from '@/components/agent/InvestigationTimeline';
import { C5 } from '@/lib/signals/claims';
import { decide } from '@/lib/rules';
import type { AgentStep, EvidenceBundle, NormalisedApplication, Signal, StreamEvent } from '@/lib/types';

const ROOT = process.cwd();
const app: NormalisedApplication = {
  legalName: 'Acme Pvt Ltd', brand: 'Acme', website: 'https://acme.in', contactEmail: 'a@acme.in',
  declaredCategory: 'beauty', founders: [{ name: 'Jane Doe' }], domain: 'acme.in', emailDomain: 'acme.in', isFreeEmail: false,
} as NormalisedApplication;
const sig = (id: string, status: Signal['status'], severity: Signal['severity'] = 'M'): Signal => ({
  id, group: 'C', status, severity, reason: `${id} open`, evidence: [{ source: 't', quote: 'q' }],
} as Signal);
const ev = (): EvidenceBundle => ({
  founders: [{ queryName: 'Jane Doe', found: false, currentlyAtCompany: false, evidence: [] }],
} as EvidenceBundle);
const URL1 = 'https://src.example/a';
const TEXT = 'Jane Doe is co-founder at Acme. Second line here.';
const tools = (over: Partial<ToolImpls> = {}): Partial<ToolImpls> => ({
  crustdata_web_search: async () => ({ items: [{ url: URL1, text: TEXT }] }),
  crustdata_person_search: async () => ({ items: [{ url: URL1, text: TEXT }] }),
  firecrawl_scrape: async () => ({ items: [{ url: URL1, text: TEXT }] }),
  ...over,
});

afterEach(() => setAgentRunner(null));

describe('T16 QA', () => {
  it('hard cap 3, sequential, model requests 5', async () => {
    let exec = 0;
    setAgentRunner({
      tools: tools({ firecrawl_scrape: async () => (exec++, { items: [] }) }),
      runLoop: async ({ callTool }) => { for (let i = 0; i < 5; i++) await callTool('firecrawl_scrape', { url: `https://x/${i}` }); },
      extract: async () => [],
    });
    const r = await investigate(app, ev(), [sig('C5', 'WARN')], () => {}, 'c');
    expect(exec).toBe(3);
    expect(r.steps).toHaveLength(3);
  });

  it('hard cap 3, parallel, mixed tools, model requests 5', async () => {
    let exec = 0;
    const t = async () => (exec++, { items: [] });
    setAgentRunner({
      tools: tools({ firecrawl_scrape: t, crustdata_web_search: t, crustdata_person_search: t }),
      runLoop: async ({ callTool }) => {
        await Promise.all([
          callTool('firecrawl_scrape', { url: 'a' }), callTool('crustdata_web_search', { query: 'b' }),
          callTool('crustdata_person_search', { name: 'c', company: 'd' }), callTool('firecrawl_scrape', { url: 'e' }),
          callTool('crustdata_web_search', { query: 'f' }),
        ]);
      },
      extract: async () => [],
    });
    const r = await investigate(app, ev(), [sig('C5', 'WARN')], () => {}, 'c');
    expect(exec).toBe(3);
    expect(r.steps).toHaveLength(3);
  });

  it('deadline: first tool hangs, resolves near timeoutMs with partial steps', async () => {
    setAgentRunner({
      timeoutMs: 150,
      tools: tools({ crustdata_web_search: () => new Promise(() => {}) }),
      runLoop: async ({ callTool }) => { await callTool('crustdata_web_search', { query: 'hang' }); await callTool('firecrawl_scrape', { url: 'x' }); },
      extract: async () => { throw new Error('unreachable'); },
    });
    const t0 = Date.now();
    const r = await investigate(app, ev(), [sig('C5', 'WARN')], () => {}, 'c');
    const dt = Date.now() - t0;
    expect(dt).toBeGreaterThanOrEqual(100);
    expect(dt).toBeLessThan(150 + 400);
    expect(r.findings).toEqual([]);
    expect(r.steps.length).toBeGreaterThanOrEqual(1);
    expect(r.steps[0].found).toBe('timed out');
  });

  it('deadline: model loop itself hangs (never calls tools)', async () => {
    setAgentRunner({ timeoutMs: 100, runLoop: () => new Promise(() => {}) });
    const t0 = Date.now();
    const r = await investigate(app, ev(), [sig('C5', 'WARN')], () => {}, 'c');
    expect(Date.now() - t0).toBeLessThan(500);
    expect(r).toEqual({ findings: [], steps: [] });
  });

  it('drops hallucinated url, non-substring quote, quote from a different url, non-open flag', async () => {
    setAgentRunner({
      tools: tools({ crustdata_web_search: async () => ({ items: [{ url: URL1, text: TEXT }, { url: 'https://src.example/b', text: 'unrelated page' }] }) }),
      runLoop: async ({ callTool }) => void (await callTool('crustdata_web_search', { query: 'q', flag: 'C5' })),
      extract: async () => [
        { signalId: 'C5', resolves: true, summary: 's', url: 'https://nope.example', quote: 'Jane Doe is co-founder' },
        { signalId: 'C5', resolves: true, summary: 's', url: URL1, quote: 'Jane Doe is the CEO' },
        { signalId: 'C5', resolves: true, summary: 's', url: 'https://src.example/b', quote: 'Jane Doe is co-founder' },
        { signalId: 'A5', resolves: true, summary: 's', url: URL1, quote: 'Jane Doe is co-founder' },
        { signalId: 'C5', resolves: true, summary: 's', url: URL1, quote: '' },
      ],
    });
    const r = await investigate(app, ev(), [sig('C5', 'WARN')], () => {}, 'c');
    expect(r.findings).toEqual([]);
  });

  it('valid C5 finding flips C5 and REFER -> APPROVE; no decision field; module does not import rules', async () => {
    setAgentRunner({
      tools: tools(),
      runLoop: async ({ callTool }) => void (await callTool('crustdata_person_search', { name: 'Jane Doe', company: 'Acme', flag: 'C5' })),
      extract: async () => [{ signalId: 'C5', resolves: true, summary: 'cofounder', url: URL1, quote: 'Jane Doe is co-founder at Acme' }],
    });
    const bundle = ev();
    const before = C5(app, bundle);
    expect(before.status).toBe('WARN');
    const other = sig('B2', 'WARN'); expect(decide([before, other]).decision).toBe('REFER');
    const r = await investigate(app, bundle, [before], () => {}, 'c');
    expect(Object.keys(r).sort()).toEqual(['findings', 'steps']);
    expect(r).not.toHaveProperty('decision');
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0].evidence[0].url).toBe(URL1);
    const after = C5(app, { ...bundle, agentFindings: r.findings });
    expect(after.status).toBe('PASS');
    expect(decide([after, other]).decision).toBe('APPROVE');
    const src = readFileSync(join(ROOT, 'lib/agent/investigate.ts'), 'utf8');
    expect(src).not.toMatch(/from ['"][^'"]*(rules|decide)['"]/);
  });

  it('no open flags -> no model, no tool call, no events', async () => {
    let n = 0;
    setAgentRunner({
      tools: tools({ firecrawl_scrape: async () => (n++, { items: [] }) }),
      runLoop: async () => void n++, extract: async () => (n++, []),
    });
    const events: StreamEvent[] = [];
    const r = await investigate(app, ev(), [sig('C5', 'PASS'), sig('E1', 'FAIL', 'H'), sig('B2', 'WARN')], (e) => events.push(e), 'c');
    expect(n).toBe(0);
    expect(events).toEqual([]);
    expect(r.steps).toEqual([]);
  });

  it('ProviderUnavailable recorded, loop continues, every agent_step has index/tool/input/ms', async () => {
    setAgentRunner({
      tools: tools({ firecrawl_scrape: async () => { throw new ProviderUnavailable('firecrawl', '/v2/scrape', 'timeout'); } }),
      runLoop: async ({ callTool }) => {
        await callTool('firecrawl_scrape', { url: 'https://x', flag: 'C5' });
        await callTool('crustdata_web_search', { query: 'q' });
      },
      extract: async () => [],
    });
    const events: StreamEvent[] = [];
    const r = await investigate(app, ev(), [sig('C5', 'WARN')], (e) => events.push(e), 'c');
    expect(r.steps).toHaveLength(2);
    expect(r.steps[0].found).toBe('unavailable');
    const stepEvents = events.filter((e) => e.type === 'agent_step') as Extract<StreamEvent, { type: 'agent_step' }>[];
    expect(stepEvents.length).toBeGreaterThanOrEqual(2);
    for (const e of stepEvents) {
      expect(typeof e.step.index).toBe('number');
      expect(typeof e.step.tool).toBe('string');
      expect(e.step.input).toBeTypeOf('object');
      expect(typeof e.step.ms).toBe('number');
    }
  });

  it('source hygiene: no direct fetch outside cachedCall fetchers; no agent frameworks', () => {
    const src = readFileSync(join(ROOT, 'lib/agent/investigate.ts'), 'utf8');
    expect(src).not.toMatch(/(^|[^.\w])fetch\(/m);
    expect(src).not.toMatch(/axios|undici|XMLHttpRequest/);
    // every fetchJson call must be inside a fetcher passed to cachedCall
    const calls = src.match(/fetchJson</g)?.length ?? 0;
    const fetchers = src.match(/fetcher:\s*async/g)?.length ?? 0;
    expect(calls).toBe(fetchers);
    const bad = /langchain|langgraph|@google\/adk|google-adk|@langchain/i;
    expect(readFileSync(join(ROOT, 'package.json'), 'utf8')).not.toMatch(bad);
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
    });
    for (const f of walk(join(ROOT, 'lib'))) expect(readFileSync(f, 'utf8'), f).not.toMatch(bad);
  });

  it('InvestigationTimeline renders tool, query, evidence link and resolved badge', () => {
    const steps: AgentStep[] = [{
      index: 1, tool: 'crustdata_web_search', input: { query: 'acme founder jane' }, flag: 'C5', resolvedFlag: 'C5',
      found: '1 result(s): hello', ms: 42,
      evidence: [{ source: 'agent:crustdata_web_search', url: 'https://src.example/a', quote: 'Jane Doe is co-founder' }],
    }];
    const html = renderToString(createElement(InvestigationTimeline, { steps }));
    expect(html).toContain('Web search');
    expect(html).toContain('acme founder jane');
    expect(html).toContain('href="https://src.example/a"');
    expect(html).toContain('Jane Doe is co-founder');
    expect(html).toMatch(/resolved(<!-- -->)? (<!-- -->)?C5/);
  });
});
