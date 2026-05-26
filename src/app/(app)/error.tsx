"use client";

import { ErrorStatePage } from "@/components/ui/error-state";

export default function AppError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ErrorStatePage
      actions={[
        { label: "Reload", onClick: reset, variant: "default" },
        { label: "Back", onClick: () => window.history.back(), variant: "outline" },
      ]}
    />
  );
}
