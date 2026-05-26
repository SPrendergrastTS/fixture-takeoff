"use client";

import * as React from "react";

import type { CanonicalScheduleField } from "@/schemas/fixture-intake-normalized";
import { cn } from "@/lib/utils";

export function CanonicalScheduleFields({
  fields,
  className,
}: {
  fields: CanonicalScheduleField[];
  className?: string;
}) {
  if (fields.length === 0) return null;

  return (
    <ul className={cn("space-y-1.5 rounded-md border bg-background p-2", className)}>
      {fields.map((field) => (
        <li key={`${field.key}-${field.value}`} className="text-xs">
          <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <span className="font-medium text-foreground">{field.label}</span>
            <span className="text-muted-foreground">·</span>
            <span className="break-words text-foreground/90">{field.value}</span>
            {field.source === "parsed" ? (
              <span className="rounded bg-sky-500/10 px-1 py-0.5 text-[10px] text-sky-800 dark:text-sky-200">
                parsed
              </span>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function RawExtractedFieldsCollapsible({
  children,
  itemCount,
}: {
  children: React.ReactNode;
  itemCount: number;
}) {
  const [open, setOpen] = React.useState(false);
  if (itemCount === 0) return null;

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
      >
        {open ? "Hide" : "Show"} raw extracted fields ({itemCount})
      </button>
      {open ? <div className="mt-2">{children}</div> : null}
    </div>
  );
}
