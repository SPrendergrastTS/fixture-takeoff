import {
  getFixtureAgentMemoryPayloadJson,
  upsertFixtureAgentMemoryPayloadJson,
} from "@/lib/repos/fixtureAgentMemory.repo";
import { deriveFallbackDescriptionNominations } from "@/lib/services/agentLearning/fixtureScheduleDescriptionClassifier.service";
import {
  tagsWithDeterministicDescriptionInference,
} from "@/lib/services/agentLearning/fixtureScheduleDescriptionHypothesis";
import { deriveFixtureScheduleCommitNominations } from "@/lib/services/agentLearning/fixtureScheduleHypotheses";
import {
  fixtureMemoryFromGeneric,
  fixtureMemoryToGeneric,
} from "@/lib/services/agentLearning/memoryAdapter";
import { mergeStandingRules, sanitizeLearningKey } from "@/lib/services/agentLearning/core";
import { formatStandingRulesPromptBlock } from "@/lib/services/agentLearning/prompt";
import {
  deriveManufacturerEnrichmentNominations,
  deriveManufacturerReprocessNominations,
  isManufacturerMemoryNomination,
  partitionFixtureMemoryNominations,
} from "@/lib/services/fixtureManufacturerMemory.service";
import {
  diffFixtureScheduleLines,
  type FixtureCorrectionNomination,
} from "@/lib/services/fixtureScheduleCommitDiff.service";
import type { CommitDiffMetrics } from "@/lib/services/fixtureScheduleExtractionQuality.service";
import {
  FIXTURE_AGENT_MEMORY_ROW_ID,
  fixtureAgentMemoryOrgRowId,
  parseFixtureAgentMemoryPayload,
  type FixtureAgentMemoryPayloadV1,
} from "@/schemas/fixtureAgentMemory";
import type { FixtureManufacturerReprocessHints } from "@/schemas/fixtureManufacturerReprocess";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";
import type { ManufacturerNavigationStrategy } from "@/schemas/manufacturerSiteProfile";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

/** @deprecated Use sanitizeLearningKey — kept for existing imports. */
export const sanitizeFixtureRuleKey = sanitizeLearningKey;

/**
 * Pure merge for tests and for the apply path. Mutates nothing — returns next payload.
 */
export function mergeFixtureCorrectionNominations(
  payload: FixtureAgentMemoryPayloadV1,
  nominations: ReadonlyArray<FixtureCorrectionNomination>,
  drawingUploadId: string
): FixtureAgentMemoryPayloadV1 {
  const generic = fixtureMemoryToGeneric(payload);
  const next = mergeStandingRules(generic, nominations, drawingUploadId);
  return fixtureMemoryFromGeneric(next);
}

export async function resolveOrganizationIdForDrawingUpload(upload: {
  organizationId?: string | null;
}): Promise<string | null> {
  return upload.organizationId?.trim() ?? null;
}

async function applyNominationsToMemoryScope(
  memoryRowId: string,
  nominations: ReadonlyArray<FixtureCorrectionNomination>,
  drawingUploadId: string
): Promise<void> {
  if (nominations.length === 0) return;
  const raw = await getFixtureAgentMemoryPayloadJson(memoryRowId);
  const payload = parseFixtureAgentMemoryPayload(raw);
  const next = mergeFixtureCorrectionNominations(payload, nominations, drawingUploadId);
  await upsertFixtureAgentMemoryPayloadJson(JSON.stringify(next), memoryRowId);
}

function mergeNominations(
  base: ReadonlyArray<FixtureCorrectionNomination>,
  extra: ReadonlyArray<FixtureCorrectionNomination>
): FixtureCorrectionNomination[] {
  const keys = new Set<string>();
  const out: FixtureCorrectionNomination[] = [];
  for (const n of [...base, ...extra]) {
    if (keys.has(n.key)) continue;
    keys.add(n.key);
    out.push(n);
  }
  return out;
}

async function loadRulesForScope(memoryRowId: string) {
  const raw = await getFixtureAgentMemoryPayloadJson(memoryRowId);
  return parseFixtureAgentMemoryPayload(raw).standingRules;
}

export async function getFixtureStandingRulesPromptBlock(
  organizationId?: string | null
): Promise<string> {
  const globalRules = await loadRulesForScope(FIXTURE_AGENT_MEMORY_ROW_ID);
  const orgId = organizationId?.trim();
  const orgRules = orgId ? await loadRulesForScope(fixtureAgentMemoryOrgRowId(orgId)) : [];

  const blocks = [
    formatStandingRulesPromptBlock(
      "Fixture schedule memory — **global standing rules** (apply on every lighting schedule takeoff):",
      globalRules
    ),
    formatStandingRulesPromptBlock(
      "Fixture schedule memory — **organization standing rules** (apply for this tenant's drawings; prefer over global when both apply):",
      orgRules
    ),
  ].filter(Boolean);

  return blocks.join("\n\n");
}

/**
 * Per-document plan hints from prior committed runs.
 *
 * Returns a list of `{ key, priority }` suggestions the Synthesize phase can
 * use to keep columns stable across uploads from the same organization.
 *
 * Hints come from layout standing rules promoted after commit (bpr_card /
 * vertical_table). Column-level plan hints are not emitted yet.
 */
export async function getDocumentPlanHints(
  organizationId: string | null | undefined,
  layoutFamily: string
): Promise<Array<{ key: string; priority?: "schedule_only" | "prefer_schedule" | "prefer_oem" | "fill_only_if_missing" }>> {
  const orgId = organizationId?.trim();
  const globalRules = await loadRulesForScope(FIXTURE_AGENT_MEMORY_ROW_ID);
  const orgRules = orgId ? await loadRulesForScope(fixtureAgentMemoryOrgRowId(orgId)) : [];
  const hints: Array<{ key: string; priority?: "schedule_only" | "prefer_schedule" | "prefer_oem" | "fill_only_if_missing" }> = [];

  for (const rule of [...globalRules, ...orgRules]) {
    if (
      layoutFamily === "bpr_card" &&
      rule.key === "bpr_card_schedule_layout"
    ) {
      hints.push({ key: "scheduleDescription", priority: "schedule_only" });
    }
    if (
      layoutFamily === "vertical_table" &&
      rule.key === "vertical_table_schedule_layout"
    ) {
      hints.push({ key: "mounting", priority: "prefer_schedule" });
    }
  }
  return hints;
}

export async function getFixtureManufacturerRulesPromptBlock(
  organizationId?: string | null
): Promise<string> {
  const filterMfr = (rules: FixtureAgentMemoryPayloadV1["standingRules"]) =>
    rules.filter((r) => isManufacturerMemoryNomination(r.key));

  const globalRules = filterMfr(await loadRulesForScope(FIXTURE_AGENT_MEMORY_ROW_ID));
  const orgId = organizationId?.trim();
  const orgRules = orgId
    ? filterMfr(await loadRulesForScope(fixtureAgentMemoryOrgRowId(orgId)))
    : [];

  const urlReuseGuard =
    "CRITICAL — URL patterns describe site structure only. For each fixture row, search the OEM site for that row's model/catalog #. Never reuse a product or spec URL that belonged to a different tag or model number.";

  const catalogExactGuard =
    "Resolve the correct OEM catalog / order code using the full schedule row + manufacturer spec sheet, product page, or configurator. Correct minor schedule typos (spacing, dashes, missing/extra characters). List unconfirmed configuration segments explicitly for human review — never invent values for XXX placeholders.";

  const blocks = [
    formatStandingRulesPromptBlock(
      "Manufacturer lookup memory — **global rules** (official site + model search):",
      globalRules
    ),
    formatStandingRulesPromptBlock(
      "Manufacturer lookup memory — **organization rules** (prefer for this tenant):",
      orgRules
    ),
    globalRules.length + orgRules.length > 0 ? urlReuseGuard : "",
    globalRules.length + orgRules.length > 0 ? catalogExactGuard : "",
  ].filter(Boolean);

  return blocks.join("\n\n");
}

export async function applyFixtureCommitCorrections(input: {
  previewLines: FixtureScheduleLineDraft[];
  committedLines: FixtureScheduleLineDraft[];
  drawingUploadId: string;
  organizationId?: string | null;
  /** UI sort mode at save; non-schedule suppresses order hypotheses. */
  sortMode?: string;
  diffMetrics?: CommitDiffMetrics;
}): Promise<void> {
  const diff = diffFixtureScheduleLines(input.previewLines, input.committedLines);
  const deterministic = deriveFixtureScheduleCommitNominations({
    previewLines: input.previewLines,
    committedLines: input.committedLines,
    context: input.sortMode ? { sortMode: input.sortMode } : undefined,
  });

  let fallback: FixtureCorrectionNomination[] = [];
  try {
    const coveredTags = tagsWithDeterministicDescriptionInference(
      diff,
      input.previewLines,
      input.committedLines
    );
    fallback = await deriveFallbackDescriptionNominations({
      previewLines: input.previewLines,
      committedLines: input.committedLines,
      coveredTags,
    });
  } catch {
    /* classifier optional — must not block learning apply */
  }

  const allNominations = mergeNominations(deterministic, fallback);

  if (input.diffMetrics && input.diffMetrics.tagsRemoved >= 1) {
    const tagNom = deterministic.find((n) => n.key === "tag_removed");
    if (!tagNom && input.diffMetrics.tagsRemoved >= 2) {
      allNominations.push({
        key: "tag_removed",
        title: "No phantom fixture rows",
        instruction:
          "Only include rows present on the lighting fixture schedule — do not invent tags from catalog numbers or model strings.",
      });
    }
  }

  const { takeoff, manufacturer } = partitionFixtureMemoryNominations(allNominations);

  await applyNominationsToMemoryScope(
    FIXTURE_AGENT_MEMORY_ROW_ID,
    [...takeoff, ...manufacturer],
    input.drawingUploadId
  );

  const orgId = input.organizationId?.trim();
  if (orgId) {
    await applyNominationsToMemoryScope(
      fixtureAgentMemoryOrgRowId(orgId),
      [...takeoff, ...manufacturer],
      input.drawingUploadId
    );
  }
}

export async function applyManufacturerReprocessCorrections(input: {
  hints: FixtureManufacturerReprocessHints;
  line: FixtureScheduleLineDraft;
  drawingUploadId: string;
  organizationId?: string | null;
  enrichmentBefore?: FixtureScheduleLineDraft["manufacturerEnrichment"];
}): Promise<void> {
  const nominations = [
    ...deriveManufacturerReprocessNominations(input.hints, input.line),
    ...deriveManufacturerEnrichmentNominations(
      [{ ...input.line, manufacturerEnrichment: input.enrichmentBefore }],
      [input.line]
    ),
  ];
  if (nominations.length === 0) return;

  await applyNominationsToMemoryScope(
    FIXTURE_AGENT_MEMORY_ROW_ID,
    nominations,
    input.drawingUploadId
  );

  const orgId = input.organizationId?.trim();
  if (orgId) {
    await applyNominationsToMemoryScope(
      fixtureAgentMemoryOrgRowId(orgId),
      nominations,
      input.drawingUploadId
    );
  }
}

/** Promote a successful OEM lookup strategy into org memory for future routing. */
export async function observeSuccessfulManufacturerLookup(input: {
  enrichment: FixtureManufacturerEnrichment;
  domain: string;
  strategy: ManufacturerNavigationStrategy;
  drawingUploadId: string;
  organizationId?: string | null;
}): Promise<void> {
  const status = input.enrichment.status;
  if (status !== "verified" && status !== "incomplete") return;

  const hasGuideProof = Boolean(input.enrichment.proofGuideImageStoredFileIds?.length);
  const hasSpec = Boolean(input.enrichment.specSheetUrl?.trim());
  if (!hasSpec && !hasGuideProof) return;

  const domain = input.domain.replace(/^www\./, "").toLowerCase();
  const slug = sanitizeLearningKey(domain.replace(/\./g, "_"), "domain");
  const nomination: FixtureCorrectionNomination = {
    key: `mfr_site_profile_${slug}`,
    title: `OEM navigation for ${domain}`,
    instruction: `Use ${input.strategy} navigation on ${domain} — prior successful spec + ordering guide capture for this brand.`,
  };

  await applyNominationsToMemoryScope(
    FIXTURE_AGENT_MEMORY_ROW_ID,
    [nomination],
    input.drawingUploadId
  );

  const orgId = input.organizationId?.trim();
  if (orgId) {
    await applyNominationsToMemoryScope(
      fixtureAgentMemoryOrgRowId(orgId),
      [nomination],
      input.drawingUploadId
    );
  }
}
