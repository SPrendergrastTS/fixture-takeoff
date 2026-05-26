import type {
  FixtureContact,
  FixtureEvidence,
  TechnicalAttributes,
} from "@/lib/services/fixture-intake/types";

export type SpecSearchInput = {
  fixtureId: string;
  tag?: string;
  manufacturerRaw?: string;
  manufacturerNormalized?: string;
  modelNumberRaw?: string;
  modelNumberCleanGuess?: string;
  description?: string;
  technicalAttributes?: TechnicalAttributes;
  contacts?: FixtureContact[];
  manufacturerDomainHints?: string[];
  intakeEvidence?: FixtureEvidence[];
  searchHints?: string[];
};

export type SearchResultSourceTypeGuess =
  | "manufacturer_product_page"
  | "manufacturer_pdf"
  | "manufacturer_ordering_guide"
  | "distributor_page"
  | "catalog_aggregator"
  | "unknown";

export type SearchResult = {
  title: string;
  url: string;
  snippet: string;
  domain: string;
  rank: number;
  sourceTypeGuess: SearchResultSourceTypeGuess;
  confidence: number;
};

export type SearchAttempt = {
  query: string;
  source: string;
  results: SearchResult[];
  timestamp: string;
  success: boolean;
  notes?: string;
};

export type FetchedSource = {
  url: string;
  domain: string;
  title: string;
  mimeType: string;
  text: string;
  html?: string;
  pdfText?: string;
  pages?: string[];
  fetchedAt: string;
  fetchStatus: "ok" | "blocked" | "error" | "skipped";
  sourceType: SearchResultSourceTypeGuess;
};

export type SpecEvidence = {
  field: string;
  value: string;
  sourceUrl: string;
  sourceType: SearchResultSourceTypeGuess;
  pageNumber?: number;
  evidenceText: string;
  confidence: number;
};

export type OrderingGuideSegment = {
  name: string;
  position: number;
  allowedValues: string[];
  required: boolean;
  evidence: string;
};

export type OrderingGuide = {
  productFamily?: string;
  baseModel?: string;
  structureDescription?: string;
  segments: OrderingGuideSegment[];
};

export type ResolvedFixtureStatus =
  | "resolved"
  | "resolved_partial"
  | "needs_review"
  | "not_found"
  | "conflicting_sources";

export type SpecSheetSegmentStatus =
  | "confirmed"
  | "inferred_from_valid_option"
  | "unresolved"
  | "conflict";

export type SpecSheetSegmentEvidence = {
  segment: string;
  token?: string;
  status: SpecSheetSegmentStatus;
  reason: string;
};

export type UnresolvedPlaceholder = {
  segment: string;
  reason: string;
  /** OEM order-code tokens parsed from the spec sheet ordering guide for this segment. */
  allowedValues?: string[];
};

export type ResolvedFixture = {
  fixtureId: string;
  tag?: string;
  status: ResolvedFixtureStatus;
  manufacturer?: string;
  manufacturerDomain?: string;
  productFamily?: string;
  specSheetUrl?: string;
  productPageUrl?: string;
  finalModelNumber?: string;
  modelNumberRaw?: string;
  unresolvedPlaceholders: UnresolvedPlaceholder[];
  specSheetSegments: SpecSheetSegmentEvidence[];
  orderingGuide?: OrderingGuide;
  orderingGuidePageNumbers?: number[];
  resolvedAttributes: Record<string, string>;
  unresolvedAttributes: Record<string, string>;
  confidenceScore: number;
  confidenceLabel: "high" | "medium" | "low" | "needs_review";
  evidence: SpecEvidence[];
  rejectedSources: string[];
  searchAttempts: SearchAttempt[];
  nextActions: string[];
};

export type SpecSearchBatchResult = {
  projectId?: string;
  resolved: ResolvedFixture[];
  resolvedPartial: ResolvedFixture[];
  needsReview: ResolvedFixture[];
  notFound: ResolvedFixture[];
  summary: {
    total: number;
    resolved: number;
    resolvedPartial: number;
    needsReview: number;
    notFound: number;
    averageConfidence: number;
  };
};

export type SpecSearchOptions = {
  maxConcurrency?: number;
  maxSearchAttemptsPerFixture?: number;
  maxFetchedSourcesPerFixture?: number;
  maxOfficialDomainSearches?: number;
  maxDistributorClueSearches?: number;
  requireOfficialSource?: boolean;
  /** When true (default), run OpenAI web_search + LLM browse + vision enrichment. */
  useOpenAiWebSearchFallback?: boolean;
  /** Max headless Chromium retries per fixture when HTTP fetch is blocked. */
  maxHeadlessPdfAttempts?: number;
};

export type WebSearchProvider = {
  name: string;
  searchWeb(query: string): Promise<SearchResult[]>;
};

export type SpecSearcherCache = {
  getManufacturerDomain(manufacturer: string): Promise<string | null | undefined>;
  setManufacturerDomain(manufacturer: string, domain: string): Promise<void>;
  getSpecSheetUrl(key: string): Promise<string | null | undefined>;
  setSpecSheetUrl(key: string, url: string): Promise<void>;
};

export const DEFAULT_SPEC_SEARCH_OPTIONS: Required<SpecSearchOptions> = {
  maxConcurrency: 2,
  maxSearchAttemptsPerFixture: 14,
  maxFetchedSourcesPerFixture: 14,
  maxOfficialDomainSearches: 8,
  maxDistributorClueSearches: 3,
  requireOfficialSource: true,
  useOpenAiWebSearchFallback: true,
  maxHeadlessPdfAttempts: 12,
};

export const PLACEHOLDER_PREFIX = "__";
export const PLACEHOLDER_SUFFIX = "_UNKNOWN__";

export function formatUnresolvedPlaceholder(segment: string): string {
  const key = segment.trim().toUpperCase().replace(/\s+/g, "_");
  return `${PLACEHOLDER_PREFIX}${key}${PLACEHOLDER_SUFFIX}`;
}
