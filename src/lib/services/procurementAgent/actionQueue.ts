/**
 * Dynamic procurement action ordering — promote cheap navigation before AI search
 * when batch context (sitemap, URL templates) is ready.
 */

import type { BrandBatchContext } from "@/lib/services/procurementAgent/batchSetup";
import type { ManufacturerNavigationStrategy } from "@/schemas/manufacturerSiteProfile";
import {
  STRATEGY_ACTION_PRIORITIES,
  type ProcurementAction,
} from "@/schemas/procurementAgent";

const CHEAP_NAV_ACTIONS: readonly ProcurementAction[] = [
  "sitemap_lookup",
  "peer_url_template",
  "deterministic_search",
];

function hasCheapBatchContext(batchContext: BrandBatchContext | null | undefined): boolean {
  if (!batchContext) return false;
  return (
    batchContext.sitemapReady ||
    Boolean(batchContext.productUrlTemplate) ||
    Boolean(batchContext.specUrlTemplate)
  );
}

/** Build action queue with cheap navigation promoted when batch index is warm. */
export function buildProcurementActionQueue(input: {
  strategy: ManufacturerNavigationStrategy;
  batchContext?: BrandBatchContext | null;
}): ProcurementAction[] {
  const base = [
    ...(STRATEGY_ACTION_PRIORITIES[input.strategy] ?? STRATEGY_ACTION_PRIORITIES.search_first),
  ];

  if (!hasCheapBatchContext(input.batchContext)) {
    return base;
  }

  const cheapPresent = CHEAP_NAV_ACTIONS.filter((action) => {
    if (action === "sitemap_lookup") {
      return (
        input.batchContext!.sitemapReady || Boolean(input.batchContext!.sitemapPromise)
      );
    }
    if (action === "peer_url_template") {
      return (
        Boolean(input.batchContext!.productUrlTemplate) ||
        Boolean(input.batchContext!.specUrlTemplate)
      );
    }
    return true;
  });

  const remainder = base.filter((action) => !cheapPresent.includes(action));
  const merged = [...cheapPresent, ...remainder];

  const seen = new Set<ProcurementAction>();
  return merged.filter((action) => {
    if (seen.has(action)) return false;
    seen.add(action);
    return true;
  });
}
