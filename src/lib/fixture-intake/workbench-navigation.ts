"use client";

import * as React from "react";

export type WorkbenchView = "files";

type WorkbenchNavigationOptions = {
  documentId?: string | null;
  view?: WorkbenchView | null;
  mode?: "push" | "replace";
};

const WORKBENCH_NAVIGATION_EVENT = "fixture-intake:workbench-navigation";

function currentSearchSnapshot(): string {
  if (typeof window === "undefined") return "";
  return window.location.search.replace(/^\?/, "");
}

function subscribeWorkbenchNavigation(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};

  window.addEventListener(WORKBENCH_NAVIGATION_EVENT, listener);
  window.addEventListener("popstate", listener);
  return () => {
    window.removeEventListener(WORKBENCH_NAVIGATION_EVENT, listener);
    window.removeEventListener("popstate", listener);
  };
}

export function useWorkbenchSearchParams(fallbackSearch = ""): URLSearchParams {
  const search = React.useSyncExternalStore(
    subscribeWorkbenchNavigation,
    currentSearchSnapshot,
    () => fallbackSearch
  );

  return React.useMemo(() => new URLSearchParams(search), [search]);
}

export function navigateWorkbench(options: WorkbenchNavigationOptions): void {
  if (typeof window === "undefined") return;

  const mode = options.mode ?? "push";
  const url = new URL(window.location.href);
  url.pathname = "/";
  url.hash = "";

  const documentId = options.documentId?.trim() || null;
  if (documentId) {
    url.searchParams.set("documentId", documentId);
  } else if (options.documentId !== undefined) {
    url.searchParams.delete("documentId");
  }

  if (options.view === "files" && (documentId || url.searchParams.get("documentId"))) {
    url.searchParams.set("view", "files");
  } else if (options.view !== undefined) {
    url.searchParams.delete("view");
  }

  const next = `${url.pathname}${url.search}`;
  const current = `${window.location.pathname}${window.location.search}`;
  if (next === current) return;

  if (mode === "replace") {
    window.history.replaceState(null, "", next);
    window.dispatchEvent(new Event(WORKBENCH_NAVIGATION_EVENT));
    return;
  }
  window.history.pushState(null, "", next);
  window.dispatchEvent(new Event(WORKBENCH_NAVIGATION_EVENT));
}
