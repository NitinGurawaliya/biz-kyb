// Every threshold in TrustGate (DESIGN sections 4, 5, 6, 7, 8, 10b). Owner: orchestrator.
// Signal code must import from here; no magic numbers elsewhere. Tune on the test set.

export const DAY_MS = 24 * 60 * 60 * 1000;

// ---- Alive (A) ----
export const A2_DOMAIN_AGE_PASS_DAYS = 183; // older than ~6 months → PASS
export const A2_DOMAIN_AGE_WARN_DAYS = 90; // younger than 90 days → WARN
export const A3_HEADCOUNT_DROP_WARN = 0.3; // > 30% drop ...
export const A3_HEADCOUNT_DROP_WINDOW_MONTHS = 6; // ... within 6 months → WARN
export const A4_MIN_MONTHLY_VISITS = 1000; // below → "near zero" → WARN
export const A5_RECENT_ACTIVITY_MONTHS = 6;

// ---- A6 dead-company takeover ----
export const A6_MIN_COMPANY_AGE_YEARS = 3;
export const A6_DORMANT_MAX_HEADCOUNT = 2;
export const A6_DORMANT_MIN_MONTHS = 12;
export const A6_NEW_DOMAIN_MAX_DAYS = 183; // domain < 6 months old
/** Below this word-overlap (0..1) the website story "differs" from Crustdata's description. */
export const A6_STORY_SIMILARITY_MIN = 0.15;

// ---- Claims (C) ----
export const C1_EMPLOYEE_RATIO_WARN = 3;
export const C1_EMPLOYEE_RATIO_FAIL = 10;
export const C2_FOUNDING_YEAR_TOLERANCE = 2;
export const C2_CLAIMED_AGE_FAIL_YEARS = 2; // claims 2+ years ...
export const C2_NEW_DOMAIN_FAIL_DAYS = 90; // ... with a < 90-day domain → FAIL
export const C4_MAX_INR_PER_VISIT = 5000; // claimed monthly volume / monthly visits
export const C4_FAIL_MULTIPLIER = 10; // 10x above the cap → FAIL

// ---- Business model (B) ----
export const B6_MEDIUM_RISK_CATEGORIES = ['subscriptions', 'travel', 'digital goods', 'supplements'] as const;
export const B6_HIGH_RISK_CATEGORIES = ['crypto', 'betting', 'gambling', 'forex', 'pharma', 'adult'] as const;
export const B2_PROHIBITED_CATEGORIES = ['gambling', 'drugs', 'weapons', 'adult content', 'counterfeits', 'schemes'] as const;

// ---- Reputation (R) ----
export const R2_MIN_REVIEW_RATING = 2.5; // out of 5; below → WARN
export const R2_MIN_REVIEW_COUNT = 5; // fewer reviews → UNKNOWN (not enough data)
export const R3_COMPLAINT_REPEAT_MIN = 2; // ≥ 2 distinct scam complaints → WARN
/**
 * Complaint and minor-news volume grows with the customer base. At or above this Crustdata
 * headcount, minor adverse items (R1) and scam-complaint posts (R3) are background noise and do
 * not WARN on their own; severe (R1 FAIL) and regulator (R1 WARN) items still count. T21 tuning:
 * all six genuine brands (900-2,300 staff) were REFERred on this noise alone.
 */
export const REPUTATION_LARGE_COMPANY_HEADCOUNT = 200;
/** For a large company, R1 FAILs only on this many independent severe items; a single one WARNs (human review). */
export const R1_SEVERE_MIN_LARGE = 2;

// ---- Sanctions (S) ----
export const S_STRONG_MATCH = 0.9; // ≥ 0.9 and country agrees → FAIL(H)
export const S_POSSIBLE_MATCH = 0.7; // 0.7–0.9 → WARN + REFER

// ---- Network (N) ----
export const N3_TEXT_OVERLAP_LINK = 0.8;
export const SHINGLE_SIZE = 5; // words per shingle

// ---- Rules & trust score (DESIGN 5) ----
export const SCORE_START = 100;
export const SCORE_PENALTY_FAIL_H = 25;
export const SCORE_PENALTY_FAIL = 15;
export const SCORE_PENALTY_WARN = 5;
export const REFER_MIN_WARNS = 2;
export const REJECT_MIN_OTHER_FAILS = 2;
export const CORE_SIGNALS = ['E1', 'A3', 'B1'] as const;

// ---- Investigation agent (DESIGN 7) ----
export const AGENT_MAX_TOOL_CALLS = 3;
export const AGENT_TIMEOUT_MS = 30_000;

// ---- Monitoring (DESIGN 8) ----
export const M1_HEADCOUNT_DROP = 0.3;
export const MONITOR_REPLAY_MONTHS = 6;

// ---- Website collector ----
/** Founders/directors checked per application (C5 identity, C6 track record, S2 sanctions). */
export const FOUNDERS_MAX = 3;
/** Past companies (where a founder held a leadership role) searched for fraud/insolvency news, per application. */
export const FOUNDER_PAST_COMPANIES_MAX = 3;
export const MAX_PAGES_PER_SITE = 5; // home + contact + refund + terms/privacy + about (only when the site links one)

// ---- External calls (DESIGN 10b) ----
export const HTTP_TIMEOUT_MS = 10_000;
export const RETRY_AFTER_DEFAULT_MS = 3_000;
export const FAILURE_TTL_SECONDS = 60 * 60;

export const TTL_SECONDS = {
  crustdataCompany: 7 * 24 * 3600, // identify / enrich
  crustdataPerson: 7 * 24 * 3600,
  newsSearch: 24 * 3600, // crustdata web search, firecrawl search
  firecrawlPage: 24 * 3600, // map + scrape, crustdata web fetch
  rdap: 30 * 24 * 3600,
  gemini: 30 * 24 * 3600, // keyed on input hash, so effectively "same as input"
} as const;

export const LIMITS = {
  firecrawlConcurrency: 2,
  firecrawlPerMinute: 10,
  crustdataConcurrency: 3,
  /** Per-endpoint rpm from /account/endpoints on this key (2026-12-19). */
  crustdataPerMinute: {
    '/company/identify': 5,
    '/company/enrich': 5,
    '/person/search': 5,
    '/web/search/live': 10,
    '/web/enrich/live': 10,
  } as Record<string, number>,
  geminiConcurrency: 4,
} as const;
