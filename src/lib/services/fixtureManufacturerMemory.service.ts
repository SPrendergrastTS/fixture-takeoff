import type { FixtureManufacturerReprocessHints } from "@/schemas/fixtureManufacturerReprocess";
import type { FixtureManufacturerEnrichment } from "@/schemas/fixtureManufacturerEnrichment";
import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";
import { nominationFromManufacturerUrl } from "@/schemas/fixtureManufacturerUrlPattern";
import { nominationFromManufacturerModel } from "@/schemas/fixtureManufacturerModelPattern";
import { resolveOfficialManufacturerDomainHint } from "@/lib/services/fixtureManufacturerWeb.service";
import type { FixtureCorrectionNomination } from "@/lib/services/fixtureScheduleCommitDiff.service";

const MFR_NOMINATION_KEYS = new Set([
  "manufacturer_corrected",
  "mfr_schedule_manufacturer",
  "mfr_official_domain",
  "mfr_product_page_url",
  "mfr_verification_required",
  "mfr_hitl_official_domain",
]);

export function isManufacturerMemoryNomination(key: string): boolean {
  return MFR_NOMINATION_KEYS.has(key) || key.startsWith("mfr_");
}

export function partitionFixtureMemoryNominations(nominations: FixtureCorrectionNomination[]): {
  takeoff: FixtureCorrectionNomination[];
  manufacturer: FixtureCorrectionNomination[];
} {
  const takeoff: FixtureCorrectionNomination[] = [];
  const manufacturer: FixtureCorrectionNomination[] = [];
  for (const n of nominations) {
    if (isManufacturerMemoryNomination(n.key)) manufacturer.push(n);
    else takeoff.push(n);
  }
  return { takeoff, manufacturer };
}

function normStr(v: string | null | undefined): string {
  return (v ?? "").trim();
}

function normStrEq(a: string | null | undefined, b: string | null | undefined): boolean {
  return normStr(a).toLowerCase() === normStr(b).toLowerCase();
}

function lineMap(lines: FixtureScheduleLineDraft[]): Map<string, FixtureScheduleLineDraft> {
  return new Map(
    lines.map((l) => [l.tag.trim().toUpperCase(), l] as const).filter(([t]) => t)
  );
}

const MFR_ENRICHMENT_CATALOG: Record<string, { title: string; instruction: string }> = {
  mfr_schedule_manufacturer: {
    title: "Schedule manufacturer label",
    instruction:
      "Use the manufacturer name exactly as printed on the lighting fixture schedule; do not substitute reseller or agency names unless that is what the schedule shows.",
  },
  mfr_official_domain: {
    title: "Official manufacturer domain",
    instruction:
      "Resolve and search on the manufacturer's first-party domain confirmed by the user; avoid distributor and marketplace sites.",
  },
  mfr_product_page_url: {
    title: "Product page on OEM site",
    instruction:
      "Locate a first-party product detail URL for each schedule model via site search — never copy a product URL from a different fixture or model number.",
  },
  mfr_verification_required: {
    title: "Exact catalog on OEM spec",
    instruction:
      "Mark verified only when the exact schedule catalog/order code appears on the manufacturer spec sheet or product page. Use the spec ordering guide to decode segments. Never fill specs from a product family match alone — schedule PDF models may be wrong or discontinued.",
  },
  mfr_spec_ordering_guide: {
    title: "Spec sheet ordering guide",
    instruction:
      "Manufacturer spec PDFs include catalog-number configuration / ordering guides with valid options per segment. Decode the schedule model using that guide; product-page-only configuration is rare.",
  },
};

export function deriveManufacturerEnrichmentNominations(
  previewLines: FixtureScheduleLineDraft[],
  committedLines: FixtureScheduleLineDraft[]
): FixtureCorrectionNomination[] {
  const keys = new Set<string>();
  const prevMap = lineMap(previewLines);
  const comMap = lineMap(committedLines);

  for (const tag of comMap.keys()) {
    const prev = prevMap.get(tag);
    const com = comMap.get(tag)!;
    const pe = prev?.manufacturerEnrichment;
    const ce = com.manufacturerEnrichment;

    if (prev && !normStrEq(prev.manufacturer, com.manufacturer) && normStr(com.manufacturer)) {
      keys.add("mfr_schedule_manufacturer");
    }

    if (pe?.status !== "verified" && ce?.status === "verified") {
      keys.add("mfr_verification_required");
      keys.add("mfr_spec_ordering_guide");
    }

    const prevDomain = normStr(pe?.officialManufacturerDomain).toLowerCase();
    const comDomain = normStr(ce?.officialManufacturerDomain).toLowerCase();
    if (comDomain && comDomain !== prevDomain) {
      keys.add("mfr_official_domain");
    }

    const prevProduct = normStr(pe?.productPageUrl);
    const comProduct = normStr(ce?.productPageUrl);
    if (comProduct && comProduct !== prevProduct) {
      keys.add("mfr_product_page_url");
    }
  }

  const catalogNominations = [...keys]
    .filter((key) => MFR_ENRICHMENT_CATALOG[key])
    .map((key) => ({
      key,
      title: MFR_ENRICHMENT_CATALOG[key]!.title,
      instruction: MFR_ENRICHMENT_CATALOG[key]!.instruction,
    }));

  const patternNominations: FixtureCorrectionNomination[] = [];
  for (const tag of comMap.keys()) {
    const com = comMap.get(tag)!;
    const prev = prevMap.get(tag);
    const mfr = com.manufacturer?.trim() || "";
    const model = com.model?.trim() || "";
    if (!mfr) continue;

    for (const url of [
      com.manufacturerEnrichment?.productPageUrl,
      com.manufacturerEnrichment?.specSheetUrl,
    ]) {
      if (!url?.trim()) continue;
      if (prev && normStrEq(url, prev.manufacturerEnrichment?.productPageUrl)) continue;
      if (prev && normStrEq(url, prev.manufacturerEnrichment?.specSheetUrl)) continue;
      const nom = nominationFromManufacturerUrl({ url, manufacturer: mfr, model, tag });
      if (nom) patternNominations.push(nom);
    }

    const ce = com.manufacturerEnrichment;
    if (ce?.status === "verified" && ce.modelMatchOnPage && model) {
      const domain =
        resolveOfficialManufacturerDomainHint(ce) ||
        ce.officialManufacturerDomain?.trim() ||
        "";
      if (domain) {
        const modelNom = nominationFromManufacturerModel({
          model,
          manufacturer: mfr,
          domain,
          tag,
        });
        if (modelNom) patternNominations.push(modelNom);
      }
    }
  }

  return [...catalogNominations, ...patternNominations];
}

export function deriveManufacturerReprocessNominations(
  hints: FixtureManufacturerReprocessHints,
  line: Pick<FixtureScheduleLineDraft, "tag" | "manufacturer" | "model">
): FixtureCorrectionNomination[] {
  const mfr = line.manufacturer?.trim() || "the manufacturer";
  const tag = line.tag.trim();
  const model = line.model?.trim() || "the schedule model";
  const out: FixtureCorrectionNomination[] = [];

  const domain = hints.officialManufacturerDomain?.trim();
  if (domain) {
    out.push({
      key: "mfr_hitl_official_domain",
      title: "User-confirmed OEM domain",
      instruction: `For ${mfr} (${tag}), resolve the official site on ${domain} before web search.`,
    });
    out.push({
      key: `mfr_site_profile_${domain.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "")}`,
      title: `Site profile for ${domain}`,
      instruction: `User confirmed ${domain} as the official OEM site for ${mfr}. Prefer first-party search and spec capture on this domain.`,
    });
    if (line.model?.trim()) {
      const modelNom = nominationFromManufacturerModel({
        model: line.model.trim(),
        manufacturer: mfr,
        domain,
        tag,
      });
      if (modelNom) out.push(modelNom);
    }
  }

  for (const url of [hints.productPageUrl, hints.specSheetUrl]) {
    const nom = nominationFromManufacturerUrl({
      url: url ?? "",
      manufacturer: mfr,
      model,
      tag,
    });
    if (nom) out.push(nom);
  }

  return out;
}

export function enrichmentDiffNominations(
  before: FixtureManufacturerEnrichment | null | undefined,
  after: FixtureManufacturerEnrichment | null | undefined
): FixtureCorrectionNomination[] {
  if (!after) return [];
  const keys = new Set<string>();
  if (before?.status !== "verified" && after.status === "verified") {
    keys.add("mfr_verification_required");
    keys.add("mfr_spec_ordering_guide");
  }
  const bDom = normStr(before?.officialManufacturerDomain).toLowerCase();
  const aDom = normStr(after.officialManufacturerDomain).toLowerCase();
  if (aDom && aDom !== bDom) keys.add("mfr_official_domain");
  const bProd = normStr(before?.productPageUrl);
  const aProd = normStr(after.productPageUrl);
  if (aProd && aProd !== bProd) keys.add("mfr_product_page_url");

  return [...keys]
    .filter((key) => MFR_ENRICHMENT_CATALOG[key])
    .map((key) => ({
      key,
      title: MFR_ENRICHMENT_CATALOG[key]!.title,
      instruction: MFR_ENRICHMENT_CATALOG[key]!.instruction,
    }));
}
