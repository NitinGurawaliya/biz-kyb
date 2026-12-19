import Link from 'next/link';
import { AppShell } from '@/components/layout/AppShell';
import { AGENT_MAX_TOOL_CALLS, AGENT_TIMEOUT_MS, REFER_MIN_WARNS, REJECT_MIN_OTHER_FAILS, SCORE_PENALTY_FAIL, SCORE_PENALTY_FAIL_H, SCORE_PENALTY_WARN } from '@/lib/config/thresholds';

export const metadata = { title: 'How it works · TrustGate' };

type Tone = 'indigo' | 'sky' | 'violet' | 'emerald' | 'amber' | 'slate' | 'rose';
const TONE: Record<Tone, string> = {
  indigo: 'bg-indigo-50 ring-indigo-200 text-indigo-900',
  sky: 'bg-sky-50 ring-sky-200 text-sky-900',
  violet: 'bg-violet-50 ring-violet-200 text-violet-900',
  emerald: 'bg-emerald-50 ring-emerald-200 text-emerald-900',
  amber: 'bg-amber-50 ring-amber-200 text-amber-900',
  slate: 'bg-slate-50 ring-slate-200 text-slate-900',
  rose: 'bg-rose-50 ring-rose-200 text-rose-900',
};

function Box({ title, sub, tone = 'slate' }: { title: string; sub?: string; tone?: Tone }) {
  return (
    <div className={`rounded-xl px-4 py-3 ring-1 ${TONE[tone]}`}>
      <div className="text-sm font-semibold">{title}</div>
      {sub && <div className="mt-0.5 text-xs leading-snug opacity-80">{sub}</div>}
    </div>
  );
}

function Arrow({ label }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-1 text-slate-400" aria-hidden="true">
      <span className="text-lg leading-none">↓</span>
      {label && <span className="text-[11px] text-slate-500">{label}</span>}
    </div>
  );
}

const SOURCES: { name: string; what: string; tone: Tone }[] = [
  { name: 'Crustdata', what: 'Company records, headcount history, web traffic, people and their jobs, web and news search', tone: 'indigo' },
  { name: 'Firecrawl', what: "Reads the applicant's website pages; extra news search", tone: 'sky' },
  { name: 'Domain registry (RDAP)', what: 'When the domain was registered', tone: 'slate' },
  { name: 'Gemini Flash', what: 'Reads the website and rates each news article; writes the summary', tone: 'violet' },
  { name: 'Gemini Pro', what: `Investigation agent: up to ${AGENT_MAX_TOOL_CALLS} extra searches when a case is unclear`, tone: 'violet' },
  { name: 'OFAC and UN lists', what: 'Official sanctions lists, downloaded and searched locally', tone: 'rose' },
  { name: 'Neon Postgres', what: 'Every past application, for fraud-ring links; cache of every API answer', tone: 'emerald' },
];

const STEPS: { n: string; title: string; body: string; uses: string; parallel?: boolean; tone: Tone }[] = [
  { n: '1', title: 'Take the application', body: 'Clean up what the applicant sent: website domain, email domain, phone number, founders. Flags free email addresses.', uses: 'Application form or API', tone: 'slate' },
  { n: '2a', title: 'Screen sanctions', body: 'Business and founder names are fuzzy-matched against the OFAC and UN sanctions lists.', uses: 'OFAC · UN lists · Postgres trigram match', parallel: true, tone: 'rose' },
  { n: '2b', title: 'Read the website', body: 'Opens the home, about, contact and policy pages and checks the domain age. AI reads the pages: what do they actually sell, are refund and terms pages there, any prohibited items, is it a placeholder site.', uses: 'Firecrawl · RDAP · Gemini Flash', parallel: true, tone: 'sky' },
  { n: '2c', title: 'Search the news', body: 'Searches the web for the business. AI rates each article: is it really about this business, and is it fraud, insolvency, criminal or regulator action.', uses: 'Crustdata web search · Firecrawl search · Gemini Flash', parallel: true, tone: 'sky' },
  { n: '3', title: 'Find the company', body: 'Looks the business up by domain and name, and scores how sure the match is. Then loads its profile: headcount over time, web traffic, location, founding year.', uses: 'Crustdata company identify + enrich', tone: 'indigo' },
  { n: '4', title: 'Check the founders', body: 'Takes founder names from the application, the website and Crustdata. Confirms each one really works there, and finds founders if none were given.', uses: 'Crustdata people search · LinkedIn profiles', tone: 'indigo' },
  { n: '5', title: "Dig into founders' history", body: "Finds each founder's past companies and searches the news for fraud, enforcement or insolvency. Also checks if they were on an application we already rejected.", uses: 'Crustdata · news search · Gemini Flash · our database', tone: 'indigo' },
  { n: '6', title: 'Look for fraud rings', body: 'Compares this application with every earlier one: same phone, email, founder, address, tracking IDs, or copied website text.', uses: 'Neon Postgres · trigram similarity', tone: 'emerald' },
  { n: '7', title: 'Run 29 checks', body: 'Each check answers one small question and returns Passed, Needs a look, Failed or Couldn\'t check, with its evidence (a link or a quote). No evidence means "couldn\'t check", never pass or fail.', uses: 'Plain code, no AI', tone: 'slate' },
  { n: '8', title: 'Decide with fixed rules', body: `Reject on any serious failure or ${REJECT_MIN_OTHER_FAILS}+ other failures. Refer to a human on one failure, ${REFER_MIN_WARNS}+ warnings, a possible sanctions match, a founder flag, or a core check that couldn't run. Otherwise approve. Trust score starts at 100: −${SCORE_PENALTY_FAIL_H} per serious failure, −${SCORE_PENALTY_FAIL} per failure, −${SCORE_PENALTY_WARN} per warning.`, uses: 'lib/rules.ts, no AI', tone: 'amber' },
  { n: '9', title: 'Investigate if unclear', body: `Only when the result is Refer or the company match is weak: an AI agent gets ${AGENT_MAX_TOOL_CALLS} searches in ${AGENT_TIMEOUT_MS / 1000} s to gather more evidence. What it finds goes back through the same checks and rules. It never decides.`, uses: 'Gemini Pro · Crustdata · Firecrawl', tone: 'violet' },
  { n: '10', title: 'Explain, save and stream', body: 'AI writes a short summary. The case is saved, and every step was streamed live to the screen while it ran.', uses: 'Gemini Flash · Neon · live stream (SSE)', tone: 'slate' },
];

const QUESTIONS: { q: string; checks: string; from: string }[] = [
  { q: 'Real company?', checks: 'Company found · name and domain agree · email matches domain', from: 'Crustdata · application' },
  { q: 'Still operating?', checks: 'Website live · domain age · headcount trend · web traffic · recent activity · dormant-company takeover', from: 'Website · RDAP · Crustdata' },
  { q: 'Claims and founders check out?', checks: 'Employees · founding year · location · volume · founders really work there · founder track record', from: 'Crustdata · website · news' },
  { q: 'Sells what it says?', checks: 'Matches declared category · prohibited items · policy pages · contact details · placeholder site · industry risk', from: 'Website, read by AI' },
  { q: 'Bad news about them?', checks: 'Adverse media · review sentiment · complaint pattern', from: 'News · Reddit · reviews' },
  { q: 'On a sanctions list?', checks: 'Business · founders', from: 'OFAC · UN lists' },
  { q: 'Linked to past applications?', checks: 'Shared contact details · shared founder or address · copied website', from: 'Our own database' },
];

const PRINCIPLES: { title: string; body: string }[] = [
  { title: 'AI never decides', body: 'AI only reads pages, rates articles, searches when asked and writes the summary. The verdict comes from fixed, testable rules.' },
  { title: 'Every finding has proof', body: 'Each check carries a link or a quote. A check without evidence can only say "couldn\'t check".' },
  { title: 'Failures degrade, never crash', body: 'A timeout, a blocked site or bad AI output turns that one check into "couldn\'t check". The rest of the case still runs.' },
  { title: 'Cheap to run', body: 'Every outside call goes through one cached gateway, so repeat checks cost nothing. A typical case uses a handful of Crustdata credits.' },
  { title: 'One place for thresholds', body: 'Every cut-off (domain age, score penalties, agent budget) lives in one config file, so a risk team can tune it.' },
  { title: 'Keeps watching', body: 'Approved businesses can be re-checked later. Headcount drops, the site going down or new bad news raise an alert.' },
];

export default function HowItWorksPage() {
  return (
    <AppShell>
      <div className="space-y-12">
        <header className="max-w-3xl">
          <p className="text-sm font-medium text-indigo-700">How it works</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">An investigator for every new merchant</h1>
          <p className="mt-3 text-[17px] leading-relaxed text-slate-700">
            A payments platform sends TrustGate a business that wants to sign up. In about a minute, TrustGate checks the company, its website, its founders, the news,
            sanctions lists and every earlier applicant, then says <strong className="text-emerald-700">Approve</strong>, <strong className="text-amber-700">Refer</strong> or{' '}
            <strong className="text-red-700">Reject</strong>, with proof behind every reason.
          </p>
        </header>

        <section aria-labelledby="arch">
          <h2 id="arch" className="text-xl font-semibold text-slate-900">Architecture</h2>
          <p className="mt-1 text-sm text-slate-600">One Next.js app. Every outside call goes through a single cached gateway.</p>
          <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_1.3fr_1fr]">
            <div className="flex flex-col rounded-2xl bg-white p-4 ring-1 ring-slate-200">
              <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">In</div>
              <Box title="Application" sub="Form on /apply or a POST to /api/cases" tone="slate" />
              <Arrow />
              <Box title="Platform reviewer" sub="Opens the case, ticks the checklist, decides with a note" tone="slate" />
              <div className="mt-auto pt-4 text-xs text-slate-500">Out: case page, review queue, monitoring alerts</div>
            </div>
            <div className="flex flex-col rounded-2xl bg-white p-4 ring-1 ring-slate-200">
              <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">TrustGate server</div>
              <Box title="Pipeline" sub="Runs the 10 steps below, many in parallel, and streams each one live" tone="indigo" />
              <Arrow />
              <div className="grid grid-cols-2 gap-2">
                <Box title="Collectors" sub="Website, company, founders, news, sanctions, network" tone="sky" />
                <Box title="AI readers" sub="Classify site and news, agent, summary" tone="violet" />
              </div>
              <Arrow label="evidence" />
              <div className="grid grid-cols-2 gap-2">
                <Box title="29 checks" sub="Pass, warn, fail, or couldn't check, with proof" tone="slate" />
                <Box title="Rules" sub="Fixed code makes the decision and score" tone="amber" />
              </div>
              <Arrow />
              <Box title="cachedCall gateway" sub="Every outside call: cache, 10 s timeout, errors become “couldn't check”" tone="emerald" />
            </div>
            <div className="flex flex-col gap-2 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
              <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">Data sources</div>
              {SOURCES.map((s) => (
                <Box key={s.name} title={s.name} sub={s.what} tone={s.tone} />
              ))}
            </div>
          </div>
        </section>

        <section aria-labelledby="pipeline">
          <h2 id="pipeline" className="text-xl font-semibold text-slate-900">The pipeline, step by step</h2>
          <p className="mt-1 text-sm text-slate-600">Steps 2a, 2b and 2c run at the same time. A full case usually takes 20 seconds to 2 minutes.</p>
          <ol className="mt-5 space-y-3">
            {STEPS.map((s) => (
              <li key={s.n} className={`flex gap-4 rounded-2xl bg-white p-4 ring-1 ring-slate-200 ${s.parallel ? 'lg:ml-10' : ''}`}>
                <span className={`flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-bold ring-1 ${TONE[s.tone]}`}>{s.n}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h3 className="font-semibold text-slate-900">{s.title}</h3>
                    {s.parallel && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-medium text-sky-800">runs in parallel</span>}
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-slate-700">{s.body}</p>
                  <p className="mt-1.5 text-xs text-slate-500">Uses: {s.uses}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="questions">
          <h2 id="questions" className="text-xl font-semibold text-slate-900">The 7 questions on every case</h2>
          <p className="mt-1 text-sm text-slate-600">Each tile on a case page is one of these, built from the checks listed.</p>
          <div className="mt-5 overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Question</th>
                  <th className="px-4 py-3 font-medium">Checks</th>
                  <th className="px-4 py-3 font-medium">Data from</th>
                </tr>
              </thead>
              <tbody>
                {QUESTIONS.map((q) => (
                  <tr key={q.q} className="border-t border-slate-100 align-top">
                    <td className="px-4 py-3 font-semibold text-slate-900">{q.q}</td>
                    <td className="px-4 py-3 text-slate-700">{q.checks}</td>
                    <td className="px-4 py-3 text-slate-600">{q.from}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="principles">
          <h2 id="principles" className="text-xl font-semibold text-slate-900">Design principles</h2>
          <div className="mt-5 grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(260px,1fr))]">
            {PRINCIPLES.map((p) => (
              <div key={p.title} className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
                <h3 className="font-semibold text-slate-900">{p.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-700">{p.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section aria-labelledby="stack" className="rounded-2xl bg-slate-900 p-6 text-slate-100">
          <h2 id="stack" className="text-lg font-semibold">Built with</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-300">
            Next.js and TypeScript · Tailwind and shadcn/ui · Neon Postgres with Prisma and pg_trgm · Crustdata API · Firecrawl API · Gemini on Vertex AI through the Vercel AI SDK · vitest
            (700 tests). No agent framework: the agent is a short loop with a hard budget.
          </p>
          <div className="mt-4 flex flex-wrap gap-3 text-sm">
            <Link href="/apply" className="rounded-lg bg-white px-4 py-2 font-medium text-slate-900 hover:bg-slate-100">Run a check</Link>
            <Link href="/queue" className="rounded-lg px-4 py-2 font-medium text-white ring-1 ring-slate-600 hover:bg-slate-800">See the review queue</Link>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
