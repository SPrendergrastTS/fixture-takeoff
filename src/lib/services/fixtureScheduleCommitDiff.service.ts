import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import { splitScheduleProductNameAndModel } from "@/schemas/fixtureSchedule";

export type FixtureLineFieldChange = {
  tag: string;
  field: string;
  generated: string | number | null | undefined;
  committed: string | number | null | undefined;
};

export type FixtureScheduleLineDiff = {
  tagChanges: { added: string[]; removed: string[] };
  fieldChanges: FixtureLineFieldChange[];
};

export type FixtureCorrectionNomination = {
  key: string;
  title: string;
  instruction: string;
};

const NOMINATION_CATALOG: Record<
  string,
  { title: string; instruction: string }
> = {
  location_not_description: {
    title: "Location vs product text",
    instruction:
      "Map LOCATION, AREA, PATHWAY, and ROOM drawing columns to roomOrArea. Never put corridor, lobby, pathway, zone, or other install locations in description.",
  },
  manufacturer_corrected: {
    title: "Manufacturer from schedule",
    instruction:
      "Use the schedule manufacturer column exactly; do not invent or substitute OEM names.",
  },
  model_corrected: {
    title: "Model from schedule",
    instruction:
      "Luminaire code / catalog / order / part # (e.g. 139-2512) → model only. Product range or family name (e.g. FLC220 LED (GP)) → description. Never confuse model with TYPE tag (L1A, L2B, …) or concatenate product name into model.",
  },
  product_name_not_in_model: {
    title: "Product name vs model #",
    instruction:
      "Card-layout schedules list Product range and Luminaire code separately. Put the product/family name in description and the configured order code in model — never merge both into model.",
  },
  quantity_corrected: {
    title: "Quantity from schedule",
    instruction: "Respect the schedule quantity column for every fixture row.",
  },
  tag_added: {
    title: "Include every schedule row",
    instruction:
      "Return every TYPE/MARK row from the fixture schedule table — do not drop rows.",
  },
  tag_removed: {
    title: "No phantom fixture rows",
    instruction:
      "Only include rows present on the lighting fixture schedule — do not invent tags.",
  },
};

function normTag(tag: string): string {
  return tag.trim().toUpperCase();
}

function normStr(v: string | number | null | undefined): string {
  return String(v ?? "").trim();
}

function normStrEq(
  a: string | number | null | undefined,
  b: string | number | null | undefined
): boolean {
  return normStr(a).toLowerCase() === normStr(b).toLowerCase();
}

function lineMap(lines: FixtureScheduleLineDraft[]): Map<string, FixtureScheduleLineDraft> {
  return new Map(lines.map((l) => [normTag(l.tag), l]));
}

const LEARNABLE_STRING_FIELDS = [
  "description",
  "manufacturer",
  "model",
  "roomOrArea",
] as const;

export function diffFixtureScheduleLines(
  generated: FixtureScheduleLineDraft[],
  committed: FixtureScheduleLineDraft[]
): FixtureScheduleLineDiff {
  const genMap = lineMap(generated);
  const comMap = lineMap(committed);
  const genTags = new Set(genMap.keys());
  const comTags = new Set(comMap.keys());

  const added = [...comTags].filter((t) => !genTags.has(t)).sort();
  const removed = [...genTags].filter((t) => !comTags.has(t)).sort();

  const fieldChanges: FixtureLineFieldChange[] = [];

  for (const tag of [...genTags].filter((t) => comTags.has(t))) {
    const g = genMap.get(tag)!;
    const c = comMap.get(tag)!;

    if ((g.quantity ?? 1) !== (c.quantity ?? 1)) {
      fieldChanges.push({
        tag,
        field: "quantity",
        generated: g.quantity ?? 1,
        committed: c.quantity ?? 1,
      });
    }

    for (const field of LEARNABLE_STRING_FIELDS) {
      if (!normStrEq(g[field], c[field])) {
        fieldChanges.push({
          tag,
          field,
          generated: g[field] ?? null,
          committed: c[field] ?? null,
        });
      }
    }
  }

  return { tagChanges: { added, removed }, fieldChanges };
}

export function deriveCorrectionNominations(
  diff: FixtureScheduleLineDiff,
  generated: FixtureScheduleLineDraft[],
  committed: FixtureScheduleLineDraft[]
): FixtureCorrectionNomination[] {
  const keys = new Set<string>();
  const genMap = lineMap(generated);
  const comMap = lineMap(committed);

  if (diff.tagChanges.added.length > 0) keys.add("tag_added");
  if (diff.tagChanges.removed.length > 0) keys.add("tag_removed");

  for (const change of diff.fieldChanges) {
    if (change.field === "quantity") keys.add("quantity_corrected");
    if (change.field === "manufacturer") keys.add("manufacturer_corrected");
    if (change.field === "model") {
      keys.add("model_corrected");
      const genModel = normStr(change.generated);
      const comModel = normStr(change.committed);
      const split = splitScheduleProductNameAndModel(genModel);
      if (
        split.productName &&
        split.model &&
        comModel.toLowerCase() === split.model.toLowerCase()
      ) {
        keys.add("product_name_not_in_model");
      }
    }
  }

  return [...keys]
    .filter((key) => NOMINATION_CATALOG[key])
    .map((key) => ({
      key,
      title: NOMINATION_CATALOG[key]!.title,
      instruction: NOMINATION_CATALOG[key]!.instruction,
    }));
}
