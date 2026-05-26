"use client";

import { ErrorState } from "@/components/ui/error-state";

/** TEMP dev helper — delete when typography comparison is done. */
export function GlobalErrorDevReference() {
  return (
    <ErrorState
      actions={[
        { label: "Reload", onClick: () => window.location.reload(), variant: "default" },
        { label: "Back", onClick: () => window.history.back(), variant: "outline" },
      ]}
    />
  );
}

/** Same centering shell as `global-error.tsx`. */
export function GlobalErrorDevPageShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[min(100dvh,640px)] flex-1 items-center justify-center p-6">
      {children}
    </div>
  );
}
