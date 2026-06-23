import type {
  BidComparisonResponse,
  BidDocumentComparison,
  BidFixtureComparison,
} from "@/lib/fixture-intake/bids";
import type { EvidenceItem, FixtureSeed } from "@/lib/fixture-intake/types";
import type {
  ResolvedFixture,
  SearchAttempt,
  SpecEvidence,
  SpecFindResult,
} from "@/lib/services/spec-searcher/types";

const SPEC_FIXTURE_EVIDENCE_LIMIT = 18;
const BID_FIXTURE_EVIDENCE_LIMIT = 24;
const EVIDENCE_TEXT_LIMIT = 120;
const SEARCH_HINT_LIMIT = 8;
const CONTACT_LIMIT = 4;
const SPEC_EVIDENCE_LIMIT = 2;
const SPEC_SEGMENT_LIMIT = 12;
const PLACEHOLDER_LIMIT = 8;
const OPTION_LIMIT = 24;
const SEARCH_ATTEMPT_LIMIT = 8;
const SEARCH_RESULT_LIMIT = 5;
const PROMPT_TRACE_LIMIT = 2_000;

const PRIORITY_EVIDENCE_FIELD_PATTERN =
  /tag|model|manufacturer|qty|quantity|unit|price|total|tax|lead|alternate|note|contact|company|timestamp/i;

export function trimBidComparisonForTransport(
  comparison: BidComparisonResponse
): BidComparisonResponse {
  return {
    ...comparison,
    specFixtures: comparison.specFixtures.map((fixture) =>
      trimFixtureSeedForTransport(fixture, SPEC_FIXTURE_EVIDENCE_LIMIT)
    ),
    bids: comparison.bids.map(trimBidDocumentForTransport),
  };
}

function trimBidDocumentForTransport(bid: BidDocumentComparison): BidDocumentComparison {
  return {
    ...bid,
    fixtures: bid.fixtures.map(trimBidFixtureComparisonForTransport),
  };
}

function trimBidFixtureComparisonForTransport(
  comparison: BidFixtureComparison
): BidFixtureComparison {
  return {
    ...comparison,
    bidFixture: trimFixtureSeedForTransport(
      comparison.bidFixture,
      BID_FIXTURE_EVIDENCE_LIMIT
    ),
    specFixture: null,
    specOemResult: trimResolvedFixtureForTransport(comparison.specOemResult),
    bidSpecFindResult: trimSpecFindResultForTransport(comparison.bidSpecFindResult),
    bidOemResult: trimResolvedFixtureForTransport(comparison.bidOemResult),
    featureRows: comparison.featureRows.slice(0, 32),
    blockers: comparison.blockers.slice(0, 12),
  };
}

function trimFixtureSeedForTransport(
  fixture: FixtureSeed,
  evidenceLimit: number
): FixtureSeed {
  return {
    ...fixture,
    sourceEvidence: selectEvidenceForTransport(fixture.sourceEvidence, evidenceLimit).map(
      trimEvidenceItemForTransport
    ),
    contacts: fixture.contacts.slice(0, CONTACT_LIMIT),
    searchHints: fixture.searchHints
      .slice(0, SEARCH_HINT_LIMIT)
      .map((hint) => trimText(hint, 180)),
  };
}

function selectEvidenceForTransport(items: EvidenceItem[], limit: number): EvidenceItem[] {
  if (items.length <= limit) return items;

  const selected: EvidenceItem[] = [];
  const seen = new Set<EvidenceItem>();
  const add = (item: EvidenceItem) => {
    if (seen.has(item) || selected.length >= limit) return;
    selected.push(item);
    seen.add(item);
  };

  for (const item of items) {
    if (item.value?.trim() && PRIORITY_EVIDENCE_FIELD_PATTERN.test(item.fieldName)) add(item);
  }
  for (const item of items) {
    if (item.value?.trim()) add(item);
  }
  for (const item of items) add(item);

  return selected;
}

function trimEvidenceItemForTransport(item: EvidenceItem): EvidenceItem {
  return {
    ...item,
    rawText: trimText(item.rawText, EVIDENCE_TEXT_LIMIT),
  };
}

function trimSpecFindResultForTransport(result: SpecFindResult | null): SpecFindResult | null {
  if (!result) return null;

  return {
    ...result,
    fetchedSource: result.fetchedSource
      ? {
          url: result.fetchedSource.url,
          domain: result.fetchedSource.domain,
          title: result.fetchedSource.title,
          mimeType: result.fetchedSource.mimeType,
          text: "",
          fetchedAt: result.fetchedSource.fetchedAt,
          fetchStatus: result.fetchedSource.fetchStatus,
          sourceType: result.fetchedSource.sourceType,
        }
      : undefined,
    orderingGuidePreview: undefined,
    searchAttempts: trimSearchAttemptsForTransport(result.searchAttempts),
    rejectedSources: [],
    evidence: trimSpecEvidenceForTransport(result.evidence),
  };
}

function trimResolvedFixtureForTransport(result: ResolvedFixture | null): ResolvedFixture | null {
  if (!result) return null;

  return {
    ...result,
    orderingGuide: undefined,
    evidence: trimSpecEvidenceForTransport(result.evidence),
    rejectedSources: [],
    searchAttempts: trimSearchAttemptsForTransport(result.searchAttempts),
    nextActions: [],
    unresolvedPlaceholders: result.unresolvedPlaceholders
      .slice(0, PLACEHOLDER_LIMIT)
      .map((placeholder) => ({ ...placeholder, allowedValues: undefined })),
    specSheetSegments: result.specSheetSegments.slice(0, SPEC_SEGMENT_LIMIT),
    configuratorMirror: result.configuratorMirror
      ? {
          ...result.configuratorMirror,
          segments: result.configuratorMirror.segments.map((segment) => ({
            ...segment,
            allowedValues: segment.allowedValues.slice(0, OPTION_LIMIT),
          })),
        }
      : undefined,
  };
}

function trimSpecEvidenceForTransport(evidence: SpecEvidence[]): SpecEvidence[] {
  return evidence.slice(0, SPEC_EVIDENCE_LIMIT).map((item) => ({
    ...item,
    evidenceText: trimText(item.evidenceText, EVIDENCE_TEXT_LIMIT),
  }));
}

function trimSearchAttemptsForTransport(attempts: SearchAttempt[]): SearchAttempt[] {
  return attempts.slice(0, SEARCH_ATTEMPT_LIMIT).map((attempt) => ({
    ...attempt,
    query: trimText(attempt.query, 320),
    notes: attempt.notes ? trimText(attempt.notes, 320) : undefined,
    results: attempt.results.slice(0, SEARCH_RESULT_LIMIT).map((result) => ({
      ...result,
      title: trimText(result.title, 160),
      snippet: trimText(result.snippet, 320),
    })),
    promptTrace: attempt.promptTrace
      ? {
          ...attempt.promptTrace,
          systemPrompt: attempt.promptTrace.systemPrompt
            ? trimText(attempt.promptTrace.systemPrompt, PROMPT_TRACE_LIMIT)
            : undefined,
          userPrompt: attempt.promptTrace.userPrompt
            ? trimText(attempt.promptTrace.userPrompt, PROMPT_TRACE_LIMIT)
            : undefined,
        }
      : undefined,
  }));
}

function trimText(value: string, limit: number): string {
  return value.length <= limit ? value : value.slice(0, limit);
}
