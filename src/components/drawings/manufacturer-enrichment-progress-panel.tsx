"use client";

import { useMemo, useState } from "react";
import { Loader2Icon, SquareIcon } from "lucide-react";

import {
  ExpandableProgressCard,
  ThinkingActiveText,
} from "@/components/drawings/thinking-progress-panel";
import { Button } from "@/components/ui/button";
import {
  countMfrEnrichCompleted,
  formatExtractionStepLabel,
  mfrEnrichPhaseLabel,
  parseMfrEnrichInitStep,
  parseMfrEnrichStep,
  type ExtractionThinkingStep,
  type ExtractionThinkingStepState,
  type FixtureScheduleMfrEnrichProgress,
  type MfrEnrichPhase,
} from "@/schemas/fixtureSchedule";

const MFR_VERB: Record<string, string> = {
  find_site: "Resolving site",
  web_search: "Searching OEM site",
  download_proof: "Capturing proof",
  fill_fields: "Filling specs",
  done: "Finishing",
  error: "Failed",
};

function overallMfrEnrichPercent(progress: FixtureScheduleMfrEnrichProgress): number {
  const total = progress.total;
  if (total <= 0) return 0;

  let sum = 0;
  for (const tag of progress.tags) {
    const phase = (progress.fixturePhases[tag] ?? "pending") as MfrEnrichPhase;
    if (phase === "done" || phase === "error") sum += 100;
    else if (phase !== "pending") sum += 50;
  }
  return Math.round(sum / total);
}

function computeStats(progress: FixtureScheduleMfrEnrichProgress) {
  let verified = 0;
  let failed = 0;
  let waiting = 0;

  for (const tag of progress.tags) {
    const phase = (progress.fixturePhases[tag] ?? "pending") as MfrEnrichPhase;
    if (phase === "done") verified++;
    else if (phase === "error") failed++;
    else if (phase === "pending") waiting++;
  }

  return { verified, failed, waiting, total: progress.total };
}

function fixtureThinkingState(
  tag: string,
  progress: FixtureScheduleMfrEnrichProgress
): ExtractionThinkingStepState {
  const phase = (progress.fixturePhases[tag] ?? "pending") as MfrEnrichPhase;
  if (phase === "done") return "done";
  if (phase === "error") return "error";
  if (progress.activeTag === tag) return "active";
  if (phase === "pending") return "pending";
  return "pending";
}

function brandThinkingState(
  brand: NonNullable<FixtureScheduleMfrEnrichProgress["brands"]>[number],
  tags: string[],
  progress: FixtureScheduleMfrEnrichProgress
): ExtractionThinkingStepState {
  if (brand.phase === "failed") return "error";
  if (brand.phase === "resolving") return "active";
  if (tags.length === 0) {
    return brand.phase === "done" ? "done" : "pending";
  }

  const phases = tags.map(
    (tag) => (progress.fixturePhases[tag] ?? "pending") as MfrEnrichPhase
  );
  if (phases.every((p) => p === "done")) return "done";
  if (phases.some((p) => p === "error") && phases.every((p) => p === "done" || p === "error")) {
    return "error";
  }
  if (phases.some((p) => p !== "pending" && p !== "done" && p !== "error")) return "active";
  if (phases.some((p) => p === "done" || p === "error")) return "active";
  return brand.phase === "done" ? "done" : "pending";
}

function buildMfrDetailSteps(
  progress: FixtureScheduleMfrEnrichProgress,
  pipelineStep: string | null | undefined
): ExtractionThinkingStep[] {
  const parsed = parseMfrEnrichStep(pipelineStep);
  const steps: ExtractionThinkingStep[] = [];
  const assigned = new Set<string>();

  const fixtureStep = (tag: string): ExtractionThinkingStep => {
    const phase = (progress.fixturePhases[tag] ?? "pending") as MfrEnrichPhase;
    const isActive = progress.activeTag === tag;
    const detail =
      isActive && parsed?.tag === tag
        ? formatExtractionStepLabel(pipelineStep) ?? undefined
        : undefined;

    return {
      id: `fixture_${tag}`,
      label: `${tag} — ${mfrEnrichPhaseLabel(phase)}`,
      detail,
      state: fixtureThinkingState(tag, progress),
    };
  };

  const brands = progress.brands ?? [];
  const tagsByBrand = progress.tagsByBrandSlug;

  if (brands.length > 0 && tagsByBrand) {
    for (const brand of brands) {
      const tags = tagsByBrand[brand.slug] ?? [];
      for (const tag of tags) assigned.add(tag);

      const siteNote =
        brand.phase === "done"
          ? "Site found"
          : brand.phase === "resolving"
            ? "Finding site"
            : brand.phase === "failed"
              ? "No site"
              : undefined;

      steps.push({
        id: `brand_${brand.slug}`,
        label: brand.name,
        detail: siteNote,
        state: brandThinkingState(brand, tags, progress),
        children: tags.map(fixtureStep),
      });
    }

    for (const tag of progress.tags) {
      if (!assigned.has(tag)) steps.push(fixtureStep(tag));
    }
    return steps;
  }

  for (const tag of progress.tags) {
    steps.push(fixtureStep(tag));
  }
  return steps;
}

function conciseActiveLine(
  progress: FixtureScheduleMfrEnrichProgress,
  pipelineStep: string | null | undefined
): string {
  const activeTag = progress.activeTag?.trim() || null;

  if (pipelineStep?.startsWith("mfr:brands:")) {
    return "Resolving manufacturer websites";
  }

  const init = parseMfrEnrichInitStep(pipelineStep ?? "");
  if (init) {
    return `Verifying ${init.total} fixtures on OEM sites`;
  }

  const brandSite = /^mfr:brand_site:([^:]+)/.exec(pipelineStep ?? "");
  if (brandSite) {
    return `Finding site · ${brandSite[1]!.replace(/_/g, " ")}`;
  }

  const brandEnrich = /^mfr:brand_enrich:([^:]+)/.exec(pipelineStep ?? "");
  if (brandEnrich) {
    return `Batch lookup · ${brandEnrich[1]!.replace(/_/g, " ")}`;
  }

  const parsed = parseMfrEnrichStep(pipelineStep);
  if (activeTag && parsed?.tag === activeTag && parsed.kind) {
    return `${MFR_VERB[parsed.kind] ?? "Working"} · ${activeTag}`;
  }

  if (activeTag) {
    const raw = formatExtractionStepLabel(pipelineStep);
    if (raw) {
      const verb = raw
        .replace(/\s+for\s+[A-Z0-9-]+.*$/i, "")
        .replace(/\s*\(\d+\s+of\s+\d+\)\s*$/i, "")
        .trim();
      return `${verb} · ${activeTag}`;
    }
    return activeTag;
  }

  return formatExtractionStepLabel(pipelineStep) ?? "Starting manufacturer lookup…";
}

export function ManufacturerEnrichmentProgressPanel({
  progress,
  pipelineStep,
  onStop,
  aborting,
}: {
  progress: FixtureScheduleMfrEnrichProgress;
  pipelineStep: string | null | undefined;
  onStop?: () => void;
  aborting?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const completed = countMfrEnrichCompleted(progress);
  const overall = overallMfrEnrichPercent(progress);
  const stats = computeStats(progress);
  const activeLine = conciseActiveLine(progress, pipelineStep);
  const detailSteps = useMemo(
    () => buildMfrDetailSteps(progress, pipelineStep),
    [progress, pipelineStep]
  );

  const summaryParts: string[] = [];
  if (stats.verified > 0) summaryParts.push(`${stats.verified} verified`);
  if (stats.failed > 0) summaryParts.push(`${stats.failed} failed`);
  if (stats.waiting > 0) summaryParts.push(`${stats.waiting} queued`);

  return (
    <ExpandableProgressCard
      ariaLabel="Manufacturer lookup progress"
      ariaBusy
      expanded={expanded}
      onToggle={() => setExpanded((v) => !v)}
      toggleLabel="manufacturer lookup"
      summary={
        <div className="flex min-w-0 items-center gap-2">
          <Loader2Icon
            className="size-3.5 shrink-0 animate-spin text-muted-foreground"
            aria-hidden
          />
          <ThinkingActiveText className="min-w-0 truncate text-sm leading-snug">
            {activeLine}
          </ThinkingActiveText>
        </div>
      }
      trailing={
        <div className="flex shrink-0 items-center gap-2">
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {completed}/{progress.total}
          </span>
          {onStop ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
              disabled={aborting}
              onClick={onStop}
              aria-label={aborting ? "Stopping extraction" : "Stop extraction"}
            >
              {aborting ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <SquareIcon className="size-3.5" />
              )}
            </Button>
          ) : null}
        </div>
      }
      progress={overall}
      footer={
        summaryParts.length > 0 ? (
          <p className="text-[11px] text-muted-foreground">{summaryParts.join(" · ")}</p>
        ) : null
      }
      detailSteps={detailSteps}
    />
  );
}
