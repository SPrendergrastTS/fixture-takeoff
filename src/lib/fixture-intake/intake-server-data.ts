import { cache } from "react";

import type { BidComparisonResponse } from "@/lib/fixture-intake/bids";
import { trimBidComparisonForTransport } from "@/lib/fixture-intake/bid-comparison-transport";
import type { ProjectContextResponse } from "@/lib/fixture-intake/project-context";
import type {
  EvidenceItem,
  ExtractionResult,
  FixtureSeed,
  IntakeDocumentSummary,
} from "@/lib/fixture-intake/types";
import type { ResolvedFixture, SpecFindResult } from "@/lib/services/spec-searcher/types";
import {
  getLocalIntakeDocumentResultFast,
  listLocalIntakeDocumentSummariesFast,
} from "@/lib/services/fixture-intake-local/intake-read.service";
import { getLocalBidComparison } from "@/lib/services/fixture-intake-local/bid-api.service";
import { listLocalAgentResultsForDocument } from "@/lib/services/fixture-intake-local/intake-api.service";
import { listLocalProjectContextFilesFast } from "@/lib/services/fixture-intake-local/project-context-read.service";

export type FixtureIntakeInitialView = "schedule" | "bids" | "files";

export type FixtureIntakeWorkbenchInitialData = {
  summaries: IntakeDocumentSummary[];
  selectedDocument: ExtractionResult | null;
  projectContext: ProjectContextResponse | null;
  bidComparison: BidComparisonResponse | null;
  agentResults: {
    specFindResults: SpecFindResult[];
    modelConfigureResults: ResolvedFixture[];
  } | null;
};

export const loadIntakeShellSummaries = cache(async (): Promise<IntakeDocumentSummary[]> => {
  return listLocalIntakeDocumentSummariesFast();
});

export async function loadFixtureIntakeWorkbenchInitialData(input: {
  documentId: string | null;
  view: FixtureIntakeInitialView;
}): Promise<FixtureIntakeWorkbenchInitialData> {
  const summaries = await loadIntakeShellSummaries();
  const documentId = input.documentId?.trim() || null;

  if (!documentId) {
    return {
      summaries,
      selectedDocument: null,
      projectContext: null,
      bidComparison: null,
      agentResults: null,
    };
  }

  const [selectedDocument, projectContext, bidComparison, agentResults] = await Promise.all([
    getDocumentOrNull(documentId),
    getProjectContextOrNull(documentId),
    getBidComparisonOrNull(documentId),
    getAgentResultsOrNull(documentId),
  ]);

  return {
    summaries,
    selectedDocument: selectedDocument ? trimInitialExtractionResult(selectedDocument) : null,
    projectContext,
    bidComparison,
    agentResults: agentResults ? trimInitialAgentResults(agentResults) : null,
  };
}

async function getDocumentOrNull(documentId: string): Promise<ExtractionResult | null> {
  try {
    return await getLocalIntakeDocumentResultFast(documentId);
  } catch {
    return null;
  }
}

async function getProjectContextOrNull(documentId: string): Promise<ProjectContextResponse | null> {
  try {
    return await listLocalProjectContextFilesFast(documentId);
  } catch {
    return null;
  }
}

async function getBidComparisonOrNull(documentId: string): Promise<BidComparisonResponse | null> {
  try {
    return trimBidComparisonForTransport(await getLocalBidComparison(documentId));
  } catch {
    return null;
  }
}

async function getAgentResultsOrNull(documentId: string): Promise<{
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
} | null> {
  try {
    return await listLocalAgentResultsForDocument(documentId);
  } catch {
    return null;
  }
}

function trimInitialAgentResults(results: {
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
}): {
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
} {
  return {
    specFindResults: results.specFindResults.map(trimInitialSpecFindResult),
    modelConfigureResults: results.modelConfigureResults,
  };
}

function trimInitialExtractionResult(result: ExtractionResult): ExtractionResult {
  return {
    ...result,
    fixtures: result.fixtures.map(trimInitialFixtureSeed),
  };
}

function trimInitialFixtureSeed(fixture: FixtureSeed): FixtureSeed {
  return {
    ...fixture,
    sourceEvidence: fixture.sourceEvidence.map(trimInitialEvidenceItem),
  };
}

function trimInitialEvidenceItem(item: EvidenceItem): EvidenceItem {
  return {
    ...item,
    rawText: trimInitialEvidenceText(item.rawText),
  };
}

function trimInitialSpecFindResult(result: SpecFindResult): SpecFindResult {
  if (!result.fetchedSource) return result;
  const source = result.fetchedSource;
  return {
    ...result,
    fetchedSource: {
      url: source.url,
      domain: source.domain,
      title: source.title,
      mimeType: source.mimeType,
      text: trimInitialSourceText(source.text),
      ...(source.pdfText ? { pdfText: trimInitialSourceText(source.pdfText) } : {}),
      fetchedAt: source.fetchedAt,
      fetchStatus: source.fetchStatus,
      sourceType: source.sourceType,
    },
  };
}

function trimInitialSourceText(value: string): string {
  const limit = 2000;
  return value.length <= limit ? value : value.slice(0, limit);
}

function trimInitialEvidenceText(value: string): string {
  const limit = 800;
  return value.length <= limit ? value : value.slice(0, limit);
}
