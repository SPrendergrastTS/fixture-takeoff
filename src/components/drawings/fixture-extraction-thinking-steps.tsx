"use client";

import { ThinkingProgressPanel } from "@/components/drawings/thinking-progress-panel";
import type { ExtractionThinkingStep } from "@/schemas/fixtureSchedule";

export function FixtureExtractionThinkingSteps({
  steps,
  showAllSteps = false,
  runComplete = false,
  onStop,
  aborting,
}: {
  steps: ExtractionThinkingStep[];
  /** Brief completion state — mark steps done for the progress panel. */
  showAllSteps?: boolean;
  runComplete?: boolean;
  onStop?: () => void;
  aborting?: boolean;
}) {
  const displaySteps = showAllSteps
    ? steps.map((s) => ({ ...s, state: "done" as const }))
    : steps;

  return (
    <ThinkingProgressPanel
      steps={displaySteps}
      runComplete={runComplete || showAllSteps}
      ariaLabel="Extraction progress"
      completeMessage="Schedule ready for review"
      onStop={onStop}
      aborting={aborting}
    />
  );
}
