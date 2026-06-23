/**
 * Schedule vs OEM cross-validation — shared by extraction agent and procurement agent.
 */

import {
  pruneUnknownConfigurationItems,
  unknownConfigurationIssueLines,
} from "@/lib/services/fixtureManufacturerUnknownConfigIssues";
import {
  catalogModelsFuzzyEquivalent,
  isManufacturerConfiguratorUrl,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { applyManufacturerEnrichmentToLine } from "@/lib/services/fixtureScheduleManufacturerEnrich.service";
import {
  isDuplicateIdentityExtraFieldKey,
  type ScheduleGapFieldKey,
} from "@/lib/services/fixtureScheduleManufacturerGaps";
import {
  clampManufacturerEnrichmentNotes,
  MANUFACTURER_ENRICH_MIN_CONFIDENCE,
  type FixtureManufacturerEnrichment,
} from "@/schemas/fixtureManufacturerEnrichment";
import type {
  CrossValidationConflict,
  CrossValidationReport,
} from "@/schemas/fixtureScheduleExtractionAgent";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import { scheduleModelNumber } from "@/schemas/fixtureSchedule";
import {
  canonicalExtraFieldKey,
  consolidateExtraFieldsRecord,
  normalizeExtraFieldValue,
} from "@/schemas/fixtureScheduleColumns";

const SPEC_FIELDS: ScheduleGapFieldKey[] = [
  "lampType",
  "wattage",
  "load",
  "wattsPerFoot",
  "voltage",
  "mounting",
  "dimming",
  "colorTemp",
  "lumens",
  "driver",
];

function trustedOemExtraFields(
  enrichment: FixtureManufacturerEnrichment
): Record<string, string> {
  return consolidateExtraFieldsRecord({
    ...(enrichment.filledExtraFields ?? {}),
    ...(enrichment.oemAdditionalFields ?? {}),
  }) ?? {};
}

function normalizeSpecValue(v: string | null | undefined): string {
  return (v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function specValuesConflict(schedule: string, oem: string): boolean {
  const a = normalizeSpecValue(schedule);
  const b = normalizeSpecValue(oem);
  if (!a || !b) return false;
  if (a === b) return false;
  if (a.includes(b) || b.includes(a)) return false;
  return true;
}

/** Reconcile schedule takeoff vs OEM proof — tag/qty stay as scope keys; specs/model follow OEM when verified. */
export function crossValidateScheduleWithOemEvidence(
  line: FixtureScheduleLineDraft,
  enrichment: FixtureManufacturerEnrichment
): CrossValidationReport {
  const scheduleModel = scheduleModelNumber(line) ?? "";
  const resolvedModel = enrichment.resolvedModel?.trim() || scheduleModel;
  const conflicts: CrossValidationConflict[] = [];
  const humanReviewItems: string[] = [...(enrichment.unknownConfigurationItems ?? [])];

  const modelVerified =
    Boolean(enrichment.modelMatchOnPage) ||
    (enrichment.modelConfigurationCompleteness ?? 0) >= 1 ||
    enrichment.status === "verified";
  const nearMatchWithSpec =
    modelVerified &&
    Boolean(enrichment.specSheetUrl?.trim()) &&
    (enrichment.unknownConfigurationItems?.length ?? 0) > 0;
  const trusted =
    enrichment.status === "verified" ||
    (modelVerified && enrichment.confidence >= MANUFACTURER_ENRICH_MIN_CONFIDENCE) ||
    (nearMatchWithSpec && enrichment.confidence >= 0.72);

  if (
    scheduleModel &&
    resolvedModel &&
    !catalogModelsFuzzyEquivalent(scheduleModel, resolvedModel) &&
    modelVerified
  ) {
    conflicts.push({
      field: "model",
      scheduleValue: scheduleModel,
      oemValue: resolvedModel,
      message: trusted
        ? "Schedule model # corrected from OEM catalog / ordering guide."
        : "Schedule model # differs from OEM — verify before buy-out.",
      severity: trusted ? "info" : "warn",
    });
    if (!trusted) {
      humanReviewItems.push(
        `Model mismatch: schedule “${scheduleModel.slice(0, 48)}” vs OEM “${resolvedModel.slice(0, 48)}”`
      );
    }
  }

  const filled = enrichment.filledFields ?? {};
  for (const key of SPEC_FIELDS) {
    const scheduleVal = line[key]?.trim();
    const oemVal = filled[key]?.trim();
    if (!oemVal) continue;
    if (!scheduleVal) continue;
    if (!specValuesConflict(scheduleVal, oemVal)) continue;
    conflicts.push({
      field: key,
      scheduleValue: scheduleVal,
      oemValue: oemVal,
      message: trusted
        ? `Schedule ${key} corrected from OEM spec sheet.`
        : `Schedule ${key} differs from OEM — verify before procurement.`,
      severity: trusted ? "info" : "warn",
    });
    if (!trusted) {
      humanReviewItems.push(`${key}: schedule “${scheduleVal.slice(0, 40)}” vs OEM “${oemVal.slice(0, 40)}”`);
    }
  }

  const scheduleExtras = consolidateExtraFieldsRecord(line.extraFields) ?? {};
  const oemExtras = trustedOemExtraFields(enrichment);
  for (const [key, oemVal] of Object.entries(oemExtras)) {
    if (isDuplicateIdentityExtraFieldKey(key)) continue;
    const scheduleVal = scheduleExtras[key]?.trim();
    if (!scheduleVal) continue;
    if (!specValuesConflict(scheduleVal, oemVal)) continue;
    conflicts.push({
      field: key,
      scheduleValue: scheduleVal,
      oemValue: oemVal,
      message: trusted
        ? `Schedule ${key} corrected from OEM spec sheet.`
        : `Schedule ${key} differs from OEM - verify before procurement.`,
      severity: trusted ? "info" : "warn",
    });
    if (!trusted) {
      humanReviewItems.push(`${key}: schedule "${scheduleVal.slice(0, 40)}" vs OEM "${oemVal.slice(0, 40)}"`);
    }
  }

  if (!modelVerified && scheduleModel && enrichment.status !== "verified") {
    const specBacked =
      Boolean(enrichment.specSheetUrl?.trim()) &&
      Boolean(enrichment.proofPageStoredFileId || enrichment.proofGuideImageStoredFileIds?.length);
    const configurableOrderCode =
      (enrichment.modelConfigurationCompleteness ?? 0) >= 0.5 ||
      Boolean(enrichment.modelMatchOnPage && specBacked);

    if (specBacked && configurableOrderCode) {
      /* Schedule order code accepted — literal PDF token match is not required for configurable fixtures. */
    } else if (enrichment.specSheetUrl?.trim() && enrichment.proofPageStoredFileId) {
      humanReviewItems.push(
        "Agent read the spec sheet but could not fully decode the order code from the ordering guide."
      );
    } else {
      humanReviewItems.push("OEM catalog not fully verified for this model #.");
    }
  }

  if (
    enrichment.productPageUrl &&
    isManufacturerConfiguratorUrl(enrichment.productPageUrl) &&
    humanReviewItems.length === 0 &&
    !modelVerified
  ) {
    humanReviewItems.push("Configurator page found — confirm option codes match the schedule row.");
  }

  const uniqueReview = pruneUnknownConfigurationItems(scheduleModel, {
    status: enrichment.status,
    modelMatchOnPage: enrichment.modelMatchOnPage,
    modelConfigurationCompleteness: enrichment.modelConfigurationCompleteness,
    unknownConfigurationItems: humanReviewItems.map((s) => s.trim()).filter(Boolean),
  }).slice(0, 12);

  return {
    trustOemSpecs: trusted && conflicts.every((c) => c.severity !== "block"),
    trustResolvedModel: modelVerified && Boolean(resolvedModel),
    scheduleModel: scheduleModel || null,
    resolvedModel: resolvedModel || null,
    conflicts,
    humanReviewItems: uniqueReview.slice(0, 12),
  };
}

/** Merge takeoff + OEM proof — procurement expert output: complete, corrected, cited. */
export function synthesizeFixtureRowWithOemEvidence(
  line: FixtureScheduleLineDraft,
  enrichment: FixtureManufacturerEnrichment,
  validation: CrossValidationReport
): FixtureScheduleLineDraft {
  let out = applyManufacturerEnrichmentToLine(line, enrichment);

  if (validation.trustOemSpecs) {
    const filled = enrichment.filledFields ?? {};
    for (const key of SPEC_FIELDS) {
      const oemVal = filled[key]?.trim();
      if (!oemVal) continue;
      const scheduleVal = line[key]?.trim();
      if (!scheduleVal || specValuesConflict(scheduleVal, oemVal)) {
        out = { ...out, [key]: oemVal };
      }
    }
    const extras = consolidateExtraFieldsRecord(out.extraFields) ?? {};
    for (const [key, value] of Object.entries(trustedOemExtraFields(enrichment))) {
      const trimmedKey = key.trim();
      const trimmedValue = value?.trim();
      if (!trimmedKey || !trimmedValue || isDuplicateIdentityExtraFieldKey(trimmedKey)) {
        continue;
      }
      const canonical = canonicalExtraFieldKey(trimmedKey);
      const normalizedOemValue = normalizeExtraFieldValue(canonical, trimmedValue);
      const scheduleValue = extras[canonical]?.trim();
      if (!scheduleValue || specValuesConflict(scheduleValue, normalizedOemValue)) {
        extras[canonical] = normalizedOemValue;
      }
    }
    if (Object.keys(extras).length > 0) {
      out = { ...out, extraFields: extras };
    }
  }

  if (validation.trustResolvedModel && validation.resolvedModel && validation.trustOemSpecs) {
    const scheduleModel = scheduleModelNumber(line);
    if (
      scheduleModel &&
      validation.resolvedModel &&
      !catalogModelsFuzzyEquivalent(scheduleModel, validation.resolvedModel)
    ) {
      out = { ...out, model: validation.resolvedModel };
    }
  }

  const en = out.manufacturerEnrichment;
  if (!en) return out;

  const reviewIssues = unknownConfigurationIssueLines(
    validation.humanReviewItems,
    scheduleModelNumber(line) ?? ""
  );
  const conflictNotes = validation.conflicts
    .filter((c) => c.severity === "warn")
    .map((c) => c.message)
    .slice(0, 4);

  const mergedIssues = [...(en.verificationIssues ?? []), ...reviewIssues, ...conflictNotes];
  const uniqueIssues = [...new Set(mergedIssues)].slice(0, 8);

  const prunedReview = pruneUnknownConfigurationItems(scheduleModelNumber(line) ?? "", {
    ...en,
    unknownConfigurationItems: validation.humanReviewItems.length
      ? validation.humanReviewItems
      : en.unknownConfigurationItems,
  });

  out = {
    ...out,
    manufacturerEnrichment: {
      ...en,
      unknownConfigurationItems: prunedReview.length ? prunedReview : undefined,
      notes: clampManufacturerEnrichmentNotes(
        [
          en.notes,
          validation.trustOemSpecs
            ? null
            : "Agent: OEM proof not verified — schedule values kept pending review.",
          validation.conflicts.length
            ? `Cross-validation: ${validation.conflicts.length} field conflict(s) with schedule.`
            : null,
        ]
          .filter(Boolean)
          .join(" — ")
      ),
      verificationIssues: uniqueIssues.length ? uniqueIssues : en.verificationIssues,
    },
  };

  return out;
}
