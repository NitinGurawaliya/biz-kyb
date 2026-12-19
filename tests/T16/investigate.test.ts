import { afterEach, describe, expect, it } from 'vitest';
import { ProviderUnavailable } from '@/lib/cache';
import { agentHooks, investigate, setAgentRunner, type ToolImpls } from '@/lib/agent/investigate';
import { C5 } from '@/lib/signals/claims';
import { decide } from '@/lib/rules';
import type { EvidenceBundle, NormalisedApplication, Signal, StreamEvent } from '@/lib/types';

const app: NormalisedApplication = {
  legalName: 'Acme Pvt Ltd', brand: 'Acme', website: 'https://acme.in', contactEmail: 'a@acme.in',
  declaredCategory: 'beauty', founders: [{ name: 'Jane Doe' }], domain: 'acme.in', emailDomain: 'acme.in', isFreeEmail: false,
};
const sig = (id: string, status: Signal['status'], severity: Signal['severity'] = 'M'): Signal => ({
  id, group: 'C', status, severity, reason: `${id} open`, evidence: [{ source: 't', quote: 'q' }],
});
const ev = (): EvidenceBundle => ({
  founders: [{ queryName: 'Jane Doe', found: false, currentlyAtCompany: false, evidence: [] }],
});
const PROFILE = 'https://www.linkedin.com/in/jane-doe';
const QUOTE = 'Jane Doe: Co-founder | current: Co-founder at Acme';

const okTools = (over: Partial<ToolImpls> = {}): Partial<ToolImpls> => ({
  crustdata_person_search: async () => ({ items: [{ url: PROFILE, text: QUOTE }] }),
  crustdata_web_search: async () => ({ items: [{ url: 'https://news.example/acme', text: 'Acme raises seed. Jane Doe is a founder.' }] }),
  firecrawl_scrape: async () => ({ items: [{ url: 'https://acme.in/about', text: 'About us' }] }),
  ...over,
});

afterEach(() => setAgentRunner(null));

describe('investigate', () => {
  it('no open flags -> no model call, no steps', async () => {
    let called = 0;
    setAgentRunner({ runLoop: async () => void called++, extract: async () => (called++, []) });
    const r = await investigate(app, ev(), [sig('C5', 'PASS'), sig('B1', 'WARN'), sig('E2', 'FAIL', 'H')], () => {}, 'c1');
    expect(r).toEqual({ findings: [], steps: [] });
    expect(called).toBe(0);
  });

  it('stops at 3 tool executions even if the model asks for more', async () => {
    let executed = 0;
    const counting = okTools({ crustdata_web_search: async () => (executed++, { items: [{ url: 'https://x.example/1', text: 'hello' }] }) });
    const replies: string[] = [];
    setAgentRunner({
      tools: counting,
      runLoop: async ({ callTool }) => {
        for (let i = 0; i < 6; i++) replies.push(await callTool('crustdata_web_search', { query: `q${i}` }));
      },
      extract: async () => [],
    });
    const events: StreamEvent[] = [];
    const r = await investigate(app, ev(), [sig('C5', 'WARN')], (e) => events.push(e), 'c1');
    expect(executed).toBe(3);
    expect(r.steps).toHaveLength(3);
    expect(events.filter((e) => e.type === 'agent_step')).toHaveLength(3);
    expect(replies.slice(3).every((x) => /budget exhausted/i.test(x))).toBe(true);
  });

  it('budget holds under parallel tool calls', async () => {
    let executed = 0;
    setAgentRunner({
      tools: okTools({ firecrawl_scrape: async () => (executed++, { items: [] }) }),
      runLoop: async ({ callTool }) => {
        await Promise.all(Array.from({ length: 6 }, (_, i) => callTool('firecrawl_scrape', { url: `https://a.example/${i}` })));
      },
      extract: async () => [],
    });
    const r = await investigate(app, ev(), [sig('E1', 'UNKNOWN')], () => {}, 'c1');
    expect(executed).toBe(3);
    expect(r.steps).toHaveLength(3);
  });

  it('timeout returns partial results within the deadline', async () => {
    setAgentRunner({
      timeoutMs: 80,
      tools: okTools({ crustdata_web_search: () => new Promise(() => {}) }),
      runLoop: async ({ callTool }) => {
        await callTool('crustdata_person_search', { name: 'Jane Doe', company: 'Acme' });
        await callTool('crustdata_web_search', { query: 'hangs forever' });
      },
      extract: async () => { throw new Error('should not be reached'); },
    });
    const t0 = Date.now();
    const r = await investigate(app, ev(), [sig('C5', 'WARN')], () => {}, 'c1');
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r.findings).toEqual([]);
    expect(r.steps.length).toBe(2);
    expect(r.steps[0].found).toMatch(/result/);
    expect(r.steps[1].found).toBe('timed out');
  });

  it('drops findings whose url or quote is not in the tool output', async () => {
    setAgentRunner({
      tools: okTools(),
      runLoop: async ({ callTool }) => void (await callTool('crustdata_person_search', { name: 'Jane Doe', company: 'Acme', flag: 'C5' })),
      extract: async () => [
        { signalId: 'C5', resolves: true, summary: 'bad url', url: 'https://made.up/x', quote: QUOTE },
        { signalId: 'E1', resolves: true, summary: 'bad quote', url: PROFILE, quote: 'Jane Doe is the CEO of a unicorn' },
        { signalId: 'R1', resolves: true, summary: 'not an open flag', url: PROFILE, quote: QUOTE },
      ],
    });
    const r = await investigate(app, ev(), [sig('C5', 'WARN'), sig('E1', 'UNKNOWN')], () => {}, 'c1');
    expect(r.findings).toEqual([]);
    expect(r.steps[0].resolvedFlag).toBeUndefined();
  });

  it('a valid finding resolves C5; the agent returns no decision; rules may flip REFER -> APPROVE', async () => {
    setAgentRunner({
      tools: okTools(),
      runLoop: async ({ callTool }) => void (await callTool('crustdata_person_search', { name: 'Jane Doe', company: 'Acme', flag: 'C5' })),
      extract: async () => [
        // case and whitespace differences are tolerated
        { signalId: 'C5', resolves: true, summary: 'Jane is co-founder at Acme', url: PROFILE, quote: 'jane doe:  co-founder | CURRENT: co-founder at acme' },
      ],
    });
    const bundle = ev();
    const before = C5(app, bundle);
    expect(before.status).toBe('WARN');
    const signals = [before];
    const events: StreamEvent[] = [];
    const r = await agentHooks.investigate(app, bundle, signals, (e) => events.push(e), 'c1');
    expect(r).not.toHaveProperty('decision');
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0].evidence[0]).toMatchObject({ source: 'agent:crustdata_person_search', url: PROFILE });
    expect(r.steps[0]).toMatchObject({ tool: 'crustdata_person_search', flag: 'C5', resolvedFlag: 'C5' });
    expect(events.filter((e) => e.type === 'agent_step').length).toBe(2); // call, then the resolved update

    const after = C5(app, { ...bundle, agentFindings: r.findings });
    expect(after.status).toBe('PASS');
    const otherWarn = sig('A5', 'WARN');
    expect(decide([before, otherWarn]).decision).toBe('REFER');
    expect(decide([after, otherWarn]).decision).toBe('APPROVE');
  });

  it('tool failure is recorded as unavailable and the loop continues', async () => {
    setAgentRunner({
      tools: okTools({
        crustdata_web_search: async () => { throw new ProviderUnavailable('crustdata', '/web/search/live', 'rate_limited', 429); },
      }),
      runLoop: async ({ callTool }) => {
        await callTool('crustdata_web_search', { query: 'acme', flag: 'E1' });
        await callTool('crustdata_person_search', { name: 'Jane Doe', company: 'Acme', flag: 'C5' });
      },
      extract: async () => [{ signalId: 'C5', resolves: true, summary: 's', url: PROFILE, quote: QUOTE }],
    });
    const r = await investigate(app, ev(), [sig('E1', 'UNKNOWN'), sig('C5', 'WARN')], () => {}, 'c1');
    expect(r.steps[0].found).toBe('unavailable');
    expect(r.steps[0].evidence).toEqual([]);
    expect(r.steps[1].found).toMatch(/result/);
    expect(r.findings).toHaveLength(1);
  });

  it('a crashing model loop degrades to no findings', async () => {
    setAgentRunner({ runLoop: async () => { throw new Error('vertex down'); } });
    const r = await investigate(app, ev(), [sig('C5', 'WARN')], () => {}, 'c1');
    expect(r.findings).toEqual([]);
  });
});
