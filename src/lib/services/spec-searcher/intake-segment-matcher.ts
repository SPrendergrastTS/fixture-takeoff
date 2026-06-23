import { tokenMatchesGuideColumn } from "@/lib/services/fixtureManufacturerOrderCodeGuide.service";
import {
  extractWeEfCatalogCodes,
  isCatalogOrderCodeSegment,
  scheduleModelConfigTokens,
  weEfCatalogMatchesPartId,
} from "@/lib/services/fixtureManufacturerWeb.service";
import { parseLampColumnAttributes } from "@/lib/services/fixture-intake/lamp-column-parser";
import type { OrderingGuideSegment, SpecSearchInput } from "@/lib/services/spec-searcher/types";

export type IntakeSegmentMatch = {
  rawValue: string;
  resolvedToken: string;
  source: "technicalAttributes" | "intakeEvidence" | "description";
};

function segmentKeys(segmentName: string): string[] {
  const name = segmentName.trim().toLowerCase();
  if (name.includes("color temp") || name === "cct") return ["colorTemp"];
  if (name.includes("cri") || name.includes("rendering")) return ["cri"];
  if (name.includes("lumen")) return ["lumens"];
  if (name.includes("rated input") || name.includes("watt") || name.includes("power")) {
    return ["wattage", "load"];
  }
  if (name.includes("beam") || name.includes("optic")) return ["beamAngle", "distribution"];
  if (name.includes("ip") || name.includes("ingress") || name.includes("environment")) {
    return ["environmentRating"];
  }
  if (name.includes("mount")) return ["mounting"];
  if (name.includes("dim")) return ["dimming"];
  if (name.includes("control")) return ["control", "dimming"];
  if (name.includes("voltage") || name === "voltage") return ["voltage"];
  if (name.includes("driver")) return ["driver"];
  if (name === "finish") return ["finish"];
  if (name.includes("distribution")) return ["distribution"];
  if (name === "length" || name.includes("length")) return ["length"];
  if (name.includes("size") || name.includes("dimension")) return ["size", "dimensions"];
  if (name.includes("diameter") || name === "dia" || name === "diam") return ["diameter"];
  if (name.includes("accessor")) return ["accessories"];
  if (name.includes("catalog") || name.includes("part id")) return ["model"];
  if (name.includes("light distribution")) return ["distribution"];
  if (name === "source") return ["type"];
  return [];
}

function intakeValuesForSegment(fixture: SpecSearchInput, segmentName: string): IntakeSegmentMatch[] {
  const keys = segmentKeys(segmentName);
  const matches: IntakeSegmentMatch[] = [];
  const seen = new Set<string>();

  function push(source: IntakeSegmentMatch["source"], rawValue: string) {
    const trimmed = rawValue.trim();
    if (!trimmed) return;
    for (const token of candidateTokensForSegment(segmentName, trimmed)) {
      if (!tokenMatchesGuideColumn(token, segmentName)) continue;
      const seenKey = `${source}:${trimmed.toLowerCase()}:${token.toUpperCase()}`;
      if (seen.has(seenKey)) continue;
      seen.add(seenKey);
      matches.push({ rawValue: trimmed, resolvedToken: token, source });
    }
  }

  for (const key of keys) {
    const attrValue = fixture.technicalAttributes?.[key as keyof NonNullable<SpecSearchInput["technicalAttributes"]>];
    if (typeof attrValue === "string") push("technicalAttributes", attrValue);
  }

  for (const item of fixture.intakeEvidence ?? []) {
    for (const rawText of [item.value, item.evidenceText]) {
      if (!rawText?.trim()) continue;
      const parsed = parseLampColumnAttributes(rawText);
      for (const key of keys) {
        const parsedValue = parsed[key as keyof typeof parsed];
        if (typeof parsedValue === "string") push("intakeEvidence", parsedValue);
      }
    }
  }

  for (const item of fixture.intakeEvidence ?? []) {
    const field = item.field.toLowerCase();
    const fieldKeys = new Set(segmentKeys(item.field));
    if (!keys.some((key) => field.includes(key.toLowerCase()) || fieldKeys.has(key))) continue;
    if (item.value?.trim()) push("intakeEvidence", item.value);
    else if (item.evidenceText?.trim()) push("intakeEvidence", item.evidenceText);
  }

  if (fixture.description?.trim()) {
    push("description", fixture.description);
  }

  return matches;
}

export function candidateTokensForSegment(segmentName: string, rawValue: string): string[] {
  const name = segmentName.trim().toLowerCase();
  const value = rawValue.trim();
  if (!value) return [];

  const out = new Set<string>();
  const add = (token: string | null | undefined) => {
    const trimmed = token?.trim();
    if (trimmed) out.add(trimmed);
  };

  if (isCatalogOrderCodeSegment(segmentName)) {
    for (const catalog of extractWeEfCatalogCodes(value)) add(catalog);
    if (/^\d{3}-\d{4}$/.test(value)) add(value);
    return [...out];
  }

  for (const token of scheduleModelConfigTokens(value)) {
    add(token);
  }

  if (name.includes("cri") || name.includes("rendering")) {
    const cri =
      value.match(/\b(\d{2,3})\s*CRI\b/i) ??
      value.match(/\bCRI\s*(\d{2,3})\b/i) ??
      value.match(/^(\d{2,3})\+?$/);
    if (cri?.[1]) {
      add(`${cri[1]}CRI`);
      add(cri[1]);
    }
  }

  if (name.includes("color temp") || name === "cct") {
    const cct = value.match(/\b(\d{4})\s*K\b/i) ?? value.match(/\b(\d{4})K\b/i);
    if (cct?.[1]) {
      add(`${cct[1]}K`);
      add(`${cct[1].slice(0, 2)}K`);
      add(cct[1]);
    }
  }

  if (name.includes("rated input") || name.includes("watt") || name.includes("power")) {
    const watts = value.match(/\b(\d+(?:\.\d+)?)\s*W\b/i);
    if (watts?.[1]) {
      add(`${watts[1]}W`);
      add(`${watts[1]} W`);
      add(watts[1]);
    }
  }

  if (name.includes("voltage") || name === "voltage") {
    const voltage = value.match(/\b(120|277|347|480)\s*V\b/i);
    if (voltage?.[1]) {
      add(voltage[1]);
      add(`${voltage[1]}V`);
    }
    if (/\b(?:UNV|MVOLT)\b/i.test(value)) add(value.match(/\b(?:UNV|MVOLT)\b/i)?.[0]);
  }

  if (name.includes("beam") || name.includes("optic")) {
    const beam = value.match(/\b(\d{1,3})([A-Z])?\s*(?:°|deg(?:rees?)?|D\b)?/i);
    if (beam?.[1]) {
      const base = `${Number.parseInt(beam[1], 10)}${beam[2]?.toUpperCase() ?? ""}`;
      add(base);
      add(`${base}D`);
    }
  }

  if (name.includes("ip") || name.includes("ingress") || name.includes("environment")) {
    const ip = value.match(/\bIP\s*[-:]?\s*(\d{2})\b/i) ?? value.match(/^(\d{2})$/);
    if (ip?.[1]) {
      add(`IP${ip[1]}`);
      add(ip[1]);
    }
  }

  if (name.includes("control")) {
    if (/\bDALI\b/i.test(value)) add("DALI");
    if (/\bDMX\b/i.test(value)) add("DMX");
    const dimming = value.match(/\b(?:0|1)\s*-\s*10\s*V\b/i);
    if (dimming) add(dimming[0].replace(/\s+/g, "").toUpperCase());
  }

  if (name === "length" || name.includes("length")) {
    const feet = value.match(/\b(\d+(?:\.\d+)?)\s*(?:FT|')\b/i);
    if (feet?.[1]) {
      add(`${feet[1]}FT`);
      add(`${feet[1]}'`);
    }
  }

  if (name === "source" && /\bLED\b/i.test(value)) {
    add("LED");
  }

  if (name.includes("mount")) {
    const upper = value.toUpperCase();
    if (upper.includes("RECESS")) add("REC");
    if (upper.includes("SUSP") || upper.includes("PEND")) add("SUSP");
    if (upper.includes("WALL")) add("WALL");
    if (upper.includes("SURFACE")) add("SURF");
  }

  if (name.includes("accessor")) {
    if (/\bGOBO/i.test(value)) add("GZ1");
    if (/\bEMERGENCY|EM\b/i.test(value)) add("EL");
  }

  add(value);
  return [...out];
}

export function resolveIntakeSegmentMatch(
  fixture: SpecSearchInput,
  segment: OrderingGuideSegment,
  sourceText: string
): IntakeSegmentMatch | null {
  const matches = intakeValuesForSegment(fixture, segment.name);
  if (matches.length === 0) return null;

  const hay = sourceText.toUpperCase();
  for (const match of matches) {
    const allowed =
      segment.allowedValues.length === 0 ||
      segment.allowedValues.some((value) =>
        isCatalogOrderCodeSegment(segment.name)
          ? weEfCatalogMatchesPartId(match.resolvedToken, value)
          : value.toUpperCase() === match.resolvedToken.toUpperCase()
      );
    if (!allowed) continue;

    const inSource = hay.includes(match.resolvedToken.toUpperCase());
    if (inSource || match.source !== "description") {
      return match;
    }
  }

  return null;
}

export function intakeEvidenceSummary(fixture: SpecSearchInput): string[] {
  const lines: string[] = [];
  const attrs = fixture.technicalAttributes ?? {};
  const labels: Record<string, string> = {
    wattage: "Wattage",
    load: "Load",
    cri: "CRI",
    colorTemp: "Color temp",
    lumens: "Lumens",
    beamAngle: "Beam angle",
    distribution: "Distribution",
    environmentRating: "Environment",
    mounting: "Mounting",
    dimming: "Dimming",
    control: "Control",
    voltage: "Voltage",
    driver: "Driver",
    finish: "Finish",
    size: "Size",
    length: "Length",
    diameter: "Diameter",
    accessories: "Accessories",
    type: "Source",
  };

  for (const [key, label] of Object.entries(labels)) {
    const value = attrs[key as keyof typeof attrs];
    if (value?.trim()) lines.push(`${label}: ${value.trim()}`);
  }

  return lines;
}
