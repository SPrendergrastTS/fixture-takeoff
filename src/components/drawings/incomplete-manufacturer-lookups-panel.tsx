"use client";

import * as React from "react";
import { ChevronDownIcon } from "lucide-react";

import {
  listScheduleSpecGaps,
  listScheduleSpecGapsAfterFill,
} from "@/lib/services/fixtureScheduleManufacturerGaps";
import { verificationIssuesForEnrichment } from "@/lib/services/fixtureManufacturerVerificationIssues";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";
import {
  scheduleModelNumber,
  type FixtureScheduleLineDraft,
} from "@/schemas/fixtureSchedule";
import { cn } from "@/lib/utils";

const GAP_LABELS: Record<string, string> = {
  description: "Description",
  lampType: "Lamp",
  wattage: "Wattage",
  load: "Load",
  wattsPerFoot: "W/FT",
  voltage: "Voltage",
  mounting: "Mounting",
  dimming: "Dimming",
  colorTemp: "CCT",
  lumens: "Lm",
  driver: "Driver",
};

function statusLabel(status: FixtureManufacturerEnrichment["status"] | undefined): string {
  if (!status) return "Not looked up";
  switch (status) {
    case "verified":
      return "Verified";
    case "incomplete":
      return "Incomplete";
    case "low_confidence":
      return "Low confidence";
    case "reseller_blocked":
      return "Reseller blocked";
    case "not_found":
      return "Not found on OEM site";
    case "error":
      return "Lookup error";
    default:
      return status;
  }
}

export type IncompleteLookupRow = {
  tag: string;
  manufacturer: string | null;
  model: string | null;
  resolvedModel: string | null;
  productName: string | null;
  status: string;
  issues: string[];
  notes: string | null;
  remainingSpecGaps: string[];
};

export function buildIncompleteLookupRows(
  lines: readonly FixtureScheduleLineDraft[]
): IncompleteLookupRow[] {
  const rows: IncompleteLookupRow[] = [];

  for (const line of lines) {
    const enrichment = line.manufacturerEnrichment;
    const status = enrichment?.status;
    const hasUnknowns = (enrichment?.unknownConfigurationItems?.length ?? 0) > 0;
    if (status === "verified" && !hasUnknowns) continue;

    const model = scheduleModelNumber(line);
    const issues = enrichment
      ? verificationIssuesForEnrichment(enrichment, model ?? "")
      : [];
    const remainingGaps = enrichment
      ? listScheduleSpecGapsAfterFill(line, enrichment.filledFields)
      : listScheduleSpecGaps(line);

    const hasManufacturer = Boolean(line.manufacturer?.trim());
    if (!hasManufacturer && !enrichment) continue;

    if (!enrichment && hasManufacturer) {
      const hasSearchContext =
        Boolean(model) ||
        Boolean(line.productName?.trim()) ||
        Boolean(line.scheduleDescription?.trim()) ||
        Boolean(line.description?.trim());
      rows.push({
        tag: line.tag,
        manufacturer: line.manufacturer ?? null,
        model: model ?? null,
        resolvedModel: null,
        productName: line.productName ?? null,
        status: "Not looked up",
        issues: hasSearchContext
          ? ["Manufacturer lookup did not run or did not attach results to this row."]
          : [
              "Manufacturer lookup did not run or did not attach results to this row.",
              "Add a model #, product name, or schedule description so web search can run.",
            ],
        notes: null,
        remainingSpecGaps: remainingGaps.map((k) => GAP_LABELS[k] ?? k),
      });
      continue;
    }

    if (!enrichment) continue;

    rows.push({
      tag: line.tag,
      manufacturer: line.manufacturer ?? null,
      model: model ?? null,
      resolvedModel: enrichment.resolvedModel?.trim() || null,
      productName: line.productName ?? null,
      status: statusLabel(status),
      issues:
        issues.length > 0
          ? issues
          : enrichment.notes?.trim()
            ? []
            : ["Automatic lookup did not fully verify this fixture."],
      notes: enrichment.notes?.trim() || null,
      remainingSpecGaps: remainingGaps.map((k) => GAP_LABELS[k] ?? k),
    });
  }

  return rows;
}

function scrollToFixtureRow(tag: string) {
  const el = document.querySelector<HTMLElement>(`[data-fixture-tag="${CSS.escape(tag)}"]`);
  el?.scrollIntoView({ block: "center", behavior: "smooth" });
}

export function IncompleteManufacturerLookupsPanel({
  lines,
  className,
}: {
  lines: readonly FixtureScheduleLineDraft[];
  className?: string;
}) {
  const incomplete = React.useMemo(() => buildIncompleteLookupRows(lines), [lines]);
  const [open, setOpen] = React.useState(false);

  if (incomplete.length === 0) return null;

  return (
    <div
      className={cn(
        "flex h-fit shrink-0 flex-col rounded-lg border border-amber-500/40 bg-amber-500/5 text-sm text-amber-950 dark:text-amber-100",
        className
      )}
    >
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <div>
          <p className="font-medium">Manufacturer lookup follow-ups</p>
          <p className="mt-0.5 text-xs text-amber-900/80 dark:text-amber-100/80">
            {incomplete.length} fixture{incomplete.length === 1 ? "" : "s"} need review — unresolved
            catalog match, unconfirmed configuration, or missing specs.
          </p>
        </div>
        <ChevronDownIcon
          className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")}
          aria-hidden
        />
      </button>

      {open ? (
        <ul className="space-y-2 border-t border-amber-500/25 px-4 py-3">
          {incomplete.map((row) => (
            <li
              key={row.tag}
              className="rounded-md border border-amber-500/20 bg-background/60 px-3 py-2.5 dark:bg-background/40"
            >
              <button
                type="button"
                className="flex w-full min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-left"
                onClick={() => scrollToFixtureRow(row.tag)}
              >
                <span className="font-mono text-xs font-semibold">{row.tag}</span>
                <span className="text-xs text-muted-foreground">{row.status}</span>
              </button>
              <p className="mt-1 text-xs text-muted-foreground">
                {[row.manufacturer, row.productName, row.resolvedModel ?? row.model]
                  .filter(Boolean)
                  .join(" · ") || "No manufacturer / model on schedule"}
              </p>
              {row.notes && row.issues.length === 0 ? (
                <p className="mt-1.5 text-xs text-muted-foreground">{row.notes}</p>
              ) : null}
              {row.issues.length > 0 ? (
                <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                  {row.issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              ) : null}
              {row.remainingSpecGaps.length > 0 ? (
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Still empty: {row.remainingSpecGaps.join(", ")}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
