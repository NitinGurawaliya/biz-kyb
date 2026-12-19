// Gemini Flash classifiers (T08). They read and quote; they never decide.
import pLimit from 'p-limit';
import { z } from 'zod';
import { LIMITS } from '@/lib/config/thresholds';
import type { NewsClassification, NewsItem, WebsiteClassification } from '@/lib/types';
import { generateStructured } from './vertex';

const MAX_PAGE_CHARS = 30_000;

// Flat schemas only: no nested objects (Gemini structured output can reject them).
export const websiteSchema = z.object({
  actualCategory: z.string(),
  matchesDeclared: z.enum(['yes', 'partial', 'no']),
  prohibitedItems: z.array(z.string()),
  hasRefundPolicy: z.boolean(),
  hasTerms: z.boolean(),
  hasPrivacyPolicy: z.boolean(),
  hasContactInfo: z.boolean(),
  isPlaceholder: z.boolean(),
  riskTier: z.enum(['low', 'medium', 'high']),
  quotes: z.array(z.string()),
  claimedFoundedYear: z.number().int().optional(),
  claimedEmployees: z.number().int().optional(),
  foundersNamed: z.array(z.string()).optional(),
  claimedHqCountry: z.string().optional(),
  claimQuotes: z.array(z.string()).optional(),
});

export const newsSchema = z.object({
  aboutThisBusiness: z.boolean(),
  adverse: z.boolean(),
  severity: z.enum(['none', 'minor', 'regulatory', 'severe']),
  quote: z.string(),
});

const WEBSITE_SYSTEM = `You are a careful reader for a merchant-onboarding review. You only report what is written in the page text. You never decide approval. For every claim you make, include an exact, verbatim quote from the page in "quotes" (max 8 short quotes). If you cannot quote it, do not claim it.`;

function websitePrompt(text: string, declared: string): string {
  return `Declared business category: "${declared}"

Classify the website text below.
- actualCategory: what the site really sells, in a few words.
- matchesDeclared: "yes" if it clearly matches the declared category, "partial" if only partly (e.g. one of several lines), "no" if clearly different.
- prohibitedItems: list any of: gambling/betting, drugs/narcotics, weapons, adult content, counterfeits/replicas, pyramid/MLM/get-rich-quick schemes. Empty array if none. Each item must be backed by a quote.
- hasRefundPolicy / hasTerms / hasPrivacyPolicy / hasContactInfo: true only if the text shows a refund/return/cancellation policy, terms & conditions, a privacy policy, or contact details (email, phone or address) respectively (links or headings count).
- isPlaceholder: true if the site is "coming soon", lorem ipsum, under construction, or has no products, services or prices at all.
- riskTier: "high" for crypto, betting, forex, pharma, adult; "medium" for subscriptions, travel, digital goods, supplements; otherwise "low".
- quotes: exact verbatim lines from the page supporting your answers.

Claims the business makes about ITSELF (only if explicitly written; never guess):
- claimedFoundedYear: the year it says it was founded or started ("since 2015", "founded in 2015"). 0 if not stated.
- claimedEmployees: the number of employees or team members it states ("a team of 500+" → 500). Not customers, sellers, partners or followers. 0 if not stated.
- foundersNamed: full names of people it names as its founders or co-founders. Empty if none.
- claimedHqCountry: the country of its head office or registered address, if written. "" if not stated.
- claimQuotes: the exact verbatim lines each of the claims above was read from.

WEBSITE TEXT:
"""
${text.slice(0, MAX_PAGE_CHARS)}
"""`;
}

export async function classifyWebsite(
  text: string,
  declaredCategory: string,
  opts: { fixtureSlug?: string } = {},
): Promise<WebsiteClassification | null> {
  if (!text || !text.trim()) return null;
  const r = await generateStructured({
    schema: websiteSchema,
    schemaName: 'websiteClassification.v2',
    system: WEBSITE_SYSTEM,
    prompt: websitePrompt(text, declaredCategory),
    model: 'flash',
    endpoint: '/classify-website',
    fixtureSlug: opts.fixtureSlug,
  });
  if (!r) return null;
  return {
    actualCategory: r.actualCategory,
    matchesDeclared: r.matchesDeclared,
    prohibitedItems: r.prohibitedItems,
    policiesPresent: {
      refund: r.hasRefundPolicy,
      terms: r.hasTerms,
      privacy: r.hasPrivacyPolicy,
      contact: r.hasContactInfo,
    },
    isPlaceholder: r.isPlaceholder,
    riskTier: r.riskTier,
    quotes: r.quotes,
    siteClaims: {
      foundedYear: r.claimedFoundedYear && r.claimedFoundedYear > 1800 && r.claimedFoundedYear <= new Date().getFullYear() ? r.claimedFoundedYear : undefined,
      employees: r.claimedEmployees && r.claimedEmployees > 0 ? r.claimedEmployees : undefined,
      founders: (r.foundersNamed ?? []).map((n) => n.trim()).filter((n) => n.split(/\s+/).length >= 2).slice(0, 6),
      hqCountry: r.claimedHqCountry?.trim() || undefined,
      quotes: r.claimQuotes ?? [],
    },
  };
}

export interface BusinessRef {
  name: string;
  brand?: string;
  domain: string;
  founders?: string[];
}

const NEWS_SYSTEM = `You classify one search result for a merchant-onboarding review. You only use the title and snippet given. You never decide approval. "quote" must be an exact verbatim excerpt of the title or snippet that you relied on (empty string if none).`;

function newsPrompt(item: NewsItem, b: BusinessRef): string {
  return `Business under review: "${b.name}"${b.brand ? ` (brand: "${b.brand}")` : ''}, website ${b.domain}${b.founders?.length ? `, founders: ${b.founders.join(', ')}` : ''}.

Search result:
Title: ${item.title}
URL: ${item.url}
Snippet: ${item.snippet ?? ''}
Published: ${item.publishedAt ?? 'unknown'}

- aboutThisBusiness: true only if the result is clearly about THIS business (same company, brand or its founders), not a similarly named one.
- adverse: true only if it alleges fraud, scam, non-delivery, lawsuit, regulator action or similar wrongdoing BY this business. Generic product complaints or praise are not adverse. Scams that impersonate the business (fake websites, fake sellers, counterfeit products) and articles that only mention it as an example are not adverse to it.
- severity:
  - "severe": fraud, scam or cheating of customers or investors by the business, admitted or proven accounting fraud or financial misreporting, money laundering, a criminal case, action by a financial, payments or law-enforcement authority (e.g. RBI, SEBI, ED, police), a ban or licence cancellation, or insolvency, bankruptcy, liquidation or winding-up proceedings against it (e.g. admitted by NCLT).
  - "regulatory": a notice, warning or penalty from a non-financial regulator (food safety, advertising standards, consumer protection, data protection) about its products or claims.
  - "minor": unproven complaints, consumer-forum posts, refund or delivery delays, isolated allegations.
  - "none": not adverse or not about this business.
  A question ("is X a scam?"), a company-directory listing, or content about scams in its industry in general is never "severe"; "severe" needs the title or snippet itself to say THIS business committed, was charged with, or was penalised for the wrongdoing.
- quote: exact verbatim text supporting your answer.`;
}

export async function classifyNewsItem(item: NewsItem, business: BusinessRef): Promise<NewsClassification | null> {
  const r = await generateStructured({
    schema: newsSchema,
    schemaName: 'newsClassification.v4',
    system: NEWS_SYSTEM,
    prompt: newsPrompt(item, business),
    model: 'flash',
    endpoint: '/classify-news',
    fixtureSlug: business.domain.split('.')[0]?.toLowerCase(),
  });
  if (!r) return null;
  return { url: item.url, ...r };
}

// ---------- founder track record (C6) ----------
export const personNewsSchema = z.object({
  aboutThisPerson: z.boolean(),
  adverse: z.boolean(),
  severity: z.enum(['none', 'minor', 'regulatory', 'severe']),
  quote: z.string(),
});

export interface PersonRef {
  name: string;
  /** Companies this person is or was at (from their profile); the result must be about one of these. */
  companies: string[];
  /** Companies they founded or led: news about "the founders" of these is about them. */
  ledCompanies?: string[];
}

export interface PersonNewsClassification {
  url: string;
  aboutThisPerson: boolean;
  adverse: boolean;
  severity: 'none' | 'minor' | 'regulatory' | 'severe';
  quote: string;
}

const PERSON_SYSTEM = `You classify one search result about a company founder for a merchant-onboarding review. You only use the title and snippet given. You never decide approval. Many people share the same name: only say a result is about this person if it names them together with one of their companies. "quote" must be an exact verbatim excerpt of the title or snippet (empty string if none).`;

function personPrompt(item: NewsItem, p: PersonRef): string {
  return `Person: "${p.name}". Their companies (current and past): ${p.companies.map((c) => `"${c}"`).join(', ')}.${p.ledCompanies?.length ? ` They founded or led: ${p.ledCompanies.map((c) => `"${c}"`).join(', ')}.` : ''}

Search result:
Title: ${item.title}
URL: ${item.url}
Snippet: ${item.snippet ?? ''}
Published: ${item.publishedAt ?? 'unknown'}

- aboutThisPerson: true if the result names this person together with one of their companies, OR is about "the founders", "co-founders", "promoters" or "directors" of a company this person founded or led. A different person with the same name is false.
- adverse: true only if it says this person was accused of, charged with, convicted of or penalised for wrongdoing (fraud, cheating, misappropriation, money laundering, insider trading, defaulting on investors or lenders), or was arrested, or a company they ran failed amid fraud or financial irregularities. Business failure alone, layoffs or a shutdown without wrongdoing is not adverse.
- severity:
  - "severe": arrest, criminal case or chargesheet, conviction, fraud or cheating allegations by a regulator, police, court or auditor, action by SEBI, RBI, ED, SFIO, the police or a court, or proven financial misreporting at a company they ran.
  - "regulatory": a penalty, warning or order from another regulator.
  - "minor": unproven allegations, disputes or complaints.
  - "none": not adverse or not about this person.
- quote: exact verbatim text supporting your answer.`;
}

export async function classifyPersonNewsItem(item: NewsItem, person: PersonRef): Promise<PersonNewsClassification | null> {
  const r = await generateStructured({
    schema: personNewsSchema,
    schemaName: 'personNewsClassification.v2',
    system: PERSON_SYSTEM,
    prompt: personPrompt(item, person),
    model: 'flash',
    endpoint: '/classify-person-news',
  });
  if (!r) return null;
  return { url: item.url, aboutThisPerson: r.aboutThisPerson, adverse: r.adverse, severity: r.severity, quote: r.quote };
}

export async function classifyPersonNewsBatch(items: NewsItem[], person: PersonRef): Promise<PersonNewsClassification[]> {
  const limit = pLimit(LIMITS.geminiConcurrency);
  const out = await Promise.all(items.map((it) => limit(() => classifyPersonNewsItem(it, person))));
  return out.filter((x): x is PersonNewsClassification => x !== null);
}

export async function classifyNewsBatch(items: NewsItem[], business: BusinessRef): Promise<NewsClassification[]> {
  const limit = pLimit(LIMITS.geminiConcurrency);
  const out = await Promise.all(items.map((it) => limit(() => classifyNewsItem(it, business))));
  return out.filter((x): x is NewsClassification => x !== null);
}
