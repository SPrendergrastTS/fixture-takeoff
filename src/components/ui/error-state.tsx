"use client";

import * as React from "react";
import { TriangleAlertIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
      <Alert
        role="alert"
        variant={isDestructive ? "destructive" : "default"}
        className={cn(
          "flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between",
          className
        )}
      >
        <div className="flex min-w-0 flex-1 gap-3">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0">
            <AlertTitle>{title}</AlertTitle>
            {description ? <AlertDescription>{description}</AlertDescription> : null}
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
      </Alert>
    );
  }

  if (isPage) {
    return (
      <div
        role="alert"
        className={cn(
          "flex w-full max-w-sm flex-col gap-5 rounded-lg border bg-card px-7 py-8 text-card-foreground",
          className
        )}
      >
        <TriangleAlertIcon className="size-10 shrink-0" aria-hidden />
        <div className="space-y-2">
          <h2 className="text-2xl font-medium leading-tight tracking-tight">{title}</h2>
          {description ? (
            <p className="text-base text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {resolvedActions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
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
    <Alert
      role="alert"
      variant={tone === "destructive" ? "destructive" : "default"}
      className={cn("max-w-none px-0 py-0", className)}
    >
      <TriangleAlertIcon className="mb-2 size-4" aria-hidden />
      <AlertTitle>{title}</AlertTitle>
      {description ? <AlertDescription>{description}</AlertDescription> : null}
      {resolvedActions.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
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
    </Alert>
  );
}

export function ErrorStatePage(props: Omit<ErrorStateProps, "variant">) {
  return (
    <div className="flex min-h-[min(100dvh,640px)] flex-1 items-center justify-center p-6">
      <ErrorState {...props} variant="page" />
    </div>
  );
}
