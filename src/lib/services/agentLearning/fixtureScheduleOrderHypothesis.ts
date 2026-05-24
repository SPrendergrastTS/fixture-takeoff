import { compareLuminaireScheduleTags, parseLuminaireTagParts } from "@/lib/services/fixtureScheduleTableParse.service";
import type { AgentLearningNomination } from "@/schemas/agentLearning";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

export const LUMINAIRE_TYPE_ORDER_KEY = "luminaire_type_order" as const;

const LUMINAIRE_TYPE_ORDER_NOMINATION: AgentLearningNomination = {
  key: LUMINAIRE_TYPE_ORDER_KEY,
  title: "TYPE/MARK luminaire order",
  instruction:
    "Output fixture schedule rows in TYPE/MARK order: ascending luminaire number on the L## portion (L1, L2, …), then ascending letter suffix within the same number (L4A before L4B). Apply this order globally across all schedule pages — not column-major card layout, not per-page row index.",
};

export type FixtureScheduleOrderContext = {
  /** UI sort mode at commit; non-schedule modes suppress order learning as preference resorting. */
  sortMode?: string;
};

function tagSequence(lines: ReadonlyArray<FixtureScheduleLineDraft>): string[] {
  return lines
    .map((l) => l.tag.trim().toUpperCase())
    .filter(Boolean);
}

function inversionCount(
  tags: ReadonlyArray<string>,
  compare: (a: string, b: string) => number
): number {
  let count = 0;
  for (let i = 0; i < tags.length; i++) {
    for (let j = i + 1; j < tags.length; j++) {
      if (compare(tags[i]!, tags[j]!) > 0) count++;
    }
  }
  return count;
}

function luminaireTagRatio(tags: ReadonlyArray<string>): number {
  if (tags.length === 0) return 0;
  const parsed = tags.filter((t) => parseLuminaireTagParts(t) !== null).length;
  return parsed / tags.length;
}

function orderMatchesFieldSort(
  lines: ReadonlyArray<FixtureScheduleLineDraft>,
  field: "manufacturer" | "model"
): boolean {
  const values = lines.map((l) => (l[field] ?? "").trim()).filter(Boolean);
  const distinct = new Set(values.map((v) => v.toLowerCase()));
  if (distinct.size < 2) return false;

  const actual = tagSequence(lines);
  const sorted = [...lines].sort((a, b) => {
    const va = (a[field] ?? "").trim().toLowerCase();
    const vb = (b[field] ?? "").trim().toLowerCase();
    return va.localeCompare(vb);
  });
  const expected = tagSequence(sorted);
  if (actual.length !== expected.length) return false;
  return actual.every((t, i) => t === expected[i]);
}

function sameTagMultiset(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  if (a.length !== b.length) return false;
  const count = (tags: ReadonlyArray<string>) => {
    const m = new Map<string, number>();
    for (const t of tags) m.set(t, (m.get(t) ?? 0) + 1);
    return m;
  };
  const ma = count(a);
  const mb = count(b);
  if (ma.size !== mb.size) return false;
  for (const [k, v] of ma) if (mb.get(k) !== v) return false;
  return true;
}

/**
 * User restored logical TYPE/MARK order (numeric L## then alphabetic suffix) vs extraction layout order.
 */
export function deriveLuminaireTypeOrderNomination(
  previewLines: ReadonlyArray<FixtureScheduleLineDraft>,
  committedLines: ReadonlyArray<FixtureScheduleLineDraft>,
  context?: FixtureScheduleOrderContext
): AgentLearningNomination | null {
  const sortMode = context?.sortMode?.trim();
  if (sortMode && sortMode !== "schedule") return null;

  const previewTags = tagSequence(previewLines);
  const committedTags = tagSequence(committedLines);
  if (previewTags.length < 3 || committedTags.length < 3) return null;
  if (!sameTagMultiset(previewTags, committedTags)) return null;
  if (luminaireTagRatio(committedTags) < 0.75) return null;

  if (
    orderMatchesFieldSort(committedLines, "manufacturer") ||
    orderMatchesFieldSort(committedLines, "model")
  ) {
    return null;
  }

  const previewInv = inversionCount(previewTags, compareLuminaireScheduleTags);
  const committedInv = inversionCount(committedTags, compareLuminaireScheduleTags);

  if (committedInv >= previewInv) return null;
  if (committedInv > 0 && previewInv - committedInv < 2) return null;

  return LUMINAIRE_TYPE_ORDER_NOMINATION;
}
