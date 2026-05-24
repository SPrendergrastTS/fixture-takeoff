"use client";

import Link from "next/link";
import { ExternalLinkIcon, FileTextIcon, GlobeIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";
import { cn } from "@/lib/utils";

function safeExternalHref(url: string | null | undefined): string | null {
  const t = url?.trim();
  if (!t) return null;
  try {
    const u = new URL(t);
    if (u.protocol === "https:") return u.href;
  } catch {
    return null;
  }
  return null;
}

function hostLabel(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, "");
  } catch {
    return href;
  }
}

export function FixtureManufacturerDocLinkCell({
  kind,
  enrichment,
  tag,
  iconSize = "sm",
}: {
  kind: "product" | "spec";
  enrichment?: FixtureManufacturerEnrichment | null;
  tag?: string;
  /** sm = table row (16px icon); md = dialog title scale (20px icon). */
  iconSize?: "sm" | "md";
}) {
  const rawUrl =
    kind === "product" ? enrichment?.productPageUrl : enrichment?.specSheetUrl;
  const href = safeExternalHref(rawUrl ?? null);
  const label = kind === "product" ? "Product page" : "Spec sheet";
  const Icon = kind === "product" ? GlobeIcon : FileTextIcon;
  const aria = tag ? `${label} — ${tag}` : label;
  const iconClass = iconSize === "md" ? "size-5" : "size-4";
  const buttonSize = "icon" as const;

  if (!href) {
    return (
      <span
        className="inline-flex size-8 items-center justify-center text-muted-foreground/40"
        aria-label={`${aria} (not available)`}
        title={`No ${label.toLowerCase()}`}
      >
        <Icon className={iconClass} aria-hidden />
      </span>
    );
  }

  const activeStyles =
    kind === "product"
      ? "text-sky-600 hover:bg-sky-500/10 hover:text-sky-600 dark:text-sky-400"
      : "text-violet-600 hover:bg-violet-500/10 hover:text-violet-600 dark:text-violet-400";

  return (
    <TooltipProvider delay={300}>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size={buttonSize}
              nativeButton={false}
              className={cn("shrink-0", activeStyles)}
              render={
                <Link href={href} target="_blank" rel="noopener noreferrer" />
              }
              aria-label={`${aria} (${hostLabel(href)})`}
            />
          }
        >
          <Icon className={iconClass} />
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">
          <span className="flex items-center gap-1.5">
            {label}
            <ExternalLinkIcon className="size-3 shrink-0 opacity-70" aria-hidden />
          </span>
          <span className="mt-0.5 block truncate text-muted-foreground">
            {hostLabel(href)}
          </span>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
