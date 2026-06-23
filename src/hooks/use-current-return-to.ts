"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";

export function useCurrentReturnTo(): string {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const query = searchParams.toString();

  return React.useMemo(
    () => (query ? `${pathname}?${query}` : pathname),
    [pathname, query]
  );
}
