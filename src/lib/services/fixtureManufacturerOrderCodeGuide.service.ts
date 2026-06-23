import {
  defaultOrderingGuideColumnsForSchedule,
  EVO_CONFIGURATION_GUIDE_COLUMNS,
} from "@/lib/services/fixtureManufacturerModelConfiguration.service";
import { isRejectedNonSpecDocumentUrl } from "@/lib/services/fixtureManufacturerWeb.service";
import { scheduleModelConfigTokens } from "@/lib/services/fixtureManufacturerWeb.service";
import {
  orderingGuideTokenFromUnknownItem,
  pruneUnknownConfigurationItems,
} from "@/lib/services/fixtureManufacturerUnknownConfigIssues";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";

export type OrderCodeGuideSegmentStatus = "confirmed" | "unknown";

export type OrderCodeGuideSegment = {
  token: string;
  status: OrderCodeGuideSegmentStatus;
};

export type OrderCodeGuideRow = {
  guideKey: string;
  scheduleValue: string;
  specValue: string;
  status: OrderCodeGuideSegmentStatus;
  /** True when the schedule row has no value for this guide column. */
  isBlank: boolean;
};

export type OrderCodeGuideBreakdown = {
  scheduleModel: string;
  segments: OrderCodeGuideSegment[];
  rows: OrderCodeGuideRow[];
  guideColumns: string[];
  /** Order code in spec-guide column order, with (Key) placeholders for missing segments. */
  finalizedModel: string;
  completeness: number | null;
  confirmedCount: number;
  unknownCount: number;
  fromPersistedProof: boolean;
};

/** Placeholder for a missing ordering-guide segment — e.g. (Color Temperature). */
export function formatGuideColumnPlaceholder(guideKey: string): string {
  return `(${guideKey.trim()})`;
}

/** True when the model includes (Guide Key) placeholders from finalized assembly. */
export function orderCodeHasGuidePlaceholders(model: string): boolean {
  return /\([A-Za-z][^)]{1,78}\)/.test(model.trim());
}

export function isEvoConfigurationGuideColumns(columns: readonly string[]): boolean {
  if (columns.length !== EVO_CONFIGURATION_GUIDE_COLUMNS.length) return false;
  return columns.every(
    (column, index) =>
      column.trim().toLowerCase() === EVO_CONFIGURATION_GUIDE_COLUMNS[index]!.toLowerCase()
  );
}

function segmentKey(token: string): string {
  return token.trim().toUpperCase();
}

/** Whether a schedule token belongs on a spec ordering-guide column. */
export function tokenMatchesGuideColumn(token: string, column: string): boolean {
  const t = token.trim().toUpperCase();
  const c = column.trim().toLowerCase();

  if (c === "series") {
    return /^(EVO|OPM4|OPM|BPRO\d|BPR\d|VENUS|MINI|P\d{1,2})$/.test(t);
  }
  if (c === "type") {
    return (
      /^[34689]WW$/.test(t) ||
      /^[34689]AR$/.test(t) ||
      /^\d{1,2}[A-Z]{1,3}$/.test(t) ||
      /^(LLP|MSL\d+|FLSH|LIN|REC|PSTD|PER|AWL|D1R|TMW|BTW|SCW)$/i.test(t)
    );
  }
  if (c.includes("color temp")) {
    return /^\d{2}\/?$/.test(t) || /^\d{2}K$/.test(t) || /^40K$|^35K$|^30K$|^27K$/i.test(t);
  }
  if (c.includes("nominal lumens")) {
    return /^\d+\/\d+$/.test(token.trim()) || /^\d{1,2}\/$/.test(token.trim()) || /^\d{2}$/.test(t);
  }
  if (c.includes("rated input") || c.includes("watt") || c.includes("power")) {
    return /^\d+(?:\.\d+)?\s*W$/.test(t) || /^\d+(?:\.\d+)?$/.test(t);
  }
  if (c.includes("aperture") || c.includes("trim")) {
    return /^(AR|PR|WR|WTR|GR|WT)$/.test(t);
  }
  if (c.includes("beam") || c.includes("optic")) {
    return /^\d{1,3}[A-Z]?D?$/.test(t);
  }
  if (c.includes("ip") || c.includes("ingress") || c.includes("environment")) {
    return /^(?:IP)?\d{2}$/.test(t);
  }
  if (c === "finish") {
    return /^(LS|LD|RAL\d{4}|\d{4})$/.test(t);
  }
  if (c.includes("catalog") || c.includes("part id")) {
    return /^\d{3}-\d{4}(?:_us)?$/i.test(t);
  }
  if (c.includes("light distribution")) {
    return /gobo|projector|symmetric|\[GP\]/i.test(t);
  }
  if (c.includes("dimming") || c.includes("control")) {
    return /^(0-10V|1-10V|DALI|DMX|TRIAC|FORWARDPHASE)$/i.test(t.replace(/\s+/g, ""));
  }
  if (c === "voltage") {
    return /^(MVOLT|120|277|347|480|UNV|120-277)$/.test(t);
  }
  if (c === "driver") {
    return /^(ECOS\d+|DMO\d*|ADC|DM\d+)$/i.test(t);
  }
  if (c === "options") {
    return /^(GZ\d+|ELR?|SF|RLR|NEPP|TRW|TRBL|SC|WTW|WT|X\d+B|SO|LO|R|PER|PLAN\d*|I\d+LMF|\d+LMF)$/i.test(
      t
    );
  }
  if (c === "length") {
    return /FT$/.test(t) || /^\d+(\.\d+)?'$/.test(t) || /^\d+(\.\d+)?FT$/i.test(t);
  }
  if (c === "size" || c.includes("dimension") || c.includes("diameter")) {
    return /^\d+(?:\.\d+)?(?:MM|CM|IN|")?$/.test(t);
  }
  if (c === "cri") {
    return /^\d{2,3}CRI$/.test(t) || /^80CRI$|^90CRI$|^70CRI$/.test(t);
  }
  if (c === "distribution" || c.includes("distribution")) {
    return /^(LLP|MSL\d+|FLSH|LIN|REC|PSTD|PER|AWL|SO|LO|R|ASYM|SYM|DIR|IND)$/i.test(t);
  }
  if (c === "mounting") {
    return /^(REC|SUSP|PEND|WALL|SEMI|FLUSH|SURF|TMW|BTW)$/i.test(t);
  }
  if (c === "source") {
    return /^LED/i.test(t);
  }

  return false;
}

function unknownTokensFromItems(
  scheduleModel: string,
  items: readonly string[] | undefined
): Set<string> {
  const out = new Set<string>();
  if (!items?.length) return out;

  const scheduleTokens = scheduleModelConfigTokens(scheduleModel);
  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const fromConfirm = orderingGuideTokenFromUnknownItem(trimmed);
    if (fromConfirm) {
      out.add(segmentKey(fromConfirm));
      continue;
    }

    for (const token of scheduleTokens) {
      if (trimmed.toUpperCase().includes(segmentKey(token))) {
        out.add(segmentKey(token));
      }
    }
  }
  return out;
}

function segmentStatus(
  token: string,
  input: {
    confirmedSet: Set<string>;
    unconfirmedSet: Set<string>;
    unknownFromItems: Set<string>;
    fromPersistedProof: boolean;
    completeness: number | null;
  }
): OrderCodeGuideSegmentStatus {
  const key = segmentKey(token);

  if (input.unconfirmedSet.has(key) || input.unknownFromItems.has(key)) {
    return "unknown";
  }

  if (input.confirmedSet.has(key)) {
    return "confirmed";
  }

  if (input.fromPersistedProof) {
    if (input.unconfirmedSet.has(key)) return "unknown";
    if (input.confirmedSet.has(key)) return "confirmed";
    if (input.unconfirmedSet.size > 0) return "confirmed";
    return (input.completeness ?? 0) >= 1 ? "confirmed" : "unknown";
  }

  if ((input.completeness ?? 0) >= 1) {
    return "confirmed";
  }

  if (input.unknownFromItems.has(key)) {
    return "unknown";
  }

  return "confirmed";
}

function resolveGuideColumns(
  scheduleModel: string,
  enrichment: FixtureManufacturerEnrichment
): string[] {
  const isEvoSchedule = /^EVO\b/i.test(scheduleModel.trim());

  if (enrichment.orderingGuideColumns?.length) {
    const persisted = [...enrichment.orderingGuideColumns];
    if (isEvoSchedule && !isEvoConfigurationGuideColumns(persisted)) {
      return [...EVO_CONFIGURATION_GUIDE_COLUMNS];
    }
    return persisted;
  }
  const defaults = defaultOrderingGuideColumnsForSchedule(scheduleModel);
  if (defaults.length > 0) return defaults;
  return scheduleModelConfigTokens(scheduleModel).map((_, index) =>
    index === 0 ? "Series" : `Segment ${index + 1}`
  );
}

function mapTokensToColumns(
  tokens: readonly string[],
  columns: readonly string[]
): Map<string, string[]> {
  const columnTokens = new Map<string, string[]>();
  for (const col of columns) columnTokens.set(col, []);

  const unmapped: string[] = [];
  for (const token of tokens) {
    let assigned = false;
    for (const col of columns) {
      if (tokenMatchesGuideColumn(token, col)) {
        columnTokens.get(col)!.push(token);
        assigned = true;
        break;
      }
    }
    if (!assigned) unmapped.push(token);
  }

  const optionsCol = columns.find((c) => c.toLowerCase() === "options");
  const skipUnmappedFallback = isEvoConfigurationGuideColumns(columns);
  for (const token of unmapped) {
    if (skipUnmappedFallback) continue;
    if (optionsCol) {
      columnTokens.get(optionsCol)!.push(token);
      continue;
    }
    const emptyCol = columns.find((c) => (columnTokens.get(c)?.length ?? 0) === 0);
    if (emptyCol) columnTokens.get(emptyCol)!.push(token);
  }

  return columnTokens;
}

function rowStatusForTokens(
  tokens: readonly string[],
  statusByToken: Map<string, OrderCodeGuideSegmentStatus>
): OrderCodeGuideSegmentStatus {
  if (tokens.length === 0) return "confirmed";
  const statuses = tokens.map((t) => statusByToken.get(t) ?? "unknown");
  if (statuses.every((s) => s === "confirmed")) return "confirmed";
  if (statuses.some((s) => s === "unknown")) return "unknown";
  return "confirmed";
}

function specValueForTokens(
  tokens: readonly string[],
  statusByToken: Map<string, OrderCodeGuideSegmentStatus>
): string {
  if (tokens.length === 0) return "";
  return tokens
    .map((token) => {
      const status = statusByToken.get(token) ?? "unknown";
      return status === "confirmed" ? token.trim() : "—";
    })
    .join(" ");
}

function buildGuideTableRows(
  columns: readonly string[],
  tokens: readonly string[],
  statusByToken: Map<string, OrderCodeGuideSegmentStatus>
): OrderCodeGuideRow[] {
  const columnTokens = mapTokensToColumns(tokens, columns);

  return columns.map((guideKey) => {
    const colTokens = columnTokens.get(guideKey) ?? [];
    const scheduleValue = colTokens.join(" ").trim();
    const isBlank = scheduleValue.length === 0;

    return {
      guideKey,
      scheduleValue,
      specValue: isBlank ? "" : specValueForTokens(colTokens, statusByToken),
      status: isBlank ? "confirmed" : rowStatusForTokens(colTokens, statusByToken),
      isBlank,
    };
  });
}

/** Assemble OEM catalog # in spec-guide column order; blank columns become (Key). */
export function assembleFinalizedOrderCodeFromGuide(
  breakdown: Pick<OrderCodeGuideBreakdown, "rows" | "scheduleModel">
): string {
  if (breakdown.rows.length === 0) return breakdown.scheduleModel.trim();
  return breakdown.rows
    .map((row) =>
      row.isBlank ? formatGuideColumnPlaceholder(row.guideKey) : row.scheduleValue.trim()
    )
    .join(" ")
    .trim();
}

/** Persist resolvedModel when guide columns define the OEM order-code shape. */
export function applyFinalizedOrderCodeFromGuide(
  base: FixtureManufacturerEnrichment,
  scheduleModel: string
): string | null {
  const breakdown = buildOrderCodeGuideBreakdown(scheduleModel, base);
  if (!breakdown || breakdown.guideColumns.length < 2) return null;

  const finalized = breakdown.finalizedModel;
  if (!finalized) return null;

  base.resolvedModel = finalized;

  if (orderCodeHasGuidePlaceholders(finalized)) {
    const note =
      "Finalized catalog # includes (guide key) placeholders for ordering-guide segments missing from the schedule.";
    base.modelResolutionNotes = [base.modelResolutionNotes, note]
      .filter(Boolean)
      .join(" — ")
      .slice(0, 500);
  }

  return finalized;
}

/** Build per-segment ordering-guide status for dialog UI. */
export function buildOrderCodeGuideBreakdown(
  scheduleModel: string,
  enrichment: FixtureManufacturerEnrichment | null | undefined
): OrderCodeGuideBreakdown | null {
  const schedule = scheduleModel.trim();
  if (!schedule || !enrichment) return null;
  if (
    isRejectedNonSpecDocumentUrl(enrichment.specSheetUrl) ||
    isRejectedNonSpecDocumentUrl(enrichment.proofPageUrl)
  ) {
    return null;
  }

  const tokens = scheduleModelConfigTokens(schedule);
  if (tokens.length === 0) return null;

  const confirmedSet = new Set(
    (enrichment.confirmedConfigurationSegments ?? []).map(segmentKey)
  );
  const unconfirmedSet = new Set(
    (enrichment.unconfirmedConfigurationSegments ?? []).map(segmentKey)
  );
  const unknownFromItems = unknownTokensFromItems(
    schedule,
    pruneUnknownConfigurationItems(schedule, enrichment)
  );

  const fromPersistedProof = confirmedSet.size > 0 || unconfirmedSet.size > 0;
  const completeness = enrichment.modelConfigurationCompleteness ?? null;

  if ((completeness ?? 0) <= 0 && !fromPersistedProof && unknownFromItems.size === 0) {
    return null;
  }

  const statusInput = {
    confirmedSet,
    unconfirmedSet,
    unknownFromItems,
    fromPersistedProof,
    completeness,
  };

  const segments: OrderCodeGuideSegment[] = tokens.map((token) => ({
    token,
    status: segmentStatus(token, statusInput),
  }));

  const statusByToken = new Map(
    segments.map((segment) => [segment.token, segment.status] as const)
  );

  const guideColumns = resolveGuideColumns(schedule, enrichment);
  const rows = buildGuideTableRows(guideColumns, tokens, statusByToken);

  const filledRows = rows.filter((row) => !row.isBlank);
  const confirmedCount = filledRows.filter((row) => row.status === "confirmed").length;
  const unknownCount = filledRows.filter((row) => row.status === "unknown").length;
  const finalizedModel = assembleFinalizedOrderCodeFromGuide({ rows, scheduleModel: schedule });

  return {
    scheduleModel: schedule,
    segments,
    rows,
    guideColumns,
    finalizedModel,
    completeness,
    confirmedCount,
    unknownCount,
    fromPersistedProof,
  };
}

/** Plain-English lines listing open ordering-guide segments. */
export function orderCodeGuideUnknownLines(breakdown: OrderCodeGuideBreakdown | null): string[] {
  if (!breakdown) return [];
  return breakdown.rows
    .filter((row) => !row.isBlank && row.status === "unknown")
    .map(
      (row) =>
        `Check ${row.guideKey.toLowerCase()} (“${row.scheduleValue}”) on the spec sheet ordering guide.`
    );
}
