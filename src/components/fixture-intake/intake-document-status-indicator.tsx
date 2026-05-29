"use client";

import { Loader2Icon } from "lucide-react";

import type { IntakeDocument } from "@/lib/fixture-intake/types";
import { cn } from "@/lib/utils";

export function IntakeDocumentStatusIndicator({
  document,
  fixtureCount,
  isAgentRunning,
  className,
}: {
  document: IntakeDocument | null | undefined;
  fixtureCount: number;
  isAgentRunning: boolean;
  className?: string;
}) {
  if (isAgentRunning) {
    return (
      <span
        className={cn("flex size-2 shrink-0 items-center justify-center", className)}
        aria-label="Agent running"
        title="Agent running"
      >
        <Loader2Icon className="!size-2 animate-spin text-muted-foreground" />
      </span>
    );
  }

  if (!document) {
    return (
      <span
        aria-label="processing"
        title="processing"
        className={cn("size-2 shrink-0 rounded-full bg-amber-500", className)}
      />
    );
  }

  const status =
    document.status === "extracted" && fixtureCount > 0
      ? "complete"
      : document.status === "failed"
        ? "failed"
        : document.status === "extracted"
          ? "empty"
          : "processing";
  const color =
    status === "complete"
      ? "bg-emerald-600"
      : status === "failed"
        ? "bg-destructive"
        : status === "empty"
          ? "bg-muted-foreground"
          : "bg-amber-500";

  return (
    <span
      aria-label={status}
      title={status}
      className={cn("size-2 shrink-0 rounded-full", color, className)}
    />
  );
}
