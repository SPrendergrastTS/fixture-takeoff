import { z } from "zod";

import {
  documentExtractionPlanSchema,
  fixtureScheduleAgentTraceSchema,
  qualityScorecardSchema,
  scheduleSurveyReportSchema,
  type DocumentExtractionPlan,
  type FixtureScheduleAgentTrace,
  type QualityScorecard,
  type ScheduleSurveyReport,
} from "@/schemas/fixtureScheduleAgent";
import {
  fixtureManufacturerEnrichmentSchema,
  type FixtureManufacturerEnrichment,
} from "@/schemas/fixtureManufacturerEnrichment";
import {
  consolidateExtraFieldsRecord,
  inferTagFromRawRow,
  mapRawRowToFixtureLine,
} from "@/schemas/fixtureScheduleColumns";

/** Max PDF upload size for architectural drawings (100MB). */
export const MAX_DRAWING_PDF_BYTES = 100 * 1024 * 1024;

const trimmedString = z.string().trim();

export const fixtureScheduleExtractionRunStatusSchema = z.enum([
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
]);

const EXTRACTION_STATUS_LABELS: Record<string, string> = {
  queued: "Queued",
  running: "Running",
  succeeded: "Complete",
  failed: "Failed",
  cancelled: "Cancelled",
};

function pageProgress(index: string | undefined, total: string | undefined): string {
  if (index && total) return ` (${index} of ${total})`;
  return "";
}

/** Manufacturer web enrichment phase for a single TYPE tag. */
export type MfrEnrichPhase =
  | "pending"
  | "find_site"
  | "web_search"
  | "download_proof"
  | "fill_fields"
  | "done"
  | "error";

export function mfrEnrichPhasePercent(phase: MfrEnrichPhase): number {
  switch (phase) {
    case "pending":
      return 0;
    case "find_site":
      return 12;
    case "web_search":
      return 38;
    case "download_proof":
      return 68;
    case "fill_fields":
      return 88;
    case "done":
      return 100;
    case "error":
      return 100;
    default:
      return 0;
  }
}

export function mfrEnrichPhaseLabel(phase: MfrEnrichPhase): string {
  switch (phase) {
    case "pending":
      return "Waiting";
    case "find_site":
      return "Find site";
    case "web_search":
      return "Web search";
    case "download_proof":
      return "Proof";
    case "fill_fields":
      return "Fill gaps";
    case "done":
      return "Done";
    case "error":
      return "Failed";
    default:
      return "Waiting";
  }
}

/** `mfr:init:L1A,L2A:45` */
export function parseMfrEnrichInitStep(
  step: string | null | undefined
): { tags: string[]; total: number } | null {
  if (!step?.startsWith("mfr:init:")) return null;
  const rest = step.slice("mfr:init:".length);
  const lastColon = rest.lastIndexOf(":");
  if (lastColon <= 0) return null;
  const tagsPart = rest.slice(0, lastColon);
  const total = Number.parseInt(rest.slice(lastColon + 1), 10);
  if (!Number.isFinite(total) || total < 1) return null;
  const tags = tagsPart
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  return { tags, total };
}

/** `mfr:web_search:L2A:3:45` or `mfr:done:L2A:3:45` */
const MFR_FIXTURE_STEP_KINDS = new Set([
  "find_site",
  "web_search",
  "download_proof",
  "fill_fields",
  "done",
  "error",
]);

export function parseMfrEnrichStep(step: string | null | undefined): {
  kind: string;
  tag: string;
  index: number;
  total: number;
} | null {
  if (!step?.startsWith("mfr:")) return null;
  const parts = step.split(":");
  if (parts.length < 5) return null;
  const kind = parts[1] ?? "";
  if (!MFR_FIXTURE_STEP_KINDS.has(kind)) return null;
  const tag = parts[2] ?? "";
  const index = Number.parseInt(parts[3] ?? "", 10);
  const total = Number.parseInt(parts[4] ?? "", 10);
  if (!tag || !Number.isFinite(index) || !Number.isFinite(total)) return null;
  return { kind, tag, index, total };
}

export function isMfrEnrichPipelineStep(step: string | null | undefined): boolean {
  if (!step?.startsWith("mfr:")) return false;
  return (
    step.startsWith("mfr:init:") ||
    step.startsWith("mfr:brands:") ||
    step.startsWith("mfr:brand_site:") ||
    Boolean(parseMfrEnrichStep(step))
  );
}

export const mfrEnrichBrandProgressPhaseSchema = z.enum([
  "pending",
  "resolving",
  "done",
  "failed",
]);

export const mfrEnrichFixturePhaseSchema = z.enum([
  "pending",
  "find_site",
  "web_search",
  "download_proof",
  "fill_fields",
  "done",
  "error",
]);

export const mfrEnrichBrandProgressSchema = z.object({
  slug: trimmedString.max(48),
  name: trimmedString.max(200),
  phase: mfrEnrichBrandProgressPhaseSchema,
  domain: trimmedString.max(120).optional(),
});

export const fixtureScheduleMfrEnrichProgressSchema = z.object({
  tags: z.array(trimmedString.max(80)).max(60),
  total: z.number().int().min(1).max(60),
  fixturePhases: z.record(z.string(), mfrEnrichFixturePhaseSchema).default({}),
  brands: z.array(mfrEnrichBrandProgressSchema).optional(),
  /** TYPE tags grouped under `manufacturerProgressSlug` for nested loading UI. */
  tagsByBrandSlug: z.record(z.string(), z.array(trimmedString.max(80))).optional(),
  activeTag: trimmedString.max(80).optional(),
  activeKind: trimmedString.max(32).optional(),
});

export type FixtureScheduleMfrEnrichProgress = z.infer<
  typeof fixtureScheduleMfrEnrichProgressSchema
>;

export const leanSpecSearchFixturePhaseSchema = z.enum([
  "pending",
  "searching",
  "validating",
  "done",
  "error",
]);

export type LeanSpecSearchFixturePhase = z.infer<typeof leanSpecSearchFixturePhaseSchema>;

/** Live spec-searcher progress for the lean pipeline loading UI. */
export const fixtureScheduleLeanSpecSearchProgressSchema = z.object({
  tags: z.array(trimmedString.max(80)).max(200),
  total: z.number().int().min(0).max(200),
  fixturePhases: z.record(z.string(), leanSpecSearchFixturePhaseSchema).default({}),
  fixtureDetails: z.record(z.string(), trimmedString.max(200)).optional(),
  activeTag: trimmedString.max(80).optional(),
});

export type FixtureScheduleLeanSpecSearchProgress = z.infer<
  typeof fixtureScheduleLeanSpecSearchProgressSchema
>;

/** Shown on partial previewJson while spec-searcher is still running. */
export const LEAN_SPEC_SEARCH_DRAFT_PREVIEW_WARNING =
  "Draft schedule — spec searcher is still resolving OEM documents.";

/** @deprecated alias */
export type FixtureScheduleMfrEnrichManifest = FixtureScheduleMfrEnrichProgress;

export function countMfrEnrichCompleted(progress: FixtureScheduleMfrEnrichProgress): number {
  return progress.tags.filter((tag) => {
    const p = progress.fixturePhases[tag] ?? "pending";
    return p === "done" || p === "error";
  }).length;
}

export function countMfrEnrichActive(progress: FixtureScheduleMfrEnrichProgress): number {
  return progress.tags.filter((tag) => {
    const p = progress.fixturePhases[tag] ?? "pending";
    return (
      p === "find_site" ||
      p === "web_search" ||
      p === "download_proof" ||
      p === "fill_fields"
    );
  }).length;
}

/** Human-readable micro-step label for the multi-phase agent run. */
export function formatExtractionStepLabel(step: string | null | undefined): string | null {
  if (!step?.trim()) return null;
  const s = step.trim();

  if (s.startsWith("intake:")) {
    if (s === "intake:classify") return "Classifying uploaded document";
    if (s === "intake:extract") return "Extracting schedule tables from PDF";
    if (s === "intake:detect") return "Detecting fixture candidates from tables";
    if (s === "intake:validate") return "Validating intake handoff package";
    return "Document intake agent";
  }

  if (s.startsWith("spec-search:")) {
    if (s === "spec-search:plan") return "Planning OEM search queries";
    const tagStep = /^spec-search:resolve:([^:]+)$/.exec(s);
    if (tagStep) return `Searching OEM specs for ${tagStep[1]}`;
    if (s === "spec-search:resolve") return "Resolving OEM spec sheets per fixture";
    return "Spec searcher agent";
  }

  if (s.startsWith("spec-find:")) {
    if (s === "spec-find:plan") return "Planning OEM search queries";
    const tagStep = /^spec-find:resolve:([^:]+)$/.exec(s);
    if (tagStep) return `Finding spec sheets for ${tagStep[1]}`;
    if (s === "spec-find:resolve") return "Finding OEM spec sheets per fixture";
    return "Spec find agent";
  }

  if (s.startsWith("model-configure:")) {
    if (s === "model-configure:parse") return "Parsing ordering guides from spec sheets";
    const tagStep = /^model-configure:resolve:([^:]+)$/.exec(s);
    if (tagStep) return `Determining order code for ${tagStep[1]}`;
    if (s === "model-configure:validate") return "Validating model against ordering guide";
    if (s === "model-configure:resolve") return "Determining order codes per fixture";
    return "Model configure agent";
  }

  if (s.startsWith("discover:")) {
    if (s === "discover:toc_scan") return "Scanning sheet index / table of contents";
    if (s === "discover:classify_pages") return "Classifying pages (schedule, RCP, spec, cut sheet)";
    if (s === "discover:confirm_artifacts") return "Confirming discovered schedule artifacts";
    return "Locating the fixture schedule and related sheets";
  }

  if (s.startsWith("survey:")) {
    if (s === "survey:detect_layout") return "Recognizing schedule layout family";
    if (s === "survey:locate_zones") return "Computing per-fixture text zones";
    if (s === "survey:index_cross_docs") return "Indexing RCPs, spec sections, and cut sheets";
    if (s === "survey:flag_quality") return "Flagging scanned regions and data-quality issues";
    return "Surveying the fixture schedule structure";
  }

  if (s.startsWith("read:")) {
    if (s === "read:render_pages") return "Rendering schedule pages for vision read";
    if (s === "read:crop_zones") return "Cropping each fixture zone for the vision model";
    if (s === "read:cross_check") return "Cross-checking required fields vs deterministic table parse";
    const zone = /^read:interpret_zone:([^:]+):(\d+):(\d+)$/.exec(s);
    if (zone) {
      return `Reading fixture zone for ${zone[1]}${pageProgress(zone[2], zone[3])}`;
    }
    return "Interpreting each fixture zone";
  }

  if (s.startsWith("synthesize:")) {
    if (s === "synthesize:cluster_labels") return "Clustering observation labels into columns";
    if (s === "synthesize:declare_schema") return "Declaring document extraction schema";
    if (s === "synthesize:normalize_rows") return "Normalizing every row into the declared schema";
    return "Synthesizing document schema from evidence";
  }

  if (s.startsWith("mfr:")) {
    const init = parseMfrEnrichInitStep(s);
    if (init) {
      return `Looking up ${init.total} fixture(s) on manufacturer websites`;
    }
    if (s.startsWith("mfr:brands:")) {
      const n = s.slice("mfr:brands:".length);
      return n
        ? `Resolving official websites for ${n} manufacturer brand(s)`
        : "Resolving manufacturer websites";
    }
    const brandSite = /^mfr:brand_site:([^:]+):(\d+):(\d+)$/.exec(s);
    if (brandSite) {
      const slug = brandSite[1]!.replace(/_/g, " ");
      return `Finding official site for ${slug}${pageProgress(brandSite[2], brandSite[3])}`;
    }
    const brandEnrich = /^mfr:brand_enrich:([^:]+):(\d+):(\d+)$/.exec(s);
    if (brandEnrich) {
      const slug = brandEnrich[1]!.replace(/_/g, " ");
      return `Looking up fixtures on ${slug} manufacturer site`;
    }
    const parts = s.split(":");
    const kind = parts[1];
    const tag = parts[2];
    const index = parts[3];
    const total = parts[4];
    const prog = pageProgress(index, total);
    const who = tag ? ` for ${tag}` : "";
    if (kind === "find_site") return `Finding official manufacturer website${who}${prog}`;
    if (kind === "web_search") return `Web search on manufacturer site${who}${prog}`;
    if (kind === "download_proof") return `Downloading spec sheet and product imagery${who}${prog}`;
    if (kind === "fill_fields") return `Filling declared columns from OEM data${who}${prog}`;
    if (kind === "done") return `Finished manufacturer lookup${who}${prog}`;
    if (kind === "error") return `Manufacturer lookup failed${who}${prog}`;
  }

  if (s.startsWith("reconcile:")) {
    if (s === "reconcile:cross_validate") return "Resolving schedule vs OEM conflicts";
    if (s === "reconcile:consolidate") return "Consolidating residual synonymous columns";
    if (s === "reconcile:executive_description") return "Writing executive fixture descriptions";
    if (s === "reconcile:attach_images") return "Attaching fixture symbol images from PDF";
    return "Reconciling and finalizing rows";
  }

  if (s.startsWith("evaluate:")) {
    if (s === "evaluate:score") return "Scoring extraction quality";
    if (s === "evaluate:revise_plan") return "Revising document schema and re-synthesizing";
    if (s === "evaluate:finalize") return "Finalizing preview for review";
    return "Evaluating extraction quality";
  }

  if (s === "done:ready") return "Preview ready for your review";

  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Card headline + detail line for the active extraction step. */
export type ExtractionThinkingStepState = "pending" | "active" | "done" | "error";

export type ExtractionThinkingStep = {
  id: string;
  label: string;
  detail?: string;
  state: ExtractionThinkingStepState;
  children?: ExtractionThinkingStep[];
  /** De-emphasize completed steps that are no longer relevant. */
  dimmed?: boolean;
  /** Hide nested rows (e.g. finished fixtures under a completed brand). */
  collapsed?: boolean;
};

type PhaseSubstep = {
  /** Sub-step key suffix (after `<phase>:`). May be a prefix when multiple steps share. */
  keyPrefix: string;
  label: string;
};

const READ_SUBSTEP_ORDER: PhaseSubstep[] = [
  { keyPrefix: "render_pages", label: "Render schedule pages" },
  { keyPrefix: "crop_zones", label: "Crop per-fixture zones" },
  { keyPrefix: "interpret_zone", label: "Interpret each fixture zone" },
  { keyPrefix: "cross_check", label: "Cross-check required fields" },
];

const SYNTHESIZE_SUBSTEP_ORDER: PhaseSubstep[] = [
  { keyPrefix: "cluster_labels", label: "Cluster observation labels" },
  { keyPrefix: "declare_schema", label: "Declare document schema" },
  { keyPrefix: "normalize_rows", label: "Normalize every row" },
];

const RECONCILE_SUBSTEP_ORDER: PhaseSubstep[] = [
  { keyPrefix: "cross_validate", label: "Resolve schedule vs OEM conflicts" },
  { keyPrefix: "consolidate", label: "Consolidate residual columns" },
  { keyPrefix: "executive_description", label: "Write executive descriptions" },
  { keyPrefix: "attach_images", label: "Attach fixture symbol images" },
];

const EVALUATE_SUBSTEP_ORDER: PhaseSubstep[] = [
  { keyPrefix: "score", label: "Score extraction quality" },
  { keyPrefix: "revise_plan", label: "Revise schema (if needed)" },
  { keyPrefix: "finalize", label: "Finalize preview" },
];

const DISCOVER_SUBSTEP_ORDER: PhaseSubstep[] = [
  { keyPrefix: "toc_scan", label: "Scan sheet index" },
  { keyPrefix: "classify_pages", label: "Classify pages" },
  { keyPrefix: "confirm_artifacts", label: "Confirm discovered artifacts" },
];

const SURVEY_SUBSTEP_ORDER: PhaseSubstep[] = [
  { keyPrefix: "detect_layout", label: "Recognize layout family" },
  { keyPrefix: "locate_zones", label: "Locate per-fixture zones" },
  { keyPrefix: "index_cross_docs", label: "Index cross-doc artifacts" },
  { keyPrefix: "flag_quality", label: "Flag data-quality issues" },
];

const PIPELINE_THINKING_PHASES: Array<{
  id: string;
  label: string;
  traceDone: string;
  prefix: string;
  substeps: PhaseSubstep[];
}> = [
  {
    id: "discover",
    label: "Discover schedule and related sheets",
    traceDone: "discover",
    prefix: "discover:",
    substeps: DISCOVER_SUBSTEP_ORDER,
  },
  {
    id: "survey",
    label: "Survey schedule structure",
    traceDone: "survey",
    prefix: "survey:",
    substeps: SURVEY_SUBSTEP_ORDER,
  },
  {
    id: "read",
    label: "Read each fixture zone",
    traceDone: "read",
    prefix: "read:",
    substeps: READ_SUBSTEP_ORDER,
  },
  {
    id: "synthesize",
    label: "Synthesize document schema",
    traceDone: "synthesize",
    prefix: "synthesize:",
    substeps: SYNTHESIZE_SUBSTEP_ORDER,
  },
  {
    id: "enrich",
    label: "Verify with manufacturer spec sheets",
    traceDone: "enrich",
    prefix: "mfr:",
    substeps: [],
  },
  {
    id: "reconcile",
    label: "Reconcile and clean rows",
    traceDone: "reconcile",
    prefix: "reconcile:",
    substeps: RECONCILE_SUBSTEP_ORDER,
  },
  {
    id: "evaluate",
    label: "Evaluate extraction quality",
    traceDone: "evaluate",
    prefix: "evaluate:",
    substeps: EVALUATE_SUBSTEP_ORDER,
  },
];

/** Index of the currently-active phase in PIPELINE_THINKING_PHASES (-1 if none). */
function activePipelinePhaseIndex(step: string, status: string): number {
  if (status === "queued") return -1;
  const s = step.trim();
  if (!s) return 0;
  if (s === "done:ready") return PIPELINE_THINKING_PHASES.length;
  for (let i = 0; i < PIPELINE_THINKING_PHASES.length; i++) {
    if (s.startsWith(PIPELINE_THINKING_PHASES[i]!.prefix)) return i;
  }
  return -1;
}

function buildPhaseSubsteps(
  step: string,
  prefix: string,
  substeps: PhaseSubstep[],
  phaseDone: boolean
): ExtractionThinkingStep[] {
  const remainder = step.startsWith(prefix) ? step.slice(prefix.length) : "";
  const activeIdx = substeps.findIndex((sub) => remainder.startsWith(sub.keyPrefix));

  return substeps.map((sub, index) => {
    let state: ExtractionThinkingStepState = "pending";
    if (phaseDone) {
      state = "done";
    } else if (activeIdx >= 0) {
      if (index < activeIdx) state = "done";
      else if (index === activeIdx) state = "active";
    }

    return {
      id: `${prefix}${sub.keyPrefix}`,
      label: sub.label,
      detail:
        state === "active" && !prefix.startsWith("evaluate:")
          ? formatExtractionStepLabel(step) ?? undefined
          : undefined,
      state,
    };
  });
}

/** Ordered pipeline thinking steps for the extraction loading card. */
export function buildExtractionThinkingSteps(
  step: string | null | undefined,
  status: string | null | undefined,
  completedTraceSteps?: Iterable<string>
): ExtractionThinkingStep[] {
  const st = status?.trim() ?? "";
  const s = step?.trim() ?? "";
  const completed = new Set(completedTraceSteps ?? []);
  const activeIdx = activePipelinePhaseIndex(s, st);

  if (st === "queued") {
    return PIPELINE_THINKING_PHASES.map((phase) => ({
      id: phase.id,
      label: phase.label,
      state: "pending" as const,
    }));
  }

  return PIPELINE_THINKING_PHASES.map((phase, index) => {
    let state: ExtractionThinkingStepState = "pending";
    const phaseDone =
      completed.has(phase.traceDone) &&
      !(st === "running" && s.startsWith(phase.prefix));
    if (phaseDone) state = "done";
    else if (activeIdx === index) state = "active";
    else if (activeIdx > index) state = "done";

    const dimmed =
      state === "done" && activeIdx >= 0 && index < activeIdx - 1;

    const detail =
      state === "active" &&
      phase.id !== "read" &&
      phase.id !== "enrich" &&
      phase.id !== "evaluate"
        ? formatExtractionStepLabel(s) ?? undefined
        : undefined;

    const children =
      !dimmed && phase.substeps.length > 0 && (state === "active" || phaseDone)
        ? buildPhaseSubsteps(s, phase.prefix, phase.substeps, phaseDone)
        : undefined;

    return {
      id: phase.id,
      label: phase.label,
      detail,
      state,
      children,
      dimmed: dimmed || undefined,
      collapsed: dimmed || undefined,
    };
  });
}

function currentManufacturerBrandSlug(
  progress: FixtureScheduleMfrEnrichProgress
): string | undefined {
  if (progress.activeTag && progress.tagsByBrandSlug) {
    for (const [slug, tags] of Object.entries(progress.tagsByBrandSlug)) {
      if (tags.includes(progress.activeTag)) return slug;
    }
  }
  for (const brand of progress.brands ?? []) {
    const tags = progress.tagsByBrandSlug?.[brand.slug] ?? [];
    const hasOpen = tags.some((tag) => {
      const phase = progress.fixturePhases[tag];
      return phase && phase !== "done" && phase !== "error";
    });
    if (hasOpen) return brand.slug;
  }
  return progress.brands?.[0]?.slug;
}

function brandFixtureProgressLabel(
  brandName: string,
  brandSlug: string,
  progress: FixtureScheduleMfrEnrichProgress
): string {
  const tags = progress.tagsByBrandSlug?.[brandSlug] ?? [];
  if (tags.length === 0) {
    return brandName;
  }
  const done = tags.filter((t) => {
    const p = progress.fixturePhases[t];
    return p === "done" || p === "error";
  }).length;
  return `${brandName} (${done}/${tags.length} fixtures)`;
}

function brandEnrichThinkingStateFromFixtures(
  brand: { slug: string; phase: "pending" | "resolving" | "done" | "failed" },
  progress: FixtureScheduleMfrEnrichProgress
): ExtractionThinkingStepState {
  if (brand.phase === "failed") return "error";
  if (brand.phase === "resolving") return "active";
  const tags = progress.tagsByBrandSlug?.[brand.slug] ?? [];
  if (tags.length === 0) return brandEnrichThinkingState(brand.phase);

  const phases = tags.map((t) => (progress.fixturePhases[t] ?? "pending") as MfrEnrichPhase);
  if (phases.every((p) => p === "done" || p === "error")) return "done";
  if (phases.some((p) => p !== "pending" && p !== "done" && p !== "error")) {
    return "active";
  }
  if (phases.some((p) => p === "done" || p === "error")) return "active";
  return brand.phase === "done" ? "done" : "pending";
}

/** Keep every TYPE tag visible under its manufacturer; dim completed groups only. */
function focusManufacturerThinkingChildren(
  children: ExtractionThinkingStep[],
  progress: FixtureScheduleMfrEnrichProgress
): ExtractionThinkingStep[] {
  const currentSlug = currentManufacturerBrandSlug(progress);
  const brandOrder = (progress.brands ?? []).map((b) => b.slug);
  const currentBrandIdx = currentSlug ? brandOrder.indexOf(currentSlug) : -1;

  return children.map((child) => {
    if (!child.id.startsWith("mfr_brand_")) {
      return child.state === "done" ? { ...child, dimmed: true } : child;
    }

    const slug = child.id.slice("mfr_brand_".length);
    const brandIdx = brandOrder.indexOf(slug);
    const isPast =
      currentBrandIdx >= 0 && brandIdx >= 0 && brandIdx < currentBrandIdx;
    const isFuture =
      currentBrandIdx >= 0 && brandIdx >= 0 && brandIdx > currentBrandIdx;

    const fixtureChildren = child.children?.map((fixture) => ({
      ...fixture,
      dimmed:
        fixture.state === "done" || fixture.state === "error" || isPast
          ? true
          : isFuture && fixture.state === "pending"
            ? true
            : undefined,
    }));

    return {
      ...child,
      dimmed: isPast ? true : undefined,
      children: fixtureChildren,
    };
  });
}

function brandEnrichPhaseLabel(
  phase: "pending" | "resolving" | "done" | "failed"
): string {
  switch (phase) {
    case "pending":
      return "Waiting";
    case "resolving":
      return "Finding site";
    case "done":
      return "Site found";
    case "failed":
      return "No site";
  }
}

function brandEnrichThinkingState(
  phase: "pending" | "resolving" | "done" | "failed"
): ExtractionThinkingStepState {
  if (phase === "done") return "done";
  if (phase === "failed") return "error";
  if (phase === "resolving") return "active";
  return "pending";
}

function fixtureEnrichThinkingState(
  phase: MfrEnrichPhase,
  tag: string,
  activeTag?: string
): ExtractionThinkingStepState {
  if (phase === "done") return "done";
  if (phase === "error") return "error";
  if (activeTag === tag) return "active";
  if (
    phase === "web_search" ||
    phase === "download_proof" ||
    phase === "fill_fields" ||
    phase === "find_site"
  ) {
    return "active";
  }
  return "pending";
}

function fixtureThinkingChild(
  tag: string,
  progress: FixtureScheduleMfrEnrichProgress,
  pipelineStep: string
): ExtractionThinkingStep {
  const phase = (progress.fixturePhases[tag] ?? "pending") as MfrEnrichPhase;
  const parsed = parseMfrEnrichStep(pipelineStep);
  const isActiveTag = progress.activeTag === tag;
  const detail =
    isActiveTag && parsed?.tag === tag
      ? formatExtractionStepLabel(pipelineStep) ?? undefined
      : undefined;

  return {
    id: `mfr_fixture_${tag}`,
    label: `${tag} — ${mfrEnrichPhaseLabel(phase)}`,
    detail,
    state: fixtureEnrichThinkingState(phase, tag, progress.activeTag),
  };
}

function buildManufacturerEnrichmentThinkingStep(
  step: string,
  status: string,
  progress: FixtureScheduleMfrEnrichProgress,
  mfrDone: boolean
): ExtractionThinkingStep {
  const inMfr =
    status === "running" || status === "queued"
      ? isMfrEnrichPipelineStep(step) || activePipelinePhaseIndex(step, status) >= 7
      : false;

  const children: ExtractionThinkingStep[] = [];
  const tagsByBrand = progress.tagsByBrandSlug;
  const assignedTags = new Set<string>();

  if (tagsByBrand && (progress.brands?.length ?? 0) > 0) {
    for (const brand of progress.brands ?? []) {
      const brandTags = tagsByBrand[brand.slug] ?? [];
      for (const tag of brandTags) assignedTags.add(tag);

      const fixtureChildren = brandTags.map((tag) =>
        fixtureThinkingChild(tag, progress, step)
      );

      const siteLabel =
        brand.phase === "done"
          ? "Site found"
          : brand.phase === "resolving"
            ? "Finding site"
            : brand.phase === "failed"
              ? "No site"
              : "Waiting for site";

      children.push({
        id: `mfr_brand_${brand.slug}`,
        label: `${brandFixtureProgressLabel(brand.name, brand.slug, progress)} — ${siteLabel}`,
        state: brandEnrichThinkingStateFromFixtures(brand, progress),
        children: fixtureChildren.length > 0 ? fixtureChildren : undefined,
      });
    }

    for (const tag of progress.tags) {
      if (!assignedTags.has(tag)) {
        children.push(fixtureThinkingChild(tag, progress, step));
      }
    }
  } else {
    for (const brand of progress.brands ?? []) {
      children.push({
        id: `mfr_brand_${brand.slug}`,
        label: `${brand.name} — ${brandEnrichPhaseLabel(brand.phase)}`,
        state: brandEnrichThinkingState(brand.phase),
      });
    }

    for (const tag of progress.tags) {
      children.push(fixtureThinkingChild(tag, progress, step));
    }
  }

  let state: ExtractionThinkingStepState = "pending";
  if (mfrDone) state = "done";
  else if (inMfr) state = "active";

  const completed = countMfrEnrichCompleted(progress);
  const focusedChildren =
    children.length > 0 && inMfr && !mfrDone
      ? focusManufacturerThinkingChildren(children, progress)
      : children;

  return {
    id: "mfr_enrich",
    label: `Manufacturer web lookup (${completed}/${progress.total} fixtures)`,
    state,
    children: focusedChildren.length > 0 ? focusedChildren : undefined,
  };
}

/** True when every top-level pipeline phase in the loading card is marked done. */
export function isExtractionThinkingComplete(
  steps: ExtractionThinkingStep[],
  status?: string | null
): boolean {
  if (status?.trim() === "succeeded") return true;
  return steps.length > 0 && steps.every((step) => step.state === "done");
}

/** True when the run step belongs to the lean intake + spec-searcher pipeline. */
export function isLeanPipelineExtractionStep(step: string | null | undefined): boolean {
  const s = step?.trim() ?? "";
  return (
    s.startsWith("intake:") ||
    s.startsWith("spec-search:") ||
    s.startsWith("spec-find:") ||
    s.startsWith("model-configure:")
  );
}

function isLeanPipelineTrace(completedTraceSteps: Iterable<string> | undefined): boolean {
  for (const step of completedTraceSteps ?? []) {
    if (
      step === "intake" ||
      step === "spec-search" ||
      step === "spec-find" ||
      step === "model-configure"
    ) {
      return true;
    }
  }
  return false;
}

const LEAN_INTAKE_SUBSTEPS: PhaseSubstep[] = [
  { keyPrefix: "classify", label: "Classify uploaded document" },
  { keyPrefix: "extract", label: "Extract schedule tables" },
  { keyPrefix: "detect", label: "Detect fixture candidates" },
  { keyPrefix: "validate", label: "Validate handoff package" },
];

const LEAN_SPEC_SEARCH_SUBSTEPS: PhaseSubstep[] = [
  { keyPrefix: "plan", label: "Plan OEM search queries" },
  { keyPrefix: "resolve", label: "Resolve spec sheets per fixture" },
];

const LEAN_SPEC_FIND_SUBSTEPS: PhaseSubstep[] = [
  { keyPrefix: "plan", label: "Plan OEM search queries" },
  { keyPrefix: "resolve", label: "Find spec sheets per fixture" },
];

const LEAN_MODEL_CONFIGURE_SUBSTEPS: PhaseSubstep[] = [
  { keyPrefix: "parse", label: "Parse ordering guides" },
  { keyPrefix: "resolve", label: "Determine order codes per fixture" },
];

type LeanPipelinePhaseDef = {
  id: string;
  label: string;
  traceDone: string;
  prefix: string;
  substeps: PhaseSubstep[];
};

const LEAN_DRAWING_PIPELINE_PHASES: LeanPipelinePhaseDef[] = [
  {
    id: "intake",
    label: "Document intake agent",
    traceDone: "intake",
    prefix: "intake:",
    substeps: LEAN_INTAKE_SUBSTEPS,
  },
  {
    id: "spec-search",
    label: "Spec searcher agent",
    traceDone: "spec-search",
    prefix: "spec-search:",
    substeps: LEAN_SPEC_SEARCH_SUBSTEPS,
  },
];

const LEAN_WORKBENCH_PIPELINE_PHASES: LeanPipelinePhaseDef[] = [
  {
    id: "intake",
    label: "Document intake agent",
    traceDone: "intake",
    prefix: "intake:",
    substeps: LEAN_INTAKE_SUBSTEPS,
  },
  {
    id: "spec-find",
    label: "Spec find agent",
    traceDone: "spec-find",
    prefix: "spec-find:",
    substeps: LEAN_SPEC_FIND_SUBSTEPS,
  },
  {
    id: "model-configure",
    label: "Model configure agent",
    traceDone: "model-configure",
    prefix: "model-configure:",
    substeps: LEAN_MODEL_CONFIGURE_SUBSTEPS,
  },
];

function resolveLeanPipelinePhases(mode: "drawing" | "workbench"): LeanPipelinePhaseDef[] {
  return mode === "workbench" ? LEAN_WORKBENCH_PIPELINE_PHASES : LEAN_DRAWING_PIPELINE_PHASES;
}

function activeLeanPhaseIndex(
  step: string,
  status: string,
  completedTraceSteps?: Iterable<string>,
  phases: LeanPipelinePhaseDef[] = LEAN_DRAWING_PIPELINE_PHASES
): number {
  if (status === "queued") return -1;
  const s = step.trim();
  if (!s) return 0;
  if (s === "done:ready") {
    const completed = new Set(completedTraceSteps ?? []);
    for (let i = phases.length - 1; i >= 0; i--) {
      if (completed.has(phases[i]!.traceDone)) return i;
    }
    return -1;
  }
  for (let i = 0; i < phases.length; i++) {
    if (s.startsWith(phases[i]!.prefix)) return i;
  }
  return -1;
}

function leanSpecSearchPhaseLabel(phase: LeanSpecSearchFixturePhase): string {
  switch (phase) {
    case "pending":
      return "Waiting";
    case "searching":
      return "Searching OEM web";
    case "validating":
      return "Validating model vs spec";
    case "done":
      return "Resolved";
    case "error":
      return "Not found";
  }
}

function leanFixtureThinkingState(
  tag: string,
  progress: FixtureScheduleLeanSpecSearchProgress
): ExtractionThinkingStepState {
  const phase = progress.fixturePhases[tag] ?? "pending";
  if (phase === "done") return "done";
  if (phase === "error") return "error";
  if (progress.activeTag === tag) return "active";
  if (phase === "searching" || phase === "validating") return "active";
  return "pending";
}

function buildLeanSpecSearchThinkingChildren(
  progress: FixtureScheduleLeanSpecSearchProgress,
  pipelineStep: string
): ExtractionThinkingStep[] {
  const maxVisible = 12;
  const children = progress.tags.slice(0, maxVisible).map((tag) => {
    const phase = progress.fixturePhases[tag] ?? "pending";
    const isActive = progress.activeTag === tag;
    const detail =
      isActive && pipelineStep.includes(tag)
        ? progress.fixtureDetails?.[tag] ??
          formatExtractionStepLabel(pipelineStep) ??
          undefined
        : progress.fixtureDetails?.[tag];

    return {
      id: `lean_fixture_${tag}`,
      label: `${tag} — ${leanSpecSearchPhaseLabel(phase)}`,
      detail,
      state: leanFixtureThinkingState(tag, progress),
      dimmed: phase === "done" || phase === "error" ? true : undefined,
    };
  });

  if (progress.tags.length > maxVisible) {
    children.push({
      id: "lean_fixture_more",
      label: `+ ${progress.tags.length - maxVisible} more fixtures`,
      detail: undefined,
      state: "done",
      dimmed: true,
    });
  }

  return children;
}

function buildLeanPerFixtureThinkingStep(input: {
  phaseId: string;
  phaseLabel: string;
  traceDone: string;
  stepPrefix: string;
  step: string;
  status: string;
  progress: FixtureScheduleLeanSpecSearchProgress;
  phaseDone: boolean;
}): ExtractionThinkingStep {
  const { step, status, progress, phaseDone, stepPrefix, phaseId, phaseLabel, traceDone } =
    input;
  const inPhase =
    status === "running" || status === "queued"
      ? step.startsWith(stepPrefix) ||
        activeLeanPhaseIndex(step, status, [traceDone]) ===
          LEAN_WORKBENCH_PIPELINE_PHASES.findIndex((p) => p.id === phaseId)
      : false;

  const children =
    progress.tags.length > 0 && (inPhase || phaseDone)
      ? buildLeanSpecSearchThinkingChildren(progress, step)
      : undefined;

  const doneCount = progress.tags.filter((tag) => {
    const p = progress.fixturePhases[tag];
    return p === "done" || p === "error";
  }).length;

  let state: ExtractionThinkingStepState = "pending";
  if (phaseDone) state = "done";
  else if (inPhase) state = "active";

  return {
    id: phaseId,
    label: phaseLabel,
    detail:
      state === "active"
        ? formatExtractionStepLabel(step) ?? `${doneCount}/${progress.total} fixtures`
        : phaseDone
          ? `${doneCount}/${progress.total} fixtures processed`
          : undefined,
    state,
    children,
  };
}

function buildLeanSpecSearchThinkingStep(
  step: string,
  status: string,
  progress: FixtureScheduleLeanSpecSearchProgress,
  specSearchDone: boolean
): ExtractionThinkingStep {
  return buildLeanPerFixtureThinkingStep({
    phaseId: "spec-search",
    phaseLabel: "Spec searcher agent",
    traceDone: "spec-search",
    stepPrefix: "spec-search:",
    step,
    status,
    progress,
    phaseDone: specSearchDone,
  });
}

/** Ordered thinking steps for the lean intake + spec-searcher pipeline. */
export function buildLeanExtractionThinkingSteps(
  step: string | null | undefined,
  status: string | null | undefined,
  completedTraceSteps?: Iterable<string>,
  leanSpecSearch?: FixtureScheduleLeanSpecSearchProgress | null,
  options?: { pipelineMode?: "drawing" | "workbench" }
): ExtractionThinkingStep[] {
  const st = status?.trim() ?? "";
  const s = step?.trim() ?? "";
  const completed = new Set(completedTraceSteps ?? []);
  const phases = resolveLeanPipelinePhases(options?.pipelineMode ?? "drawing");
  const activeIdx = activeLeanPhaseIndex(s, st, completed, phases);

  if (st === "queued") {
    return phases.map((phase) => ({
      id: phase.id,
      label: phase.label,
      state: "pending" as const,
    }));
  }

  return phases
    .map((phase, index) => {
      let state: ExtractionThinkingStepState = "pending";
      const phaseDone =
        completed.has(phase.traceDone) && !(st === "running" && s.startsWith(phase.prefix));
      if (phaseDone) state = "done";
      else if (activeIdx === index) state = "active";
      else if (activeIdx > index) state = "done";

      if (phase.id === "spec-search" && leanSpecSearch?.tags.length) {
        return buildLeanSpecSearchThinkingStep(
          s,
          st,
          leanSpecSearch,
          completed.has("spec-search")
        );
      }

      if (phase.id === "spec-find" && leanSpecSearch?.tags.length) {
        return buildLeanPerFixtureThinkingStep({
          phaseId: "spec-find",
          phaseLabel: "Spec find agent",
          traceDone: "spec-find",
          stepPrefix: "spec-find:",
          step: s,
          status: st,
          progress: leanSpecSearch,
          phaseDone: completed.has("spec-find"),
        });
      }

      if (phase.id === "model-configure" && leanSpecSearch?.tags.length) {
        return buildLeanPerFixtureThinkingStep({
          phaseId: "model-configure",
          phaseLabel: "Model configure agent",
          traceDone: "model-configure",
          stepPrefix: "model-configure:",
          step: s,
          status: st,
          progress: leanSpecSearch,
          phaseDone: completed.has("model-configure"),
        });
      }

      const children =
        phase.substeps.length > 0 && (state === "active" || phaseDone)
          ? buildPhaseSubsteps(s, phase.prefix, phase.substeps, phaseDone)
          : undefined;

      return {
        id: phase.id,
        label: phase.label,
        detail:
          state === "active" ? formatExtractionStepLabel(s) ?? undefined : undefined,
        state,
        children,
      };
    })
    .filter((step) => {
      // After a partial pipeline finish (e.g. extract-only), omit phases that never ran.
      if (st === "succeeded" && s === "done:ready" && step.state === "pending") {
        return false;
      }
      return true;
    });
}

/** Pipeline + manufacturer enrichment as one step list for the loading card. */
export function buildExtractionLoadingSteps(
  step: string | null | undefined,
  status: string | null | undefined,
  completedTraceSteps?: Iterable<string>,
  mfrEnrich?: FixtureScheduleMfrEnrichProgress | null,
  leanSpecSearch?: FixtureScheduleLeanSpecSearchProgress | null
): ExtractionThinkingStep[] {
  const st = status?.trim() ?? "";
  const s = step?.trim() ?? "";
  const completed = new Set(completedTraceSteps ?? []);

  const leanPipeline =
    isLeanPipelineExtractionStep(s) ||
    isLeanPipelineTrace(completed) ||
    Boolean(leanSpecSearch?.tags.length);

  if (leanPipeline) {
    return buildLeanExtractionThinkingSteps(
      step,
      status,
      completedTraceSteps,
      leanSpecSearch
    );
  }

  const pipeline = buildExtractionThinkingSteps(step, status, completedTraceSteps);

  // Replace the synthetic "enrich" phase with the rich manufacturer panel when we
  // have live progress for it. Otherwise the default phase entry is shown.
  if (!mfrEnrich?.tags.length) return pipeline;

  const enrichDone = completed.has("enrich");
  const inMfr = isMfrEnrichPipelineStep(s);
  const enrichPanel = buildManufacturerEnrichmentThinkingStep(
    s,
    st,
    mfrEnrich,
    enrichDone
  );

  return pipeline.map((phase) => {
    if (phase.id !== "enrich") return phase;
    return {
      ...enrichPanel,
      id: "enrich",
      label: phase.label,
      // Make sure state reflects whether we're actually in the enrich phase
      state: enrichDone
        ? "done"
        : inMfr
          ? "active"
          : phase.state,
    };
  });
}

export function parseFixtureSchedulePipelineTrace(traceJson: string | null | undefined): {
  mfrEnrich: FixtureScheduleMfrEnrichProgress | null;
  leanSpecSearch: FixtureScheduleLeanSpecSearchProgress | null;
  completedTraceSteps: string[];
} {
  if (!traceJson?.trim()) {
    return { mfrEnrich: null, leanSpecSearch: null, completedTraceSteps: [] };
  }
  try {
    const parsed = fixtureSchedulePipelineTraceV1Schema.safeParse(JSON.parse(traceJson));
    if (!parsed.success) {
      return { mfrEnrich: null, leanSpecSearch: null, completedTraceSteps: [] };
    }
    const completedTraceSteps = parsed.data.steps
      .filter((row) => row.ok)
      .map((row) => row.step);
    const leanParsed = parsed.data.leanSpecSearch
      ? fixtureScheduleLeanSpecSearchProgressSchema.safeParse(parsed.data.leanSpecSearch)
      : null;
    const leanSpecSearch = leanParsed?.success ? leanParsed.data : null;
    const mfr = parsed.data.mfrEnrich;
    if (!mfr?.tags.length) {
      return { mfrEnrich: null, leanSpecSearch, completedTraceSteps };
    }
    const progress = fixtureScheduleMfrEnrichProgressSchema.safeParse(mfr);
    if (!progress.success) {
      return {
        mfrEnrich: {
          tags: mfr.tags,
          total: mfr.total,
          fixturePhases: {},
        },
        leanSpecSearch,
        completedTraceSteps,
      };
    }
    return { mfrEnrich: progress.data, leanSpecSearch, completedTraceSteps };
  } catch {
    return { mfrEnrich: null, leanSpecSearch: null, completedTraceSteps: [] };
  }
}

export function formatExtractionProgress(
  step: string | null | undefined,
  status: string | null | undefined
): { headline: string; detail: string | null } {
  const detail = formatExtractionStepLabel(step);
  const st = status?.trim() ?? "";
  const s = step?.trim() ?? "";

  if (st === "queued") {
    return { headline: "Queued for extraction", detail: "Waiting to start…" };
  }

  let headline = "Extraction in progress…";
  if (s.startsWith("discover:")) headline = "Locating fixture schedule sheets…";
  else if (s.startsWith("survey:")) headline = "Surveying schedule structure…";
  else if (s.startsWith("read:")) headline = "Reading fixture zones…";
  else if (s.startsWith("synthesize:")) headline = "Building document schema…";
  else if (s.startsWith("mfr:")) headline = "Manufacturer spec sheet lookup…";
  else if (s.startsWith("reconcile:")) headline = "Reconciling rows…";
  else if (s.startsWith("evaluate:")) headline = "Evaluating extraction quality…";

  return { headline, detail };
}

export function formatExtractionStatusLabel(status: string | null | undefined): string {
  if (!status?.trim()) return "Unknown";
  return EXTRACTION_STATUS_LABELS[status] ?? status.replace(/\b\w/g, (c) => c.toUpperCase());
}

export const fixtureSchedulePipelineStepReportSchema = z.object({
  step: z.string().max(80),
  durationMs: z.number().int().min(0),
  ok: z.boolean(),
  errorMessage: z.string().max(800).optional(),
  at: z.string().max(40),
  detail: z.record(z.string(), z.unknown()).optional(),
});

export type FixtureSchedulePipelineStepReport = z.infer<
  typeof fixtureSchedulePipelineStepReportSchema
>;

export const fixtureSchedulePipelineTraceV1Schema = z.object({
  version: z.literal(1),
  steps: z.array(fixtureSchedulePipelineStepReportSchema).max(40),
  /** Live manufacturer enrichment progress (all fixture + brand phases). */
  mfrEnrich: fixtureScheduleMfrEnrichProgressSchema.optional(),
  /** Live spec-searcher progress (lean pipeline). */
  leanSpecSearch: fixtureScheduleLeanSpecSearchProgressSchema.optional(),
});

export function parseFixtureScheduleMfrEnrichManifest(
  traceJson: string | null | undefined
): FixtureScheduleMfrEnrichProgress | null {
  return parseFixtureSchedulePipelineTrace(traceJson).mfrEnrich;
}

export const fixtureScheduleLineDraftSchema = z.object({
  tag: trimmedString.min(1).max(80),
  quantity: z.number().int().min(0).max(100_000).default(1),
  /** Verbatim / normalized text from the schedule DESCRIPTION column (source evidence — not AI copy). */
  scheduleDescription: trimmedString.max(500).nullable().optional(),
  /** Executive fixture description — LLM-generated after PDF takeoff + OEM enrichment (only output in this column). */
  description: trimmedString.max(500).nullable().optional(),
  manufacturer: trimmedString.max(200).nullable().optional(),
  /** Model name — OEM product range / family (e.g. FLC220 LED (GP)); not the order code. */
  productName: trimmedString.max(200).nullable().optional(),
  catalogNumber: trimmedString.max(120).nullable().optional(),
  /** Model # — catalog / order / part number (e.g. 139-2512). */
  model: trimmedString.max(120).nullable().optional(),
  lampType: trimmedString.max(120).nullable().optional(),
  wattage: trimmedString.max(80).nullable().optional(),
  /** Total load / wattage column when separate from lamp watts (e.g. "Load"). */
  load: trimmedString.max(80).nullable().optional(),
  /** Efficacy — watts per foot (W/FT, W/FT., etc.). */
  wattsPerFoot: trimmedString.max(80).nullable().optional(),
  driver: trimmedString.max(120).nullable().optional(),
  voltage: trimmedString.max(80).nullable().optional(),
  mounting: trimmedString.max(120).nullable().optional(),
  dimming: trimmedString.max(120).nullable().optional(),
  colorTemp: trimmedString.max(80).nullable().optional(),
  lumens: trimmedString.max(80).nullable().optional(),
  roomOrArea: trimmedString.max(200).nullable().optional(),
  sheetReference: trimmedString.max(80).nullable().optional(),
  remarks: trimmedString.max(500).nullable().optional(),
  bidderCompany: trimmedString.max(200).nullable().optional(),
  bidderContact: trimmedString.max(240).nullable().optional(),
  bidTimestamp: trimmedString.max(120).nullable().optional(),
  /** Columns that did not map to a canonical field (drawing header → value). */
  extraFields: z.record(z.string(), trimmedString.max(200)).optional(),
  sourcePageNumbers: z.array(z.number().int().min(1).max(10_000)).max(50).optional(),
  /** Column/row order on the schedule sheet (0-based, stable across normalize). */
  scheduleRowIndex: z.number().int().min(0).max(1_000_000).optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
  /** Primary schedule image (first of scheduleImageStoredFileIds). */
  scheduleImageStoredFileId: trimmedString.max(80).nullable().optional(),
  /** All schedule crops for this row (symbol + related diagrams from the PDF). */
  scheduleImageStoredFileIds: z.array(trimmedString.max(80)).max(6).optional(),
  /**
   * Agent zone bounding box(es) the Read phase used as vision input — kept on
   * the line so the review UI can render the exact crop the agent saw as
   * proof-of-work. Coordinates are in viewport space at scale 1 (y-down).
   */
  agentZoneRects: z
    .array(
      z.object({
        pageNumber: z.number().int().min(1),
        x: z.number(),
        y: z.number(),
        width: z.number().nonnegative(),
        height: z.number().nonnegative(),
      })
    )
    .max(4)
    .optional(),
  manufacturerEnrichment: fixtureManufacturerEnrichmentSchema.optional(),
});

const LUMINAIRE_PRODUCT_HINT =
  /\b(led|downlight|troffer|pendant|sconce|luminaire|strip|linear|recessed|surface|track|flood|high[\s-]?bay|w\/ft|watt|lumen|cri|dimming|cct)\b/i;

const LOCATION_PLACE_HINT =
  /\b(pathway|corridor|lobby|colonnade|vestibule|atrium|courtyard|stair(?:s|well)?|parking|garage|entry|hall(?:way)?|mezzanine|canopy|terrace|plaza|wing|zone|level|floor)\b/i;

/** True when free text looks like an install location, not a luminaire product description. */
export function isLocationLikeText(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return (
    LOCATION_PLACE_HINT.test(t) ||
    (/\bpathway\b/i.test(t) && !LUMINAIRE_PRODUCT_HINT.test(t))
  );
}

/** Move location-only schedule text out of scheduleDescription when roomOrArea is empty. */
export function relocateLocationFromScheduleDescription(
  line: FixtureScheduleLineDraft
): FixtureScheduleLineDraft {
  const desc = line.scheduleDescription?.trim();
  const loc = line.roomOrArea?.trim();
  if (!desc || loc) return line;

  if (!isLocationLikeText(desc)) return line;

  return { ...line, scheduleDescription: null, roomOrArea: desc };
}

/** @deprecated Alias kept for callers — never moves the AI executive `description` into `scheduleDescription`. */
export function relocateLocationFromDescription(
  line: FixtureScheduleLineDraft
): FixtureScheduleLineDraft {
  return relocateLocationFromScheduleDescription(line);
}

/** During takeoff, PDF text belongs in scheduleDescription — description is filled after enrichment. */
export function segregateTakeoffDescriptionFields(
  line: FixtureScheduleLineDraft
): FixtureScheduleLineDraft {
  if (line.scheduleDescription?.trim()) {
    return relocateLocationFromScheduleDescription({
      ...line,
      description: null,
    });
  }
  if (line.description?.trim()) {
    return relocateLocationFromScheduleDescription({
      ...line,
      scheduleDescription: line.description,
      description: null,
    });
  }
  return relocateLocationFromScheduleDescription(line);
}

/** Correct L39-style tags misread from catalog numbers like 139-239 / 139-2512. */
export function repairCatalogConfusedLuminaireTag(
  tag: string,
  catalogOrModel: string | null | undefined
): string | null {
  const normalized = tag.trim().toUpperCase();
  const m = /^L(\d{1,2})([A-Z]{0,2})$/.exec(normalized);
  if (!m) return null;
  const num = Number.parseInt(m[1]!, 10);
  const suffix = (m[2] ?? "").toUpperCase();
  if (suffix) return null;

  const code = (catalogOrModel ?? "").trim();
  const prefix = /^(\d{2,4})-/.exec(code)?.[1];
  if (!prefix || prefix.length < 2 || !prefix.startsWith("1")) return null;
  if (prefix.slice(1) === String(num)) {
    return `L${prefix[0]}${suffix}`;
  }
  return null;
}

export function sanitizeLuminaireTagFromScheduleFields(
  line: Pick<FixtureScheduleLineDraft, "tag" | "model" | "catalogNumber" | "productName">
): string {
  const tag = line.tag.trim().toUpperCase();
  if (!tag) return tag;
  const catalog = scheduleModelNumber(line);
  return repairCatalogConfusedLuminaireTag(tag, catalog) ?? tag;
}

/** Parse AI/heuristic row objects with flexible drawing column names. */
export function coerceFixtureScheduleLine(
  raw: unknown,
  columnMapping?: Record<string, string>
): FixtureScheduleLineDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  let mapped = mapRawRowToFixtureLine(record, columnMapping);
  if (!stringOrNull(mapped.tag)) {
    const inferred = inferTagFromRawRow(record);
    if (inferred) mapped = { ...mapped, tag: inferred };
  }
  const tag = sanitizeLuminaireTagFromScheduleFields(
    mapped as Pick<FixtureScheduleLineDraft, "tag" | "model" | "catalogNumber" | "productName">
  );
  mapped = { ...mapped, tag };
  const parsed = fixtureScheduleLineDraftSchema.safeParse(mapped);
  return parsed.success ? segregateTakeoffDescriptionFields(parsed.data) : null;
}

function stringOrNull(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

/** Merge AI + heuristic rows by tag; heuristic fills missing tags and extra rows. */
export function mergeExtractedFixtureLines(
  aiLines: FixtureScheduleLineDraft[],
  heuristicLines: FixtureScheduleLineDraft[]
): FixtureScheduleLineDraft[] {
  const byTag = new Map<string, FixtureScheduleLineDraft>();

  for (const row of heuristicLines) {
    const tag = row.tag.trim().toUpperCase();
    if (!tag) continue;
    byTag.set(tag, { ...row, tag });
  }

  for (const row of aiLines) {
    const tag = row.tag.trim().toUpperCase();
    if (!tag) continue;
    const existing = byTag.get(tag);
    if (!existing) {
      byTag.set(tag, { ...row, tag });
      continue;
    }
    byTag.set(tag, {
      ...existing,
      ...row,
      tag,
      scheduleDescription: row.scheduleDescription || existing.scheduleDescription,
      description: row.description || existing.description,
      manufacturer: row.manufacturer || existing.manufacturer,
      productName: row.productName || existing.productName,
      model: row.model || existing.model,
      catalogNumber: row.catalogNumber || existing.catalogNumber,
      lampType: row.lampType || existing.lampType,
      wattage: row.wattage || existing.wattage,
      load: row.load || existing.load,
      wattsPerFoot: row.wattsPerFoot || existing.wattsPerFoot,
      voltage: row.voltage || existing.voltage,
      mounting: row.mounting || existing.mounting,
      dimming: row.dimming || existing.dimming,
      colorTemp: row.colorTemp || existing.colorTemp,
      lumens: row.lumens || existing.lumens,
      driver: row.driver || existing.driver,
      roomOrArea: row.roomOrArea || existing.roomOrArea,
      remarks: row.remarks || existing.remarks,
      extraFields: mergeExtraFields(existing.extraFields, row.extraFields),
      quantity: row.quantity ?? existing.quantity,
      confidence:
        row.confidence != null && existing.confidence != null
          ? Math.max(row.confidence, existing.confidence)
          : (row.confidence ?? existing.confidence ?? null),
      sourcePageNumbers: [
        ...new Set([...(existing.sourcePageNumbers ?? []), ...(row.sourcePageNumbers ?? [])]),
      ].sort((a, b) => a - b),
    });
  }

  return [...byTag.values()];
}

export type FixtureScheduleLineDraft = z.infer<typeof fixtureScheduleLineDraftSchema>;

/** Schedule PDF images for a row (symbol + related diagrams). */
export function scheduleImageFileIds(
  line: Pick<
    FixtureScheduleLineDraft,
    "scheduleImageStoredFileId" | "scheduleImageStoredFileIds"
  > & {
    manufacturerEnrichment?: Pick<
      FixtureManufacturerEnrichment,
      "scheduleImageStoredFileId" | "scheduleImageStoredFileIds"
    > | null;
  }
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (id: string | null | undefined) => {
    const t = id?.trim();
    if (!t || seen.has(t)) return;
    seen.add(t);
    out.push(t);
  };
  for (const id of line.scheduleImageStoredFileIds ?? []) add(id);
  add(line.scheduleImageStoredFileId);
  for (const id of line.manufacturerEnrichment?.scheduleImageStoredFileIds ?? []) add(id);
  add(line.manufacturerEnrichment?.scheduleImageStoredFileId);
  return out;
}

export const fixtureScheduleExtractionQualitySchema = z.object({
  layoutKind: z.enum(["bpr_card", "vertical_table", "unknown"]),
  tagCompleteness: z.object({
    expectedTotal: z.number().int().min(0),
    extractedTotal: z.number().int().min(0),
    missingTags: z.array(trimmedString.max(80)).max(80),
    extraTags: z.array(trimmedString.max(80)).max(80),
    complete: z.boolean(),
  }),
  scannedPageNumbers: z.array(z.number().int().min(1)).max(50),
});

export const fixtureSchedulePreviewV1Schema = z.object({
  version: z.literal(1),
  lines: z.array(fixtureScheduleLineDraftSchema).max(2000),
  warnings: z.array(trimmedString.max(500)).max(40),
  schedulePageNumbers: z.array(z.number().int().min(1)).max(500).optional(),
  pagesProcessed: z.number().int().min(0).optional(),
  pageCount: z.number().int().min(0).optional(),
  extractionQuality: fixtureScheduleExtractionQualitySchema.optional(),
  /** Document schema declared by the Synthesize phase (every new run has one). */
  documentSchema: documentExtractionPlanSchema.optional(),
  /** Schedule layout survey from the Survey phase. */
  surveyReport: scheduleSurveyReportSchema.optional(),
  /** Evaluate-phase scorecard (set on every run). */
  qualityScorecard: qualityScorecardSchema.optional(),
  /** Per-phase agent trace (debug surface; not shown in review UI by default). */
  agentTrace: fixtureScheduleAgentTraceSchema.optional(),
});

export type FixtureSchedulePreviewV1 = z.infer<typeof fixtureSchedulePreviewV1Schema>;
export type {
  DocumentExtractionPlan,
  ScheduleSurveyReport,
  QualityScorecard,
  FixtureScheduleAgentTrace,
};

export const uploadDrawingSchema = z.object({
  label: trimmedString.nullable().optional(),
});

export const fixtureScheduleReviewSortModeSchema = z.enum([
  "schedule",
  "tag-asc",
  "tag-desc",
  "mfr-asc",
  "model-asc",
]);

export const commitFixtureScheduleSchema = z.object({
  extractionRunId: trimmedString.min(1),
  lines: z.array(fixtureScheduleLineDraftSchema).min(1).max(2000),
  sortMode: fixtureScheduleReviewSortModeSchema.optional(),
});

export const drawingUploadIdSchema = z.object({
  drawingUploadId: trimmedString.min(1),
});

export const extractionRunIdSchema = z.object({
  extractionRunId: trimmedString.min(1),
});

const NON_LIGHTING_TAG_PREFIX =
  /^(GL|DR|WD|WIN|WINDOW|DOOR|HW|PL|RM|WC|ST|FLT|ROOF|EQ|CMU|MILL|CAB)-/i;

const HEADER_LIKE_TAGS = new Set([
  "TLT",
  "LIGHT",
  "LIGHTING",
  "FIXTURE",
  "FIXTURES",
  "LIGHT FIXTURE",
  "LIGHT FIXTURES",
  "NOTES",
  "NOTE",
  "GENERAL",
  "SCHEDULE",
]);

const NON_LIGHTING_TEXT =
  /\b(glazing|insulated\s+glaz|curtain\s+wall|window\s+unit|vision\s+glass|spandrel|door\s+schedule|finish\s+schedule|hardware\s+schedule|solarban|vitro)\b/i;

const LIGHTING_TEXT =
  /\b(light(ing)?\s+fixture|luminaire|led|lamp|watt|lumen|lumens|cct|kelvin|ballast|driver|downlight|pendant|recessed|track|emergency|voltage|mounting)\b/i;

/** Collapse hundreds of per-row filter messages into a short summary for the UI. */
export function summarizeFilterWarnings(warnings: string[], maxShown = 3): string[] {
  if (warnings.length <= maxShown) return warnings;
  const weak = warnings.filter((w) => w.includes("Removed weak row"));
  const other = warnings.filter((w) => !w.includes("Removed weak row"));
  const out = other.slice(0, maxShown);
  if (weak.length > 0) {
    out.push(`Filtered out ${weak.length} non-fixture token(s) from PDF text.`);
  }
  const remaining = warnings.length - out.length;
  if (remaining > 0) {
    out.push(`(${remaining} additional filter notes omitted.)`);
  }
  return out.slice(0, maxShown + 2);
}

/** Drop rows from door/window/glazing schedules and section-header noise. */
export function filterLightingFixtureLines(
  lines: FixtureScheduleLineDraft[]
): { lines: FixtureScheduleLineDraft[]; warnings: string[] } {
  const warnings: string[] = [];
  const kept: FixtureScheduleLineDraft[] = [];

  for (const line of lines) {
    const tag = line.tag.trim().toUpperCase();
    const blob = [
      line.scheduleDescription,
      line.description,
      line.roomOrArea,
      line.manufacturer,
      line.catalogNumber,
      line.model,
      line.remarks,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    if (NON_LIGHTING_TAG_PREFIX.test(tag)) {
      warnings.push(`Removed non-lighting row "${tag}" (tag prefix).`);
      continue;
    }

    if (HEADER_LIKE_TAGS.has(tag)) {
      warnings.push(`Removed section header row "${tag}".`);
      continue;
    }

    if (NON_LIGHTING_TEXT.test(blob)) {
      warnings.push(`Removed non-lighting row "${tag}" (glazing/door/finish).`);
      continue;
    }

    const hasElectricalSpec =
      Boolean(line.wattage?.trim()) ||
      Boolean(line.load?.trim()) ||
      Boolean(line.wattsPerFoot?.trim()) ||
      Boolean(line.driver?.trim()) ||
      Boolean(line.lumens?.trim()) ||
      Boolean(line.colorTemp?.trim()) ||
      Boolean(line.lampType?.trim()) ||
      Boolean(line.voltage?.trim()) ||
      Boolean(line.dimming?.trim());

    const hasLightingWords = LIGHTING_TEXT.test(blob);

    const genericFixtureHeading =
      /^light(ing)?\s*fixtures?$/i.test(line.scheduleDescription?.trim() ?? "") &&
      !hasElectricalSpec &&
      !line.manufacturer?.trim();

    if (genericFixtureHeading) {
      warnings.push(`Removed header-like row "${tag}" (no fixture specs).`);
      continue;
    }

    const hasProductIdentity =
      Boolean(line.manufacturer?.trim()) ||
      Boolean(scheduleModelNumber(line)) ||
      Boolean(scheduleProductName(line));

    const hasSubstantialFixtureDescription =
      (line.scheduleDescription?.trim().length ?? 0) >= 20 && LIGHTING_TEXT.test(blob);

  const isLuminaireTypeTag = /^L\d{1,2}[A-Z]{0,2}$/i.test(tag);

    if (
      !isLuminaireTypeTag &&
      !hasElectricalSpec &&
      !hasLightingWords &&
      !hasProductIdentity &&
      !hasSubstantialFixtureDescription
    ) {
      warnings.push(`Removed weak row "${tag}" (no lighting fields).`);
      continue;
    }

    kept.push(relocateLocationFromDescription(coalesceScheduleModelFields(line)));
  }

  return { lines: kept, warnings };
}

/**
 * Schedule cells often concatenate product range + luminaire code, e.g.
 * "FLC220 LED (GP) Luminaire code: 139-2512" — split into description + model.
 */
const SCHEDULE_MODEL_CODE_LABEL =
  /\b(?:(?:luminaire\s+code)|(?:catalog(?:ue)?(?:\s*(?:#|no\.?))?)|(?:order\s+code)|(?:part(?:\s*(?:#|no\.?))?)|(?:model\s*(?:#|no\.?))|(?:item\s*(?:#|no\.?)))\s*:\s*/i;

export function splitScheduleProductNameAndModel(value: string | null | undefined): {
  productName: string | null;
  model: string | null;
} {
  if (!value?.trim()) return { productName: null, model: null };

  const hadRangePrefix = /^range\s*:/i.test(value.trim());
  const s = value.trim().replace(/^range\s*:\s*/i, "").trim();
  if (!s) return { productName: null, model: null };

  const labelMatch = SCHEDULE_MODEL_CODE_LABEL.exec(s);
  if (labelMatch) {
    const productName =
      s.slice(0, labelMatch.index).replace(/[,;]+\s*$/, "").trim() || null;
    const codeRaw = s.slice(labelMatch.index + labelMatch[0].length).trim();
    return { productName, model: sanitizeFixtureIdentifier(codeRaw) };
  }

  if (hadRangePrefix) {
    return { productName: s, model: null };
  }

  return { productName: null, model: sanitizeFixtureIdentifier(s) };
}

/**
 * Strip PDF/schedule cell junk from model or catalog # (e.g. trailing "/" from table parsing).
 */
const SCHEDULE_NOTE_MODEL_PATTERNS = [
  /^ordered to field\b/i,
  /^see (note|sheet|detail|drawing|spec)/i,
  /^refer to\b/i,
  /^by others?\b/i,
  /^similar to\b/i,
  /^field (verify|dimension|measure)/i,
  /^confirm at\b/i,
  /^to be (confirmed|verified|determined)\b/i,
  /^as (directed|indicated|noted)\b/i,
  /^per (architect|engineer|owner)\b/i,
  /^contact (architect|engineer|manufacturer)\b/i,
  /^not (used|applicable|required)\b/i,
  /^n\/a\b/i,
  /^tbd\b/i,
  /^xxx\b/i,
] as const;

export function looksLikeScheduleNoteNotModel(value: string): boolean {
  const s = value.trim();
  if (!s) return true;
  if (s.length > 80 && !/\d/.test(s)) return true;
  return SCHEDULE_NOTE_MODEL_PATTERNS.some((pattern) => pattern.test(s));
}

export function sanitizeFixtureIdentifier(
  value: string | null | undefined
): string | null {
  if (!value?.trim()) return null;
  let s = value.trim();
  s = s.replace(/^range\s*:\s*/i, "").trim();
  s = s.replace(/[/\\;,]+$/g, "").replace(/^[/\\;,]+/g, "").trim();
  if (!s || looksLikeScheduleNoteNotModel(s)) return null;
  return s;
}

/** Schedule product id: model # and catalog # are synonymous; always stored in model. */
export function scheduleModelNumber(
  line: Pick<FixtureScheduleLineDraft, "model" | "catalogNumber">
): string | null {
  return (
    sanitizeFixtureIdentifier(line.model) ?? sanitizeFixtureIdentifier(line.catalogNumber)
  );
}

export function coalesceScheduleModelFields(
  line: FixtureScheduleLineDraft
): FixtureScheduleLineDraft {
  const raw = line.model?.trim() || line.catalogNumber?.trim() || null;
  const split = splitScheduleProductNameAndModel(raw);
  const model =
    split.model ?? (raw ? sanitizeFixtureIdentifier(raw) : null);
  const productName =
    line.productName?.trim() || split.productName?.trim() || null;

  return {
    ...line,
    model,
    catalogNumber: null,
    productName,
  };
}

/** Product range / family for OEM site search (never the configured order code). */
export function scheduleProductName(
  line: Pick<FixtureScheduleLineDraft, "productName">
): string | null {
  const name = line.productName?.trim();
  return name || null;
}

export function withSanitizedFixtureIdentifiers(
  line: FixtureScheduleLineDraft
): FixtureScheduleLineDraft {
  return coalesceScheduleModelFields(line);
}

/** Trim only; never change manufacturer capitalization (WE-EF vs We-ef). */
export function trimManufacturerInput(value: string): string | null {
  const t = value.trim();
  return t || null;
}

/** Keep preferred label when set; otherwise use fallback. Same brand, different casing → keep preferred. */
export function pickManufacturerLabel(
  preferred: string | null | undefined,
  fallback: string | null | undefined
): string | null {
  const p = preferred?.trim();
  if (p) return preferred!.trim();
  const f = fallback?.trim();
  return f ? fallback!.trim() : null;
}

/**
 * Apply server preview updates without overwriting manufacturer text the user edited
 * in the review table (exact casing preserved).
 */
export function mergePreviewLinesPreservingEdits(
  local: FixtureScheduleLineDraft[],
  remote: FixtureScheduleLineDraft[]
): FixtureScheduleLineDraft[] {
  const localByTag = new Map(
    local.map((line) => [line.tag.trim().toUpperCase(), line] as const)
  );
  return remote.map((remoteLine) => {
    const existing = localByTag.get(remoteLine.tag.trim().toUpperCase());
    if (!existing) return coalesceScheduleModelFields(remoteLine);
    return relocateLocationFromDescription(
      coalesceScheduleModelFields({
        ...remoteLine,
        manufacturer: pickManufacturerLabel(existing.manufacturer, remoteLine.manufacturer),
        description: existing.description?.trim() ? existing.description : remoteLine.description,
        roomOrArea: existing.roomOrArea?.trim() ? existing.roomOrArea : remoteLine.roomOrArea,
        scheduleImageStoredFileId:
          existing.scheduleImageStoredFileId?.trim()
            ? existing.scheduleImageStoredFileId
            : remoteLine.scheduleImageStoredFileId,
        scheduleImageStoredFileIds:
          existing.scheduleImageStoredFileIds?.length
            ? existing.scheduleImageStoredFileIds
            : remoteLine.scheduleImageStoredFileIds,
      })
    );
  });
}

/** Normalize draft lines: trim tags, merge duplicate tags by summing quantity. Preserves schedule row order. */
export function normalizeFixtureScheduleLines(
  lines: FixtureScheduleLineDraft[]
): { lines: FixtureScheduleLineDraft[]; warnings: string[] } {
  const warnings: string[] = [];
  const byTag = new Map<string, FixtureScheduleLineDraft>();
  const tagOrder: string[] = [];

  for (const raw of lines) {
    const tag = sanitizeLuminaireTagFromScheduleFields(raw).trim().toUpperCase();
    if (!tag) {
      warnings.push("Skipped row with missing fixture tag (TYPE).");
      continue;
    }
    const existing = byTag.get(tag);
    if (!existing) {
      tagOrder.push(tag);
      byTag.set(tag, coalesceScheduleModelFields(segregateTakeoffDescriptionFields({
        ...raw,
        tag,
        quantity: raw.quantity ?? 1,
        scheduleRowIndex: raw.scheduleRowIndex,
        sourcePageNumbers: raw.sourcePageNumbers
          ? [...new Set(raw.sourcePageNumbers)].sort((a, b) => a - b)
          : undefined,
      })));
      continue;
    }
    warnings.push(`Merged duplicate tag "${tag}" during normalization.`);
    const pages = new Set([
      ...(existing.sourcePageNumbers ?? []),
      ...(raw.sourcePageNumbers ?? []),
    ]);
    const mergedRowIndex = Math.min(
      existing.scheduleRowIndex ?? Number.MAX_SAFE_INTEGER,
      raw.scheduleRowIndex ?? Number.MAX_SAFE_INTEGER
    );
    byTag.set(
      tag,
      coalesceScheduleModelFields({
      ...existing,
      scheduleRowIndex:
        mergedRowIndex === Number.MAX_SAFE_INTEGER ? undefined : mergedRowIndex,
      quantity: (existing.quantity ?? 1) + (raw.quantity ?? 1),
      scheduleDescription: existing.scheduleDescription || raw.scheduleDescription || null,
      description: existing.description || raw.description || null,
      manufacturer: pickManufacturerLabel(existing.manufacturer, raw.manufacturer),
      productName: existing.productName || raw.productName || null,
      model:
        scheduleModelNumber(existing) ??
        scheduleModelNumber(raw) ??
        existing.model ??
        raw.model ??
        null,
      lampType: existing.lampType || raw.lampType || null,
      wattage: existing.wattage || raw.wattage || null,
      load: existing.load || raw.load || null,
      wattsPerFoot: existing.wattsPerFoot || raw.wattsPerFoot || null,
      driver: existing.driver || raw.driver || null,
      voltage: existing.voltage || raw.voltage || null,
      extraFields: mergeExtraFields(existing.extraFields, raw.extraFields),
      mounting: existing.mounting || raw.mounting || null,
      dimming: existing.dimming || raw.dimming || null,
      colorTemp: existing.colorTemp || raw.colorTemp || null,
      lumens: existing.lumens || raw.lumens || null,
      roomOrArea: existing.roomOrArea || raw.roomOrArea || null,
      sheetReference: existing.sheetReference || raw.sheetReference || null,
      remarks: [existing.remarks, raw.remarks].filter(Boolean).join("; ") || null,
      sourcePageNumbers: pages.size > 0 ? [...pages].sort((a, b) => a - b) : undefined,
      confidence:
        existing.confidence != null && raw.confidence != null
          ? Math.min(existing.confidence, raw.confidence)
          : (existing.confidence ?? raw.confidence ?? null),
      })
    );
  }

  for (let i = tagOrder.length - 1; i >= 0; i--) {
    const tag = tagOrder[i]!;
    const bare = /^L(\d{1,2})$/i.exec(tag);
    if (!bare) continue;
    const hasSuffixVariant = tagOrder.some((other) =>
      new RegExp(`^L${bare[1]}[A-Z]{1,2}$`, "i").test(other)
    );
    if (!hasSuffixVariant) continue;
    tagOrder.splice(i, 1);
    byTag.delete(tag);
    warnings.push(
      `Removed spurious bare tag "${tag}" — schedule uses letter suffix variants (e.g. L${bare[1]}A).`
    );
  }

  for (let i = tagOrder.length - 1; i >= 0; i--) {
    const tag = tagOrder[i]!;
    const line = byTag.get(tag);
    if (!line) continue;
    const repaired = repairCatalogConfusedLuminaireTag(tag, scheduleModelNumber(line));
    if (!repaired || repaired === tag) continue;
    if (byTag.has(repaired)) {
      const existing = byTag.get(repaired)!;
      byTag.set(repaired, {
        ...existing,
        description: existing.description || line.description || null,
        manufacturer: pickManufacturerLabel(existing.manufacturer, line.manufacturer),
        productName: existing.productName || line.productName || null,
        model: scheduleModelNumber(existing) ?? scheduleModelNumber(line) ?? existing.model,
        roomOrArea: existing.roomOrArea || line.roomOrArea || null,
      });
      tagOrder.splice(i, 1);
      byTag.delete(tag);
      warnings.push(`Merged mis-tagged row "${tag}" into "${repaired}" (catalog number confused with TYPE).`);
      continue;
    }
    byTag.delete(tag);
    byTag.set(repaired, { ...line, tag: repaired });
    tagOrder[i] = repaired;
    warnings.push(`Corrected TYPE tag "${tag}" → "${repaired}" (catalog number confused with TYPE).`);
  }

  const ordered = tagOrder.map((tag) =>
    relocateLocationFromDescription(byTag.get(tag)!)
  );
  const withRowIndex = ordered.map((line, scheduleRowIndex) => ({
    ...line,
    scheduleRowIndex: line.scheduleRowIndex ?? scheduleRowIndex,
  }));
  const minSourcePage = (line: FixtureScheduleLineDraft): number => {
    const pages = line.sourcePageNumbers;
    if (!pages?.length) return Number.MAX_SAFE_INTEGER;
    return Math.min(...pages);
  };
  withRowIndex.sort((a, b) => {
    const pageDiff = minSourcePage(a) - minSourcePage(b);
    if (pageDiff !== 0) return pageDiff;
    return (
      (a.scheduleRowIndex ?? Number.MAX_SAFE_INTEGER) -
      (b.scheduleRowIndex ?? Number.MAX_SAFE_INTEGER)
    );
  });

  return {
    lines: withRowIndex.map((line, i) => ({ ...line, scheduleRowIndex: i })),
    warnings,
  };
}

function mergeExtraFields(
  a?: Record<string, string>,
  b?: Record<string, string>
): Record<string, string> | undefined {
  return consolidateExtraFieldsRecord({ ...a, ...b });
}

/** Warnings worth showing in the review UI (errors, gaps, data problems — not success notes). */
/** Shown on partial previewJson while enrichment / finalization is still running. */
export const FIXTURE_SCHEDULE_DRAFT_PREVIEW_WARNING =
  "Draft schedule — manufacturer verification and final cleanup still in progress.";

export function isFixtureScheduleDraftPreview(warnings: string[] | undefined): boolean {
  return Boolean(
    warnings?.includes(FIXTURE_SCHEDULE_DRAFT_PREVIEW_WARNING) ||
      warnings?.includes(LEAN_SPEC_SEARCH_DRAFT_PREVIEW_WARNING)
  );
}

export function filterFixtureScheduleIssueWarnings(warnings: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of warnings) {
    const s = w.trim();
    if (!s || seen.has(s)) continue;
    if (s.startsWith("Column mapping:")) continue;
    if (s.startsWith("AI takeoff from ") && s.includes("Verify tags")) continue;
    if (s.startsWith("Manufacturer web enrichment verified")) continue;
    if (s.startsWith("Manufacturer web enrichment could not verify")) continue;
    if (s.startsWith("Manufacturer web enrichment skipped")) continue;
    if (s.startsWith("Manufacturer web enrichment will try to fill")) continue;
    if (/^Resolved official websites for \d+ of \d+/.test(s)) continue;
    if (/^Cross-fixture rescue upgraded \d+ fixture/.test(s)) continue;
    if (/^Filled \d+ empty spec field\(s\) from manufacturer pages/.test(s)) continue;
    if (/^Consolidated \d+ duplicate extra-field column/.test(s)) continue;
    if (/^Filtered out \d+ non-fixture/.test(s)) continue;
    if (s.includes("additional filter notes omitted")) continue;
    if (/^Removed (non-lighting|section header|header-like|weak) row/.test(s)) continue;
    if (s === FIXTURE_SCHEDULE_DRAFT_PREVIEW_WARNING) continue;
    if (s === LEAN_SPEC_SEARCH_DRAFT_PREVIEW_WARNING) continue;
    if (s.startsWith("Lean fixture pipeline active")) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

export function formatColumnMappingSummary(mapping?: Record<string, string>): string | null {
  if (!mapping || Object.keys(mapping).length === 0) return null;
  return Object.entries(mapping)
    .map(([canonical, source]) => `${canonical} ← “${source}”`)
    .join(", ");
}

export function parseFixtureSchedulePreviewJson(
  json: string | null | undefined
): FixtureSchedulePreviewV1 | null {
  if (!json?.trim()) return null;
  try {
    const parsed = fixtureSchedulePreviewV1Schema.safeParse(JSON.parse(json));
    if (!parsed.success) return null;
    return {
      ...parsed.data,
      lines: parsed.data.lines.map((line) => {
        const coalesced = relocateLocationFromDescription(
          coalesceScheduleModelFields(line)
        );
        const ids = scheduleImageFileIds(coalesced);
        return {
          ...coalesced,
          scheduleImageStoredFileIds: ids.length ? ids : undefined,
          scheduleImageStoredFileId: ids[0] ?? null,
        };
      }),
    };
  } catch {
    return null;
  }
}
