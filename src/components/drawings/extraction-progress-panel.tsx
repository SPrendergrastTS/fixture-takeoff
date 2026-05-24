"use client";

import * as React from "react";

import { ManufacturerEnrichmentProgressPanel } from "@/components/drawings/manufacturer-enrichment-progress-panel";
import { FixtureExtractionThinkingSteps } from "@/components/drawings/fixture-extraction-thinking-steps";
import { cn } from "@/lib/utils";
import { isMfrEnrichPipelineStep, type ExtractionThinkingStep, type FixtureScheduleMfrEnrichProgress } from "@/schemas/fixtureSchedule";

const COMPLETE_HOLD_MS = 600;
const FADE_OUT_MS = 350;

function useExtractionProgressDismiss(active: boolean, status: string) {
  const [visible, setVisible] = React.useState(active);
  const [fading, setFading] = React.useState(false);

  React.useEffect(() => {
    if (active) {
      setVisible(true);
      setFading(false);
      return;
    }

    if (status === "succeeded") {
      const hold = window.setTimeout(() => setFading(true), COMPLETE_HOLD_MS);
      return () => window.clearTimeout(hold);
    }

    setVisible(false);
    setFading(false);
  }, [active, status]);

  React.useEffect(() => {
    if (!fading) return;
    const hide = window.setTimeout(() => setVisible(false), FADE_OUT_MS);
    return () => window.clearTimeout(hide);
  }, [fading]);

  return { visible, fading };
}

export function ExtractionProgressPanel({
  active,
  status,
  thinkingSteps,
  mfrEnrich,
  pipelineStep,
  aborting,
  runComplete = false,
  onAbort,
}: {
  active: boolean;
  status: string;
  thinkingSteps: ExtractionThinkingStep[];
  mfrEnrich?: FixtureScheduleMfrEnrichProgress | null;
  pipelineStep?: string | null;
  aborting: boolean;
  runComplete?: boolean;
  onAbort: () => void;
}) {
  const { visible, fading } = useExtractionProgressDismiss(active, status);
  const succeeded = status === "succeeded";
  const showMfrProgress =
    Boolean(mfrEnrich?.tags.length) &&
    active &&
    isMfrEnrichPipelineStep(pipelineStep);

  if (!visible) return null;

  if (succeeded) {
    return (
      <p
        className={cn(
          "flex items-center gap-2 text-sm text-muted-foreground transition-opacity duration-300",
          fading && "opacity-0"
        )}
        aria-live="polite"
      >
        <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden />
        Schedule ready for review
      </p>
    );
  }

  return (
    <div
      className={cn(
        "max-w-lg transition-opacity duration-300 ease-out",
        fading && "pointer-events-none opacity-0"
      )}
    >
      {showMfrProgress && mfrEnrich ? (
        <ManufacturerEnrichmentProgressPanel
          progress={mfrEnrich}
          pipelineStep={pipelineStep}
          onStop={onAbort}
          aborting={aborting}
        />
      ) : (
        <FixtureExtractionThinkingSteps
          steps={thinkingSteps}
          runComplete={runComplete}
          onStop={active ? onAbort : undefined}
          aborting={aborting}
        />
      )}
    </div>
  );
}
