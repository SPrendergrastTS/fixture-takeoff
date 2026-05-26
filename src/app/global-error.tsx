"use client";

import "@/app/globals.css";

import { ErrorState } from "@/components/ui/error-state";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="bg-background text-foreground font-sans antialiased">
        <div className="flex min-h-screen items-center justify-center p-6">
          <ErrorState
            actions={[
              { label: "Reload", onClick: reset, variant: "default" },
              { label: "Back", onClick: () => window.history.back(), variant: "outline" },
            ]}
          />
        </div>
      </body>
    </html>
  );
}
