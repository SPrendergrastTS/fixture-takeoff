"use client";

import { CircleCheckIcon, CircleHelpIcon } from "lucide-react";

import { formatGuideColumnPlaceholder } from "@/lib/services/fixtureManufacturerOrderCodeGuide.service";
import type { OrderCodeGuideBreakdown } from "@/lib/services/fixtureManufacturerOrderCodeGuide.service";
import { cn } from "@/lib/utils";

function displayCell(value: string): string {
  return value.trim() || "—";
}

export function shouldShowOrderCodeGuide(
  breakdown: OrderCodeGuideBreakdown | null | undefined
): breakdown is OrderCodeGuideBreakdown {
  if (!breakdown || breakdown.rows.length === 0) return false;
  return breakdown.fromPersistedProof || (breakdown.completeness ?? 0) > 0;
}

export function ManufacturerOrderCodeGuide({
  breakdown,
  compact = false,
}: {
  breakdown: OrderCodeGuideBreakdown | null;
  compact?: boolean;
}) {
  if (!shouldShowOrderCodeGuide(breakdown)) return null;

  const pct =
    breakdown.completeness != null ? Math.round(breakdown.completeness * 100) : null;

  return (
    <div
      className={cn(
        "rounded-md border border-border/70 bg-muted/20",
        compact ? "px-3 py-2.5" : "px-3 py-3"
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Order code
        </p>
        {pct != null ? (
          <p className="text-[11px] text-muted-foreground">
            {pct}% confirmed
            {breakdown.unknownCount > 0 ? ` · ${breakdown.unknownCount} open` : ""}
          </p>
        ) : null}
      </div>

      <div className="mt-2 overflow-x-auto rounded border border-border/60">
        <table className="w-full min-w-[28rem] text-left text-xs">
          <thead>
            <tr className="border-b border-border/60 bg-background/40">
              <th className="px-2 py-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Spec sheet key
              </th>
              <th className="px-2 py-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Schedule value
              </th>
              <th className="px-2 py-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Spec sheet value
              </th>
            </tr>
          </thead>
          <tbody>
            {breakdown.rows.map((row) => (
              <tr
                key={row.guideKey}
                className={cn(
                  "border-b border-border/40 last:border-b-0",
                  row.isBlank && "opacity-80"
                )}
              >
                <td className="px-2 py-1.5 align-top text-muted-foreground">{row.guideKey}</td>
                <td
                  className={cn(
                    "px-2 py-1.5 align-top font-mono",
                    row.isBlank ? "text-muted-foreground/80" : "font-medium text-foreground"
                  )}
                >
                  {row.isBlank
                    ? formatGuideColumnPlaceholder(row.guideKey)
                    : displayCell(row.scheduleValue)}
                </td>
                <td className="px-2 py-1.5 align-top">
                  {row.isBlank ? (
                    <span className="font-mono text-muted-foreground/70">—</span>
                  ) : (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 font-mono",
                        row.status === "confirmed"
                          ? "text-emerald-800 dark:text-emerald-200"
                          : "text-amber-900 dark:text-amber-100"
                      )}
                      title={
                        row.status === "confirmed"
                          ? "Found on the OEM spec ordering guide"
                          : "Not confirmed on the OEM spec ordering guide"
                      }
                    >
                      {row.status === "confirmed" ? (
                        <CircleCheckIcon className="size-3 shrink-0" aria-hidden />
                      ) : (
                        <CircleHelpIcon className="size-3 shrink-0" aria-hidden />
                      )}
                      {displayCell(row.specValue)}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
