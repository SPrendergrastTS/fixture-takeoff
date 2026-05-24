import { domainKeyFromHostname } from "@/schemas/fixtureManufacturerUrlPattern";

export type ManufacturerModelPatternNomination = {
  key: string;
  title: string;
  instruction: string;
};

/**
 * Generalize a confirmed OEM catalog / order code into a segment pattern for memory.
 * Example: 139-2512 → ###-#### ; OPM4-LLP-16FT → {code}-{code}-{len}FT
 */
export function parseManufacturerModelPattern(model: string): string | null {
  const raw = model.trim();
  if (!raw || raw.length < 4) return null;

  const segments = raw.split(/[-_/\\s]+/).filter(Boolean);
  if (segments.length === 0) return null;

  const generalized = segments.map((seg) => {
    if (/^\d+$/.test(seg)) {
      return "#".repeat(Math.min(seg.length, 6));
    }
    const numAlpha = /^([A-Za-z]+)(\d+)([A-Za-z]*)$/.exec(seg);
    if (numAlpha) {
      const [, lead, digits, tail] = numAlpha;
      return `${lead?.toUpperCase() ?? "X"}${"#".repeat(Math.min(digits!.length, 4))}${tail?.toUpperCase() ?? ""}`;
    }
    if (/^[A-Za-z0-9]{2,}$/.test(seg)) return "{segment}";
    return seg.slice(0, 8);
  });

  return generalized.join("-");
}

export function nominationFromManufacturerModel(input: {
  model: string;
  manufacturer: string;
  domain: string;
  tag: string;
}): ManufacturerModelPatternNomination | null {
  const pattern = parseManufacturerModelPattern(input.model);
  const domain = input.domain.trim().replace(/^www\./, "").toLowerCase();
  if (!pattern || !domain) return null;

  const dk = domainKeyFromHostname(domain);
  const mfr = input.manufacturer.trim() || "the manufacturer";
  const model = input.model.trim();
  const tag = input.tag.trim();

  return {
    key: `mfr_model_format_${dk}`,
    title: "OEM catalog / order code format",
    instruction: [
      `${mfr} (${domain}) catalog numbers often follow pattern: ${pattern}.`,
      `On ${domain}, locate the exact configured code (e.g. ${model} for ${tag}) on the spec sheet ordering guide or product tables — never substitute a product family name or partial token.`,
      "Schedule PDF model strings may be wrong, outdated, or discontinued; require an exact match on the current OEM spec or website.",
    ].join(" "),
  };
}
