"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  CheckIcon,
  ChevronRightIcon,
  Loader2Icon,
  SquareIcon,
  XIcon,
} from "lucide-react";

import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type {
  ExtractionThinkingStep,
  ExtractionThinkingStepState,
} from "@/schemas/fixtureSchedule";

const THINKING_STYLES = `
  @keyframes thinking-shimmer {
    from { background-position: 0% 50%; }
    to { background-position: 100% 50%; }
  }
  .thinking-active-text {
    background-size: 220% 100%;
    animation: thinking-shimmer 900ms ease-in-out infinite alternate;
  }
`;

function findActiveFocus(steps: ExtractionThinkingStep[]): {
  phase: ExtractionThinkingStep;
  leaf: ExtractionThinkingStep;
} | null {
  for (const step of steps) {
    if (step.children?.length) {
      const activeChild = step.children.find((c) => c.state === "active");
      if (activeChild) {
        return { phase: step, leaf: activeChild };
      }
      const nested = findActiveFocus(step.children);
      if (nested) return nested;
    }
    if (step.state === "active") {
      return { phase: step, leaf: step };
    }
  }
  return null;
}

function countRootProgress(steps: ExtractionThinkingStep[]): {
  done: number;
  total: number;
  errored: boolean;
} {
  const total = steps.length;
  const done = steps.filter((s) => s.state === "done").length;
  const errored = steps.some((s) => s.state === "error");
  return { done, total, errored };
}

function focusDetail(focus: { phase: ExtractionThinkingStep; leaf: ExtractionThinkingStep }): string {
  if (focus.leaf.id !== focus.phase.id) {
    return focus.leaf.detail?.trim() || focus.leaf.label;
  }

  const activeChild = focus.phase.children?.find((c) => c.state === "active");
  if (activeChild) {
    return activeChild.detail?.trim() || activeChild.label;
  }

  if (focus.phase.detail?.trim()) {
    return focus.phase.detail.trim();
  }

  return focus.leaf.detail?.trim() || focus.phase.label;
}

function StepStatusIcon({ state }: { state: ExtractionThinkingStepState }) {
  if (state === "done") {
    return <CheckIcon className="mt-0.5 size-3 shrink-0 text-emerald-600 dark:text-emerald-500" aria-hidden />;
  }
  if (state === "active") {
    return <Loader2Icon className="mt-0.5 size-3 shrink-0 animate-spin text-primary" aria-hidden />;
  }
  if (state === "error") {
    return <XIcon className="mt-0.5 size-3 shrink-0 text-destructive" aria-hidden />;
  }
  return (
    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/30" aria-hidden />
  );
}

export function ThinkingStepTree({
  steps,
  depth = 0,
}: {
  steps: ExtractionThinkingStep[];
  depth?: number;
}) {
  if (steps.length === 0) return null;

  return (
    <ul
      className={cn(
        "space-y-1.5",
        depth > 0 && "ml-2.5 border-l border-border/40 pl-2.5"
      )}
    >
      {steps.map((step) => (
        <li key={step.id}>
          <div
            className={cn(
              "flex items-start gap-2",
              step.dimmed && "opacity-45"
            )}
          >
            <StepStatusIcon state={step.state} />
            <div className="min-w-0 flex-1">
              <p
                className={cn(
                  "text-xs leading-snug",
                  step.state === "active"
                    ? "font-medium text-foreground"
                    : step.state === "error"
                      ? "text-destructive"
                      : "text-muted-foreground"
                )}
              >
                {step.label}
              </p>
              {step.detail?.trim() ? (
                <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground/90">
                  {step.detail.trim()}
                </p>
              ) : null}
            </div>
          </div>
          {step.children?.length && !step.collapsed ? (
            <ThinkingStepTree steps={step.children} depth={depth + 1} />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function ExpandToggle({
  expanded,
  onToggle,
  label,
}: {
  expanded: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      aria-label={expanded ? `Hide ${label} steps` : `Show ${label} steps`}
      className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
    >
      <ChevronRightIcon
        className={cn("size-3.5 transition-transform duration-200", expanded && "rotate-90")}
        aria-hidden
      />
    </button>
  );
}

export function ExpandableProgressCard({
  ariaLabel,
  ariaBusy,
  expanded,
  onToggle,
  toggleLabel,
  summary,
  trailing,
  progress,
  footer,
  detailSteps,
}: {
  ariaLabel: string;
  ariaBusy?: boolean;
  expanded: boolean;
  onToggle: () => void;
  toggleLabel: string;
  summary: ReactNode;
  trailing?: ReactNode;
  progress?: number;
  footer?: ReactNode;
  detailSteps: ExtractionThinkingStep[];
}) {
  return (
    <div
      className="rounded-lg border border-border/40 bg-card/40 px-4 py-3"
      aria-live="polite"
      aria-busy={ariaBusy}
      aria-label={ariaLabel}
    >
      <div className="flex items-center gap-1">
        <ExpandToggle expanded={expanded} onToggle={onToggle} label={toggleLabel} />
        <div className="min-w-0 flex-1">{summary}</div>
        {trailing}
      </div>

      {typeof progress === "number" ? (
        <Progress value={progress} className="mt-2.5 h-1" />
      ) : null}

      {footer ? <div className="mt-2">{footer}</div> : null}

      {expanded && detailSteps.length > 0 ? (
        <div className="mt-3 max-h-52 overflow-y-auto border-t border-border/30 pt-3 [scrollbar-width:thin]">
          <ThinkingStepTree steps={detailSteps} />
        </div>
      ) : null}
    </div>
  );
}

/** Animated gradient label for in-flight agent work. */
export function ThinkingActiveText({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <>
      <style>{THINKING_STYLES}</style>
      <span
        className={cn(
          "thinking-active-text bg-gradient-to-r from-muted-foreground/55 via-foreground to-muted-foreground/55 bg-clip-text font-medium text-transparent",
          className
        )}
      >
        {children}
      </span>
    </>
  );
}

export function ThinkingProgressPanel({
  steps,
  ariaLabel = "Progress",
  completeMessage = "Complete",
  runComplete = false,
  onStop,
  aborting,
}: {
  steps: ExtractionThinkingStep[];
  ariaLabel?: string;
  completeMessage?: string;
  runComplete?: boolean;
  onStop?: () => void;
  aborting?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const { done, total, errored } = useMemo(() => countRootProgress(steps), [steps]);
  const focus = useMemo(() => findActiveFocus(steps), [steps]);
  const allPhasesDone = total > 0 && done === total && !errored;
  const allDone = allPhasesDone && runComplete;
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  const detail = focus ? focusDetail(focus) : "";
  const activeLine = allPhasesDone && !runComplete
    ? "Finalizing preview…"
    : detail || focus?.phase.label || "Starting…";

  if (allPhasesDone && !runComplete) {
    return (
      <ExpandableProgressCard
        ariaLabel={ariaLabel}
        ariaBusy
        expanded={expanded}
        onToggle={() => setExpanded((v) => !v)}
        toggleLabel="extraction"
        summary={
          <ThinkingActiveText className="min-w-0 truncate text-sm leading-snug">
            {activeLine}
          </ThinkingActiveText>
        }
        trailing={
          <div className="flex shrink-0 items-center gap-2">
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {percent}%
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
        progress={percent}
        detailSteps={steps}
      />
    );
  }

  if (allDone) {
    return (
      <div
        className="rounded-lg border border-border/40 bg-card/40 px-4 py-3"
        aria-live="polite"
        aria-label={ariaLabel}
      >
        <div className="flex items-center gap-1">
          <ExpandToggle
            expanded={expanded}
            onToggle={() => setExpanded((v) => !v)}
            label="extraction"
          />
          <p className="flex min-w-0 flex-1 items-center gap-2 text-sm text-muted-foreground">
            <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden />
            {completeMessage}
          </p>
        </div>
        {expanded ? (
          <div className="mt-3 max-h-52 overflow-y-auto border-t border-border/30 pt-3 [scrollbar-width:thin]">
            <ThinkingStepTree steps={steps} />
          </div>
        ) : null}
      </div>
    );
  }

  if (errored) {
    return (
      <div
        className="rounded-lg border border-border/40 bg-card/40 px-4 py-3"
        aria-live="polite"
        aria-label={ariaLabel}
      >
        <p className="text-sm text-destructive">Step failed — retry or check the run log.</p>
      </div>
    );
  }

  return (
    <ExpandableProgressCard
      ariaLabel={ariaLabel}
      ariaBusy
      expanded={expanded}
      onToggle={() => setExpanded((v) => !v)}
      toggleLabel="extraction"
      summary={
        <ThinkingActiveText className="min-w-0 truncate text-sm leading-snug">
          {activeLine}
        </ThinkingActiveText>
      }
      trailing={
        <div className="flex shrink-0 items-center gap-2">
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {percent}%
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
      progress={percent}
      footer={
        <p className="text-[11px] text-muted-foreground">
          Phase {Math.min(done + 1, total)} of {total}
        </p>
      }
      detailSteps={steps}
    />
  );
}
