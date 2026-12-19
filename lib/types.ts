// TrustGate shared contracts (owner: orchestrator). DESIGN section 9.
// Builders: request changes under "Contract requests"; never edit directly.

export type Status = 'PASS' | 'WARN' | 'FAIL' | 'UNKNOWN';
export type Decision = 'APPROVE' | 'REFER' | 'REJECT';
export type Severity = 'H' | 'M' | 'L';
export type SignalGroup = 'E' | 'A' | 'C' | 'B' | 'R' | 'S' | 'N' | 'M';

export type Provider = 'crustdata' | 'firecrawl' | 'gemini' | 'rdap';

/** A URL or a quoted line. A signal with no evidence must be UNKNOWN. */
export interface Evidence {
  /** Where it came from, e.g. "crustdata:/company/enrich", "website", "rdap", "gemini:classifyWebsite". */
  source: string;
  url?: string;
  quote?: string;
  /** Human label for the link, e.g. the article headline (news links are often opaque redirects). */
  title?: string;
}

export interface Signal {
  /** E1, A3, C4, B6, R1, S2, N3, M1 ... */
  id: string;
  group: SignalGroup;
  status: Status;
  severity: Severity;
  /** Short human label, e.g. "Website live". */
  label?: string;
  observed?: unknown;
  expected?: unknown;
  reason: string;
  evidence: Evidence[];
  /** True when there was nothing to check (no claim made anywhere). Shown as "not applicable", not as a gap. */
  notApplicable?: boolean;
}

export interface Founder {
  name: string;
  title?: string;
  linkedinUrl?: string;
}

/** What the applicant submitted (form / API body). Mirrors testset/cases.json. */
export interface Application {
  id?: string;
  legalName: string;
  brand?: string;
  website: string;
  contactEmail: string;
  contactPhone?: string;
  declaredCategory: string;
  claimedEmployees?: number | null;
  claimedFoundedYear?: number | null;
  claimedMonthlyVolumeInr?: number | null;
  hqCity?: string;
  hqCountry?: string;
  address?: string;
  founders: Founder[];
  submittedAt?: string;
}

/** Normalised form of the application, produced by intake. */
export interface NormalisedApplication extends Application {
  domain: string; // lowercased, no www., no scheme
  emailDomain: string;
  phoneE164?: string;
  isFreeEmail: boolean;
}

export type MatchConfidence = 'high' | 'medium' | 'low' | 'none';

export interface EntityMatch {
  found: boolean;
  confidence: MatchConfidence;
  /** Crustdata company id, when found. */
  companyId?: string | number;
  name?: string;
  domain?: string;
  /** How it was matched: domain, name, both. */
  matchedBy?: 'domain' | 'name' | 'both';
  /** Company id that the name alone resolves to (for E2). */
  nameCompanyId?: string | number;
  /** Company id that the domain alone resolves to (for E2). */
  domainCompanyId?: string | number;
  evidence: Evidence[];
}

// ---------- Evidence bundles produced by collectors (consumed by signals) ----------

export interface HeadcountPoint {
  date: string; // ISO yyyy-mm-dd
  count: number;
}

export interface TrafficPoint {
  date: string;
  visits: number;
}

export interface CompanyProfile {
  companyId?: string | number;
  name?: string;
  domain?: string;
  description?: string;
  industry?: string;
  foundedYear?: number;
  hqCountry?: string;
  hqCity?: string;
  headcount?: number;
  headcountHistory: HeadcountPoint[];
  monthlyVisits?: number;
  trafficHistory: TrafficPoint[];
  fundingTotalUsd?: number;
  founders: Founder[];
  reviewRating?: number;
  reviewCount?: number;
  lastActivityDate?: string; // most recent job/news/post date found
  sourceUrl?: string;
  raw?: unknown;
}

export interface PersonMatch {
  queryName: string;
  found: boolean;
  currentlyAtCompany: boolean;
  currentCompany?: string;
  title?: string;
  profileUrl?: string;
  evidence: Evidence[];
  /** Who named this person as a founder or director. Two independent sources = verified. */
  sources?: FounderSource[];
  /** Several people share this name and none is tied to this company: we cannot tell which one it is. */
  ambiguous?: boolean;
  /** How the profile was tied to this company. */
  matchedBy?: 'company_id' | 'domain' | 'name';
  /** Start date of the (current or last) role at this company. */
  startDate?: string;
  /** When they left this company, if their profile shows they no longer work here. */
  leftAt?: string;
  /** Past roles from the Crustdata profile, most recent first. */
  pastRoles?: PastRole[];
}

export type FounderSource = 'application' | 'website' | 'crustdata';

export interface PastRole {
  company: string;
  title?: string;
  start?: string;
  end?: string;
  /** Crustdata company_status, e.g. active / closed / acquired. */
  status?: string;
  companyId?: string | number;
  website?: string;
  headcount?: number;
  /** Founder, CXO, director, owner or partner: they were responsible for this company. */
  leadership: boolean;
}

/** One finding about a founder's track record (C6). */
export interface FounderHistoryItem {
  person: string;
  kind: 'adverse_news' | 'past_company_adverse' | 'past_company_closed' | 'prior_rejected_application';
  company?: string;
  severity: 'info' | 'minor' | 'regulatory' | 'severe';
  summary: string;
  evidence: Evidence[];
}

export interface NewsItem {
  query: string;
  title: string;
  url: string;
  snippet?: string;
  publishedAt?: string;
  source: 'crustdata' | 'firecrawl';
  isReddit?: boolean;
}

export interface NewsClassification {
  url: string;
  aboutThisBusiness: boolean;
  adverse: boolean;
  severity: 'none' | 'minor' | 'regulatory' | 'severe';
  quote: string;
}

export interface WebsiteContact {
  emails: string[];
  phones: string[];
  addresses: string[];
}

export interface TrackingIds {
  ga: string[]; // G-XXXX, UA-XXXX
  gtm: string[]; // GTM-XXXX
  metaPixel: string[];
}

export interface WebsitePage {
  url: string;
  kind: 'home' | 'contact' | 'refund' | 'terms' | 'privacy' | 'about' | 'other';
  statusCode?: number;
  text: string;
}

export interface WebsiteEvidence {
  requestedUrl: string;
  finalUrl?: string;
  finalDomain?: string;
  statusCode?: number;
  sslValid?: boolean;
  offsiteRedirect?: boolean;
  /** True when the site refused us (403 / bot wall) — signals must go UNKNOWN, not FAIL. */
  blocked: boolean;
  reachable: boolean;
  pages: WebsitePage[];
  policyPages: { refund?: string; terms?: string; privacy?: string; contact?: string };
  contact: WebsiteContact;
  tracking: TrackingIds;
  /** Hashed word shingles of the site text (for N3). */
  shingles: string[];
  domainRegisteredAt?: string; // RDAP
  domainAgeDays?: number;
  fetchedVia?: 'firecrawl' | 'crustdata';
  error?: string;
}

export interface WebsiteClassification {
  actualCategory: string;
  matchesDeclared: 'yes' | 'partial' | 'no';
  prohibitedItems: string[];
  policiesPresent: { refund: boolean; terms: boolean; privacy: boolean; contact: boolean };
  isPlaceholder: boolean;
  riskTier: 'low' | 'medium' | 'high';
  quotes: string[];
  /** What the business says about itself on its own website (verified by C1/C2/C3/C5 when the form is silent). */
  siteClaims?: SiteClaims;
}

export interface SiteClaims {
  foundedYear?: number;
  employees?: number;
  founders: string[];
  hqCountry?: string;
  /** Verbatim lines the claims were read from. */
  quotes: string[];
  /** Page the claims came from (home or about). */
  url?: string;
}

export interface SanctionHit {
  listName: 'OFAC_SDN' | 'UN';
  matchedName: string;
  queryName: string;
  score: number; // 0..1 trigram similarity
  country?: string;
  sourceId?: string;
}

export type FingerprintType =
  | 'phone'
  | 'email'
  | 'email_domain'
  | 'founder'
  | 'address'
  | 'domain'
  | 'ga'
  | 'gtm'
  | 'meta_pixel'
  | 'text';

export interface NetworkLink {
  applicationId: string;
  otherApplicationId: string;
  otherName?: string;
  otherDecision?: Decision | null;
  sharedType: FingerprintType;
  sharedValue: string;
  /** For text overlap (N3), 0..1. */
  similarity?: number;
}

/** Everything the signals read. Each field is optional: missing → UNKNOWN. */
export interface EvidenceBundle {
  entity?: EntityMatch;
  /** Where the founder names searched in C5 came from (first source with names; per-person sources are on PersonMatch). */
  foundersSource?: FounderSource;
  /** Founder track record findings (C6): adverse news, past companies, earlier rejected applications. */
  founderHistory?: FounderHistoryItem[];
  /** True when the founder track-record search ran (so an empty founderHistory means "nothing found"). */
  founderHistoryChecked?: boolean;
  /** Founders whose news search failed (rate limit, timeout): their history is unchecked, not clean. */
  founderHistoryGaps?: string[];
  company?: CompanyProfile;
  website?: WebsiteEvidence;
  websiteClass?: WebsiteClassification | null;
  founders?: PersonMatch[];
  news?: NewsItem[];
  newsClass?: NewsClassification[];
  complaints?: NewsItem[];
  sanctions?: {
    business: SanctionHit[];
    founders: SanctionHit[];
    listsLoaded: boolean;
    /** Founder names screened (form + website + Crustdata). */
    screenedFounders?: string[];
  };
  links?: NetworkLink[];
  /** Extra evidence the investigation agent found, keyed by flag/signal id. */
  agentFindings?: AgentFinding[];
}

export interface AgentFinding {
  signalId: string;
  resolves: boolean;
  summary: string;
  evidence: Evidence[];
}

export interface AgentStep {
  index: number;
  tool: 'crustdata_web_search' | 'crustdata_person_search' | 'firecrawl_scrape' | 'none';
  input: Record<string, unknown>;
  flag?: string; // signal id it targets
  found: string;
  evidence: Evidence[];
  resolvedFlag?: string;
  ms: number;
}

export interface RuleResult {
  decision: Decision;
  trustScore: number;
  humanChecklist: string[];
  /** Signal ids that drove the decision. */
  reasons: string[];
}

export interface CaseFile {
  id: string;
  application: Application;
  entity: EntityMatch;
  signals: Signal[];
  decision: Decision;
  trustScore: number;
  summary: string;
  humanChecklist: string[];
  reasons?: string[];
  investigation?: AgentStep[];
  links?: NetworkLink[];
  creditsUsed: number;
  creditsByProvider?: Partial<Record<Provider, number>>;
  timingsMs: Record<string, number>;
  createdAt?: string;
  /** What the agent did, step by step, in plain words (live feed and case page). */
  activity?: ActivityItem[];
}

export type ActivitySource = 'crustdata' | 'website' | 'ai' | 'news' | 'sanctions' | 'database' | 'agent' | 'rules';

export interface ActivityItem {
  key: string;
  source: ActivitySource;
  title: string;
  detail?: string;
  status: 'running' | 'done' | 'warn' | 'failed';
  ms?: number;
  links?: { label: string; url: string }[];
}

// ---------- Streaming (SSE) ----------

export type Stage =
  | 'intake'
  | 'identify'
  | 'company'
  | 'website'
  | 'founders'
  | 'founder-history'
  | 'news'
  | 'sanctions'
  | 'network'
  | 'classify'
  | 'signals'
  | 'rules'
  | 'agent'
  | 'narrate'
  | 'persist';

export type StreamEvent =
  | { type: 'started'; caseId: string; application: Application; at: number }
  | { type: 'stage_started'; caseId: string; stage: Stage; at: number }
  | { type: 'activity'; caseId: string; item: ActivityItem; at: number }
  | { type: 'signal'; caseId: string; signal: Signal; at: number }
  | { type: 'agent_step'; caseId: string; step: AgentStep; at: number }
  | { type: 'decision'; caseId: string; decision: Decision; trustScore: number; humanChecklist: string[]; at: number }
  | { type: 'summary'; caseId: string; summary: string; at: number }
  | { type: 'done'; caseId: string; caseFile: CaseFile; at: number }
  | { type: 'error'; caseId: string; message: string; at: number };

/** Signature every signal function follows. */
export type SignalFn = (app: NormalisedApplication, ev: EvidenceBundle) => Signal;

// ---------- Monitoring ----------

export interface Alert {
  id?: string;
  applicationId: string;
  signalId: 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6';
  message: string;
  evidence: Evidence[];
  at: string;
}
