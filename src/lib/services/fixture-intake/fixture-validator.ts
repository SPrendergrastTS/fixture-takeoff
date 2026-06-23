import type { FixtureCandidate, FixtureCandidateStatus } from "@/lib/services/fixture-intake/types";

export type FixtureValidationResult = {
  fixtures: FixtureCandidate[];
  warnings: string[];
};

export function validateFixtureCandidates(fixtures: FixtureCandidate[]): FixtureValidationResult {
  const warnings: string[] = [];
  const tagIndex = new Map<string, FixtureCandidate[]>();

  for (const fixture of fixtures) {
    if (fixture.tag) {
      const list = tagIndex.get(fixture.tag) ?? [];
      list.push(fixture);
      tagIndex.set(fixture.tag, list);
    }
  }

  const validated = fixtures.map((fixture) => validateOne(fixture, tagIndex, warnings));
  return { fixtures: validated, warnings: summarizeValidationWarnings(validated, warnings) };
}

function summarizeValidationWarnings(
  fixtures: FixtureCandidate[],
  detailWarnings: string[]
): string[] {
  const missingData = fixtures.filter((f) => f.status === "missing_required_data");
  const needsReview = fixtures.filter((f) => f.status === "needs_user_review");
  const duplicates = fixtures.filter((f) => f.status === "likely_duplicate");
  const out: string[] = [];

  if (missingData.length > 0) {
    out.push(
      missingData.length === 1
        ? `Fixture ${missingData[0]?.tag ?? missingData[0]?.id}: no tag or searchable schedule text`
        : `${missingData.length} fixtures could not be matched to schedule rows`
    );
  }
  if (needsReview.length > 0) {
    const missingMfrModel = needsReview.filter(
      (f) => f.missingRequiredFields.includes("manufacturer") || f.missingRequiredFields.includes("modelNumber")
    );
    if (missingMfrModel.length > 0) {
      const missingManufacturerOnly = missingMfrModel.filter(
        (f) =>
          f.missingRequiredFields.includes("manufacturer") &&
          !f.missingRequiredFields.includes("modelNumber")
      );
      const missingModelOnly = missingMfrModel.filter(
        (f) =>
          f.missingRequiredFields.includes("modelNumber") &&
          !f.missingRequiredFields.includes("manufacturer")
      );
      const missingBoth = missingMfrModel.length - missingManufacturerOnly.length - missingModelOnly.length;
      if (missingManufacturerOnly.length > 0) {
        out.push(
          `${missingManufacturerOnly.length} fixture(s) are missing manufacturer - model/description were extracted for review`
        );
      }
      if (missingModelOnly.length > 0) {
        out.push(
          `${missingModelOnly.length} fixture(s) are missing model number - manufacturer/description were extracted for review`
        );
      }
      if (missingBoth > 0) {
        out.push(
          `${missingBoth} fixture(s) have tag + description only - manufacturer/model not found in uploaded sources`
        );
      }
    } else {
      out.push(`${needsReview.length} fixture(s) need manual review after intake`);
    }
  }
  if (duplicates.length > 0) {
    out.push(`${duplicates.length} duplicate tag(s) detected across sources`);
  }

  if (out.length > 0) return [...new Set(out)];

  return [...new Set(detailWarnings)];
}

function validateOne(
  fixture: FixtureCandidate,
  tagIndex: Map<string, FixtureCandidate[]>,
  warnings: string[]
): FixtureCandidate {
  const missingRequiredFields: FixtureCandidate["missingRequiredFields"] = [];
  const conflicts: string[] = [...fixture.conflicts];

  if (!fixture.tag?.trim()) missingRequiredFields.push("tag");
  if (!fixture.manufacturerRaw?.trim()) missingRequiredFields.push("manufacturer");
  if (!fixture.modelNumberRaw?.trim()) missingRequiredFields.push("modelNumber");

  if (fixture.modelNumberRaw && fixture.modelNumberRaw.trim().length < 3) {
    conflicts.push("Model number is suspiciously short");
  }

  if (fixture.tag) {
    const siblings = tagIndex.get(fixture.tag) ?? [];
    if (siblings.length > 1 && !siblings.some(isCommercialBidComponent)) {
      const mfrs = new Set(siblings.map((s) => s.manufacturerRaw?.trim()).filter(Boolean));
      const models = new Set(siblings.map((s) => s.modelNumberRaw?.trim()).filter(Boolean));
      if (mfrs.size > 1 || models.size > 1) {
        conflicts.push(`Duplicate tag ${fixture.tag} with conflicting manufacturer/model`);
      } else {
        conflicts.push(`Duplicate tag ${fixture.tag} across sources`);
      }
    }
  }

  if (
    fixture.manufacturerRaw &&
    fixture.modelNumberRaw &&
    !modelLooksCompatible(fixture.manufacturerRaw, fixture.modelNumberRaw)
  ) {
    conflicts.push("Manufacturer and model number may not belong together");
  }

  const status = deriveStatus(missingRequiredFields, conflicts, fixture.confidence, fixture);

  if (status === "needs_user_review" && missingRequiredFields.length > 0) {
    warnings.push(
      `Fixture ${fixture.tag ?? fixture.id}: missing manufacturer/model — will search by schedule description`
    );
  } else if (status !== "ready_for_search" && status !== "missing_required_data") {
    warnings.push(`Fixture ${fixture.tag ?? fixture.id}: ${status}`);
  }

  return {
    ...fixture,
    missingRequiredFields,
    conflicts,
    status,
  };
}

function isCommercialBidComponent(fixture: FixtureCandidate): boolean {
  return Boolean(
    fixture.technicalAttributes.bidUnitPrice?.trim() ||
      fixture.technicalAttributes.bidExtendedPrice?.trim()
  );
}

function deriveStatus(
  missing: FixtureCandidate["missingRequiredFields"],
  conflicts: string[],
  confidence: number,
  fixture: Pick<FixtureCandidate, "description" | "manufacturerRaw" | "modelNumberRaw" | "tag">
): FixtureCandidateStatus {
  if (missing.includes("tag")) return "missing_required_data";

  const hasMfr = Boolean(fixture.manufacturerRaw?.trim());
  const hasModel = Boolean(fixture.modelNumberRaw?.trim());
  const hasDescription = Boolean(fixture.description?.trim() && fixture.description.trim().length >= 12);

  if (!hasMfr && !hasModel && !hasDescription) return "missing_required_data";

  if (conflicts.some((c) => c.includes("conflicting manufacturer/model"))) {
    return "conflicting_data";
  }
  if (conflicts.some((c) => c.startsWith("Duplicate tag"))) return "likely_duplicate";
  if (conflicts.length > 0) return "needs_user_review";
  if (!hasMfr || !hasModel) {
    if (hasDescription) return "needs_user_review";
    if (fixture.tag?.trim() && (hasMfr || hasModel)) return "needs_user_review";
    return "missing_required_data";
  }
  if (confidence < 0.55) return "low_confidence_extraction";
  return "ready_for_search";
}

function modelLooksCompatible(manufacturer: string, model: string): boolean {
  const m = manufacturer.toLowerCase();
  const modelUpper = model.toUpperCase();
  if (/peerless|gotham|lithonia|acuity/i.test(m) && /^OPM4|^EVO|^CPX|^WL/i.test(modelUpper)) {
    return true;
  }
  if (model.trim().length >= 3) return true;
  return false;
}
