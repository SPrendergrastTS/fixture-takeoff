"use client";

import * as React from "react";
import { TriangleAlertIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type ErrorStateAction = {
  label: string;
  onClick?: () => void;
  variant?: "default" | "outline";
};

export type ErrorStateProps = {
  title?: string;
  description?: string;
  actions?: ErrorStateAction[];
  className?: string;
  /** Page-level layout (Next.js DefaultGlobalError style). */
  variant?: "page" | "inline" | "banner";
  /** Banner tone when `variant="banner"`. */
  tone?: "warning" | "destructive";
};

const DEFAULT_TITLE = "This page couldn't load";
const DEFAULT_DESCRIPTION = "Reload to try again, or go back.";

function defaultPageActions(): ErrorStateAction[] {
  return [
    { label: "Reload", onClick: () => window.location.reload(), variant: "default" },
    { label: "Back", onClick: () => window.history.back(), variant: "outline" },
  ];
}

export function ErrorState({
  title = DEFAULT_TITLE,
  description = DEFAULT_DESCRIPTION,
  actions,
  className,
  variant = "page",
  tone = "warning",
}: ErrorStateProps) {
  const isPage = variant === "page";
  const isBanner = variant === "banner";
  const resolvedActions =
    actions === undefined ? (isPage ? defaultPageActions() : []) : actions;

  if (isBanner) {
    const isDestructive = tone === "destructive";

    return (
      <div
        role="alert"
        className={cn(
          "flex flex-col gap-3 rounded-lg border px-4 py-3 sm:flex-row sm:items-start sm:justify-between",
          isDestructive
            ? "border-destructive/30 bg-destructive/5 dark:bg-destructive/10"
            : "border-amber-500/35 bg-amber-50/70 dark:border-amber-500/25 dark:bg-amber-950/20",
          className
        )}
      >
        <div className="flex min-w-0 flex-1 gap-3">
          <TriangleAlertIcon
            className={cn(
              "mt-0.5 size-4 shrink-0",
              isDestructive ? "text-destructive" : "text-amber-800 dark:text-amber-300"
            )}
            aria-hidden
          />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold tracking-tight text-foreground">{title}</h2>
            {description ? (
              <p className="mt-1 text-sm leading-relaxed text-foreground/90">{description}</p>
            ) : null}
          </div>
        </div>
        {resolvedActions.length > 0 ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2 sm:pt-0.5">
            {resolvedActions.map((action) => (
              <Button
                key={action.label}
                type="button"
                variant={action.variant ?? "default"}
                onClick={action.onClick}
              >
                {action.label}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      role="alert"
      className={cn(
        "text-left",
        isPage && "-mt-8 max-w-[325px] px-7 py-8",
        !isPage && "max-w-none px-0 py-0",
        className
      )}
    >
      <TriangleAlertIcon
        className={cn("text-foreground", isPage ? "mb-6 size-5" : "mb-2 size-4")}
        aria-hidden
      />
      <h2
        className={cn(
          "text-foreground",
          isPage
            ? "text-2xl font-medium leading-8 tracking-tight"
            : "text-sm font-semibold tracking-tight"
        )}
      >
        {title}
      </h2>
      {description ? (
        <p
          className={cn(
            "text-foreground/90",
            isPage ? "mb-5 text-sm font-normal leading-[21px]" : "mt-1 text-sm leading-relaxed"
          )}
        >
          {description}
        </p>
      ) : null}
      {resolvedActions.length > 0 ? (
        <div className={cn("flex flex-wrap items-center gap-2", !isPage && "mt-3")}>
          {resolvedActions.map((action) => (
            <Button
              key={action.label}
              type="button"
              variant={action.variant ?? "default"}
              onClick={action.onClick}
            >
              {action.label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function ErrorStatePage(props: Omit<ErrorStateProps, "variant">) {
  return (
    <div className="flex min-h-[min(100dvh,640px)] flex-1 items-center justify-center p-6">
      <ErrorState {...props} variant="page" />
    </div>
  );
}
