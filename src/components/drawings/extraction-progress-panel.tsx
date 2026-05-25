"use client";

import * as React from "react";

import { ManufacturerEnrichmentProgressPanel } from "@/components/drawings/manufacturer-enrichment-progress-panel";
import { FixtureExtractionThinkingSteps } from "@/components/drawings/fixture-extraction-thinking-steps";
import { cn } from "@/lib/utils";
import { isMfrEnrichPipelineStep, isExtractionThinkingComplete, type ExtractionThinkingStep, type FixtureScheduleMfrEnrichProgress } from "@/schemas/fixtureSchedule";

const COMPLETE_HOLD_MS = 600;
const FADE_OUT_MS = 350;

function useExtractionProgressDismiss(
  active: boolean,
  status: string,
  resultsReady: boolean,
  persistAfterComplete = false
) {
  const [visible, setVisible] = React.useState(active || !resultsReady);
  const [fading, setFading] = React.useState(false);

  React.useEffect(() => {
    if (!resultsReady && (active || status === "queued" || status === "running")) {
      setVisible(true);
      setFading(false);
      return;
    }

    if (resultsReady) {
      if (persistAfterComplete) {
        setVisible(true);
        setFading(false);
        return;
      }
      const hold = window.setTimeout(() => setFading(true), COMPLETE_HOLD_MS);
      return () => window.clearTimeout(hold);
    }

    setVisible(false);
    setFading(false);
  }, [active, resultsReady, status]);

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
  leanPipelineActive = false,
  pipelineStep,
  aborting,
  runComplete = false,
  resultsReady = false,
  onAbort,
}: {
  active: boolean;
  status: string;
  thinkingSteps: ExtractionThinkingStep[];
  mfrEnrich?: FixtureScheduleMfrEnrichProgress | null;
  leanPipelineActive?: boolean;
  pipelineStep?: string | null;
  aborting: boolean;
  runComplete?: boolean;
  resultsReady?: boolean;
  onAbort: () => void;
}) {
  const phasesComplete = isExtractionThinkingComplete(thinkingSteps, status);
  const { visible, fading } = useExtractionProgressDismiss(
    active,
    status,
    resultsReady,
    leanPipelineActive
  );
  const succeeded = status === "succeeded";
  const showMfrProgress =
    Boolean(mfrEnrich?.tags.length) &&
    active &&
    !phasesComplete &&
    isMfrEnrichPipelineStep(pipelineStep);

  if (!visible) return null;

  if (succeeded) {
    if (leanPipelineActive) {
      return (
        <div
          className={cn(
            "max-w-2xl transition-opacity duration-300 ease-out",
            fading && "pointer-events-none opacity-0"
          )}
        >
          <FixtureExtractionThinkingSteps
            steps={thinkingSteps.map((step) => ({
              ...step,
              state: step.state === "error" ? "error" : ("done" as const),
              children: step.children?.map((child) => ({
                ...child,
                state: child.state === "error" ? "error" : ("done" as const),
              })),
            }))}
            runComplete
            showAllSteps
            ariaLabel="Agent run summary"
            completeMessage="Intake and spec search complete"
            defaultExpanded={false}
          />
        </div>
      );
    }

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
        "transition-opacity duration-300 ease-out",
        leanPipelineActive ? "max-w-2xl" : "max-w-lg",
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
          showAllSteps={false}
          ariaLabel={leanPipelineActive ? "Agent progress" : "Extraction progress"}
          completeMessage={
            leanPipelineActive ? "Intake and spec search complete" : "Schedule ready for review"
          }
          defaultExpanded={leanPipelineActive && active}
        />
      )}
    </div>
  );
}
