import type { ResolvedFixture, SearchAttempt } from "@/lib/services/spec-searcher/types";

export type SpecSearchTraceSummary = {
  attemptCount: number;
  rejectedCount: number;
  openAiStages: string[];
  topCandidateUrls: string[];
  hasSpecSheet: boolean;
  hasProductPage: boolean;
  failureHeadline: string;
};

/** Human-readable diagnosis for the workbench search trace panel. */
export function summarizeSpecSearchTrace(result: ResolvedFixture): SpecSearchTraceSummary {
  const openAiStages = [
    ...new Set(
      result.searchAttempts
        .map((attempt) => attempt.source)
        .filter((source) => /openai|llm/i.test(source))
    ),
  ];

  const urlSeen = new Set<string>();
  const topCandidateUrls: string[] = [];
  for (const attempt of result.searchAttempts) {
    for (const hit of attempt.results) {
      if (urlSeen.has(hit.url)) continue;
      urlSeen.add(hit.url);
      topCandidateUrls.push(hit.url);
      if (topCandidateUrls.length >= 12) break;
    }
    if (topCandidateUrls.length >= 12) break;
  }

  let failureHeadline = "Spec search completed.";
  if (!result.specSheetUrl && !result.productPageUrl) {
    failureHeadline = "No OEM URLs could be confirmed.";
  } else if (!result.specSheetUrl) {
    failureHeadline =
      "Product page URL known, but no spec sheet PDF was fetched or identity-validated.";
  } else if (result.unresolvedPlaceholders.some((p) => p.segment === "ordering_guide")) {
    failureHeadline = "Spec sheet found but ordering guide could not be parsed.";
  }

  return {
    attemptCount: result.searchAttempts.length,
    rejectedCount: result.rejectedSources.length,
    openAiStages,
    topCandidateUrls,
    hasSpecSheet: Boolean(result.specSheetUrl),
    hasProductPage: Boolean(result.productPageUrl),
    failureHeadline,
  };
}

export function formatSearchAttemptSource(source: string): string {
  const labels: Record<string, string> = {
    "deterministic-oem": "Deterministic OEM search",
    "proactive-openai-web-search": "OpenAI web search (initial)",
    "extended-openai-web-search": "OpenAI web search (extended)",
    "intake-openai-research": "Intake-driven OpenAI research",
    "intake-reverse-image-search": "Schedule image search",
    "intake-openai-llm-browse": "Intake LLM browse",
    "openai-web-search": "OpenAI web search",
    "product-page-drill": "Product page drill-down",
    "headless-preview": "Headless browser",
  };
  if (labels[source]) return labels[source];
  if (source.startsWith("direct-guess:")) return "Direct URL rescue";
  if (source.startsWith("final-product-page-drill")) return "Final product page drill-down";
  return source.replace(/[-_]/g, " ");
}

export function searchAttemptResultUrls(attempt: SearchAttempt): string[] {
  return attempt.results.map((result) => result.url);
}
