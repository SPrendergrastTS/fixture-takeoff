/**
 * Procurement metrics — in-memory with optional DB persistence for router feedback.
 */

import {
  getFixtureAgentMemoryPayloadJson,
  upsertFixtureAgentMemoryPayloadJson,
} from "@/lib/repos/fixtureAgentMemory.repo";
import type { ManufacturerNavigationStrategy } from "@/schemas/manufacturerSiteProfile";
import type { ProcurementAction } from "@/schemas/procurementAgent";

export const PROCUREMENT_METRICS_ROW_ID = "procurement_metrics_v1";

export type ProcurementMetricEntry = {
  domain: string;
  strategy: ManufacturerNavigationStrategy;
  verified: boolean;
  actions: ProcurementAction[];
  durationMs: number;
  recordedAt: string;
};

export type ProcurementDomainSummary = {
  attempts: number;
  verified: number;
  avgDurationMs: number;
  bestStrategy?: ManufacturerNavigationStrategy;
  bestStrategyVerifiedRate?: number;
};

const MAX_ENTRIES = 500;
const entries: ProcurementMetricEntry[] = [];
let persistTimer: ReturnType<typeof setTimeout> | null = null;

export function recordProcurementMetric(entry: Omit<ProcurementMetricEntry, "recordedAt">): void {
  entries.push({ ...entry, recordedAt: new Date().toISOString() });
  if (entries.length > MAX_ENTRIES) entries.shift();
  schedulePersistProcurementMetrics();
}

function schedulePersistProcurementMetrics(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void persistProcurementMetrics();
  }, 250);
}

export function getProcurementMetrics(): readonly ProcurementMetricEntry[] {
  return entries;
}

export function summarizeProcurementMetricsByDomain(): Record<string, ProcurementDomainSummary> {
  const byDomain: Record<
    string,
    {
      attempts: number;
      verified: number;
      totalMs: number;
      byStrategy: Record<string, { attempts: number; verified: number }>;
    }
  > = {};
  for (const e of entries) {
    const bucket = byDomain[e.domain] ?? {
      attempts: 0,
      verified: 0,
      totalMs: 0,
      byStrategy: {},
    };
    bucket.attempts++;
    if (e.verified) bucket.verified++;
    bucket.totalMs += e.durationMs;
    const strat = bucket.byStrategy[e.strategy] ?? { attempts: 0, verified: 0 };
    strat.attempts++;
    if (e.verified) strat.verified++;
    bucket.byStrategy[e.strategy] = strat;
    byDomain[e.domain] = bucket;
  }
  const out: Record<string, ProcurementDomainSummary> = {};
  for (const [domain, b] of Object.entries(byDomain)) {
    let bestStrategy: ManufacturerNavigationStrategy | undefined;
    let bestRate = 0;
    for (const [strategy, stats] of Object.entries(b.byStrategy)) {
      if (stats.attempts < 2) continue;
      const rate = stats.verified / stats.attempts;
      if (rate > bestRate) {
        bestRate = rate;
        bestStrategy = strategy as ManufacturerNavigationStrategy;
      }
    }
    out[domain] = {
      attempts: b.attempts,
      verified: b.verified,
      avgDurationMs: b.attempts > 0 ? Math.round(b.totalMs / b.attempts) : 0,
      bestStrategy,
      bestStrategyVerifiedRate: bestStrategy ? bestRate : undefined,
    };
  }
  return out;
}

/** Pick a strategy from persisted metrics when we have enough domain history. */
export function recommendStrategyFromProcurementMetrics(
  domain: string,
  summaries: Record<string, ProcurementDomainSummary>
): ManufacturerNavigationStrategy | null {
  const norm = domain.replace(/^www\./, "").toLowerCase();
  const summary = summaries[norm] ?? summaries[domain];
  if (!summary?.bestStrategy || summary.bestStrategyVerifiedRate === undefined) {
    return null;
  }
  if (summary.bestStrategyVerifiedRate < 0.5) return null;
  return summary.bestStrategy;
}

export async function persistProcurementMetrics(): Promise<void> {
  const payload = JSON.stringify({
    version: 1,
    updatedAt: new Date().toISOString(),
    byDomain: summarizeProcurementMetricsByDomain(),
    recent: entries.slice(-120),
  });
  await upsertFixtureAgentMemoryPayloadJson(payload, PROCUREMENT_METRICS_ROW_ID);
}

export async function loadPersistedProcurementMetrics(): Promise<
  Record<string, ProcurementDomainSummary>
> {
  const raw = await getFixtureAgentMemoryPayloadJson(PROCUREMENT_METRICS_ROW_ID);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as { byDomain?: Record<string, ProcurementDomainSummary> };
    return parsed.byDomain ?? {};
  } catch {
    return {};
  }
}

export async function hydrateProcurementMetricsFromStorage(): Promise<void> {
  const raw = await getFixtureAgentMemoryPayloadJson(PROCUREMENT_METRICS_ROW_ID);
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as { recent?: ProcurementMetricEntry[] };
    if (!parsed.recent?.length) return;
    entries.length = 0;
    for (const entry of parsed.recent.slice(-MAX_ENTRIES)) {
      entries.push(entry);
    }
  } catch {
    /* ignore corrupt snapshot */
  }
}

export function resetProcurementMetricsForTests(): void {
  entries.length = 0;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
}
