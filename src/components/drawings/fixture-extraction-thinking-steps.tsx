"use client";

import { ThinkingProgressPanel } from "@/components/drawings/thinking-progress-panel";
import type { ExtractionThinkingStep } from "@/schemas/fixtureSchedule";

export function FixtureExtractionThinkingSteps({
  steps,
  showAllSteps = false,
  runComplete = false,
  onStop,
  aborting,
  ariaLabel = "Extraction progress",
  completeMessage = "Schedule ready for review",
  defaultExpanded = false,
}: {
  steps: ExtractionThinkingStep[];
  /** Brief completion state — mark steps done for the progress panel. */
  showAllSteps?: boolean;
  runComplete?: boolean;
  onStop?: () => void;
  aborting?: boolean;
  ariaLabel?: string;
  completeMessage?: string;
  defaultExpanded?: boolean;
}) {
  const displaySteps = showAllSteps
    ? steps.map((s) => ({ ...s, state: "done" as const }))
    : steps;

  return (
    <ThinkingProgressPanel
      steps={displaySteps}
      runComplete={runComplete || showAllSteps}
      ariaLabel={ariaLabel}
      completeMessage={completeMessage}
      defaultExpanded={defaultExpanded}
      onStop={onStop}
      aborting={aborting}
    />
  );
}
