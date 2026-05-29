import {
  lookupKnownManufacturerDomain,
  normalizeManufacturerKey,
} from "@/lib/services/fixtureManufacturerWeb.service";
import type { FixtureContact } from "@/lib/services/fixture-intake/types";
import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

export type ManufacturerResolution = {
  manufacturer: string;
  /** Full schedule text when it differs from the OEM used for search (e.g. includes "via distributor"). */
  scheduleManufacturer?: string | null;
  domain: string | null;
  confidence: number;
  reasons: string[];
};

/** Primary OEM before "via distributor/rep" suffix — used for search and domain lookup. */
export function primaryOemManufacturerName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const primary = trimmed.split(/\s+via\s+/i)[0]?.trim();
  return primary || trimmed;
}

const MANUFACTURER_ALIASES: Record<string, { label: string; domain: string }> = {
  lithonia: { label: "Lithonia Lighting", domain: "acuitybrands.com" },
  "lithonia lighting": { label: "Lithonia Lighting", domain: "acuitybrands.com" },
  peerless: { label: "Peerless Lighting", domain: "acuitybrands.com" },
  "peerless lighting": { label: "Peerless Lighting", domain: "acuitybrands.com" },
  gotham: { label: "Gotham Lighting", domain: "acuitybrands.com" },
  "gotham lighting": { label: "Gotham Lighting", domain: "acuitybrands.com" },
  holophane: { label: "Holophane", domain: "acuitybrands.com" },
  "cooper lighting": { label: "Cooper Lighting", domain: "cooperlighting.com" },
  eaton: { label: "Cooper Lighting", domain: "cooperlighting.com" },
};

function lookupAlias(raw: string): { label: string; domain: string } | null {
  const key = normalizeManufacturerKey(raw);
  if (MANUFACTURER_ALIASES[key]) return MANUFACTURER_ALIASES[key]!;
  const prefix = Object.entries(MANUFACTURER_ALIASES).find(([aliasKey]) =>
    key.startsWith(`${aliasKey} `)
  );
  return prefix?.[1] ?? null;
}

export function resolveManufacturer(input: SpecSearchInput): ManufacturerResolution {
  const raw = input.manufacturerNormalized ?? input.manufacturerRaw ?? "";
  const reasons: string[] = [];
  if (!raw.trim()) {
    return {
      manufacturer: "",
      scheduleManufacturer: null,
      domain: null,
      confidence: 0,
      reasons: ["No manufacturer provided"],
    };
  }

  const searchName = primaryOemManufacturerName(raw);
  if (searchName !== raw.trim()) {
    reasons.push(`Using primary OEM "${searchName}" (schedule lists "${raw.trim()}")`);
  }

  const alias = lookupAlias(searchName) ?? lookupAlias(raw);
  if (alias) {
    reasons.push(`Known alias map: ${alias.label}`);
    return {
      manufacturer: alias.label,
      scheduleManufacturer: raw.trim(),
      domain: alias.domain,
      confidence: 0.9,
      reasons,
    };
  }

  const knownDomain =
    lookupKnownManufacturerDomain(searchName) ?? lookupKnownManufacturerDomain(raw);
  if (knownDomain) {
    reasons.push(`Known manufacturer domain map: ${knownDomain}`);
    return {
      manufacturer: searchName,
      scheduleManufacturer: raw.trim(),
      domain: knownDomain,
      confidence: 0.85,
      reasons,
    };
  }

  const hintDomain = pickManufacturerDomainFromHints(input.manufacturerDomainHints, input.contacts);
  if (hintDomain) {
    reasons.push(`Manufacturer domain hint from intake contacts: ${hintDomain}`);
    return {
      manufacturer: searchName,
      scheduleManufacturer: raw.trim(),
      domain: hintDomain,
      confidence: 0.65,
      reasons,
    };
  }

  return {
    manufacturer: searchName,
    scheduleManufacturer: raw.trim(),
    domain: null,
    confidence: 0.4,
    reasons: ["Manufacturer domain unresolved"],
  };
}

function pickManufacturerDomainFromHints(
  hints: string[] | undefined,
  contacts: FixtureContact[] | undefined
): string | null {
  for (const hint of hints ?? []) {
    const domain = hint.trim().toLowerCase().replace(/^www\./, "");
    if (domain) return domain;
  }
  for (const contact of contacts ?? []) {
    if (contact.roleGuess !== "manufacturer") continue;
    if (contact.domain) return contact.domain.toLowerCase().replace(/^www\./, "");
  }
  return null;
}
