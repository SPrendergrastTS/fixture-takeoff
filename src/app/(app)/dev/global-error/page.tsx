import Link from "next/link";

import {
  GlobalErrorDevPageShell,
  GlobalErrorDevReference,
} from "@/components/dev/global-error-dev-preview";
import { Button } from "@/components/ui/button";

/** TEMP dev page — delete when typography comparison is done. */
export default function DevGlobalErrorPage() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-dashed border-amber-500/40 bg-amber-50/40 px-4 py-2 dark:bg-amber-950/15 md:px-6">
        <p className="text-xs font-medium uppercase tracking-wide text-amber-800 dark:text-amber-300">
          Dev · DefaultGlobalError reference
        </p>
        <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/intake" />}>
          Back to workbench
        </Button>
      </div>
      <GlobalErrorDevPageShell>
        <GlobalErrorDevReference />
      </GlobalErrorDevPageShell>
    </div>
  );
}
