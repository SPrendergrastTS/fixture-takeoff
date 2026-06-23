/**
 * Tool descriptors for the multi-phase agent.
 *
 * Each phase composes a small set of these. Tools are thin pass-throughs to
 * the existing services so logic stays in one place; this file is the
 * single source of truth for what the agent is allowed to do.
 */

import { isOpenAiConfigured } from "@/lib/env";

export { isOpenAiConfigured } from "@/lib/env";

// PDF / scoring / classification --------------------------------------------
export {
  buildPageTextSample,
  detectSchedulePageNumbers,
  fixtureTableContentBoost,
  getLightingSchedulePageCandidates,
  getPageTexts,
  inventoryPdfPages,
  pageTextItemsToTsv,
  scorePageForLightingFixtureSchedule,
  type PdfPageInventory,
} from "@/lib/services/fixtureSchedulePdf.service";

export {
  detectScannedSchedulePages,
  formatScannedPdfWarning,
  layoutMemoryNomination,
  summarizeExtractionQuality,
  checkPageTagCompleteness,
  formatTagCompletenessWarning,
  type ExtractionQualitySummary,
} from "@/lib/services/fixtureScheduleExtractionQuality.service";

// Table parsing (still useful for required-field grounding) -----------------
export {
  compareLuminaireScheduleTags,
  detectScheduleLayoutFromTableTsv,
  expectedTagsFromTableTsv,
  parseLuminaireTagParts,
  parseMergedCardRangeSegments,
  parseScheduleRowsFromTableTsv,
  applyLuminaireTypeOrderIfApplicable,
  orderFixtureLinesBySchedulePages,
  type ScheduleLayoutKind,
} from "@/lib/services/fixtureScheduleTableParse.service";

// Schedule fields / columns -------------------------------------------------
export {
  FIXTURE_SCHEDULE_CANONICAL_FIELDS,
  FIXTURE_REQUIRED_EXTRACTION_FIELDS,
  FIXTURE_SCHEDULE_FIELD_LABELS,
  canonicalFieldFromHeader,
  canonicalExtraFieldKey,
  consolidateExtraFieldsRecord,
  extraFieldColumnDisplayLabel,
  formatColumnHeaderLabel,
  normalizeExtraFieldHeader,
  normalizeExtraFieldValue,
  type FixtureScheduleCanonicalField,
} from "@/schemas/fixtureScheduleColumns";

// Manufacturer enrichment (Enrich phase) ------------------------------------
export {
  enrichFixtureLinesFromManufacturerWeb,
  reEnrichUnconfirmedOemLines,
  enrichSingleFixtureLine,
  lineEligibleForManufacturerEnrich,
  enrichmentAllowsGapFill,
  applyManufacturerEnrichmentToLine,
  MAX_MANUFACTURER_ENRICH_LINES,
  type MfrEnrichProgressCallback,
} from "@/lib/services/fixtureScheduleManufacturerEnrich.service";

export {
  collectScheduleExtraFieldKeys,
  listScheduleSpecGaps,
  listScheduleSpecGapsAfterFill,
  hasFilledFieldValues,
  mergeFilledFields,
  mergeFilledExtraFields,
  type ScheduleGapFieldKey,
} from "@/lib/services/fixtureScheduleManufacturerGaps";

// OEM web helpers
export {
  resolveOfficialManufacturerSite,
  searchFixtureOnManufacturerSite,
  searchFixtureOnManufacturerSiteWithRetry,
  ensureManufacturerSearchHasSpecSheet,
  pickPrimaryDocumentUrl,
  extractFilledFieldsFromManufacturerSpecText,
  extractFilledFieldsFromManufacturerHtml,
  extractSpecsFromManufacturerSpecText,
  type BrandSearchAnchor,
} from "@/lib/services/openAiFixtureManufacturerEnrich.service";

export {
  catalogModelsFuzzyEquivalent,
  evaluateCatalogOnManufacturerDocument,
  isExactCatalogOnManufacturerDocument,
  isConfiguredCatalogOnManufacturerDocument,
  scheduleModelHasPlaceholder,
  manufacturerDomainGuess,
  manufacturerProgressSlug,
  normalizeManufacturerKey,
} from "@/lib/services/fixtureManufacturerWeb.service";

export { deterministicManufacturerProductSearch } from "@/lib/services/fixtureManufacturerDeterministicSearch.service";

export {
  resolveManufacturerModelFromDocument,
  buildScheduleRowKnowledgeBlock,
  modelVerifiedOnManufacturerDocument,
  applyManufacturerModelResolution,
  unknownConfigurationIssueLines,
} from "@/lib/services/fixtureManufacturerModelResolution.service";

export {
  captureManufacturerProof,
  captureProductImageForEnrichment,
  proofCaptureTargetUrls,
} from "@/lib/services/fixtureManufacturerProofCapture.service";

export {
  snapshotManufacturerVerification,
  buildManufacturerVerificationIssues,
  verificationIssuesForEnrichment,
  verificationProofSummaryForEnrichment,
  sanitizeVerificationIssues,
} from "@/lib/services/fixtureManufacturerVerificationIssues";

// Reconcile-phase utilities -------------------------------------------------
export { consolidateFixtureScheduleLines } from "@/lib/services/fixtureScheduleFieldConsolidation.service";
export { generateExecutiveDescriptionsForLines } from "@/lib/services/fixtureScheduleExecutiveDescription.service";
export { attachScheduleImagesFromPdf } from "@/lib/services/fixtureSchedulePdfImages.service";

// Memory + learning ---------------------------------------------------------
export {
  getFixtureStandingRulesPromptBlock,
  getFixtureManufacturerRulesPromptBlock,
  getDocumentPlanHints,
  resolveOrganizationIdForDrawingUpload,
  mergeFixtureCorrectionNominations,
} from "@/lib/services/fixtureAgentMemory.service";

// Schedule line shape helpers (no React, no DB) -----------------------------
export {
  coerceFixtureScheduleLine,
  coalesceScheduleModelFields,
  filterLightingFixtureLines,
  normalizeFixtureScheduleLines,
  mergeExtractedFixtureLines,
  scheduleModelNumber,
  scheduleProductName,
  segregateTakeoffDescriptionFields,
  splitScheduleProductNameAndModel,
  withSanitizedFixtureIdentifiers,
} from "@/schemas/fixtureSchedule";

// Cancellation --------------------------------------------------------------
export {
  assertExtractionNotCancelled,
  isExtractionRunCancelled,
  ExtractionCancelledError,
} from "@/lib/services/fixtureScheduleExtractionCancel.service";

// Agent-specific helpers ----------------------------------------------------
export { PdfPageRenderCache, renderPdfPage, renderPdfPageRegion, pngBufferToDataUrl, getPdfPageSize } from "@/lib/services/fixtureScheduleAgent/pdfPageRender.service";
export { loadPdfPageItems, type PageItemsAndTsv } from "@/lib/services/fixtureScheduleAgent/pdfTextItems.service";
export { detectFixtureZones, extractZoneText, validateZoneCoverage, joinMultiPageZoneText, type PdfPageItems, type PdfTextItem, type ZoneCoverage, type ZoneMap } from "@/lib/services/fixtureScheduleAgent/zones";

/** OpenAI must be configured for the agent — it drives every LLM phase. */
export function assertOpenAiConfigured(): void {
  if (!isOpenAiConfigured()) {
    throw new Error(
      "An OpenAI key is required for the fixture schedule agent. Configure Azure Key Vault to run extraction."
    );
  }
}
