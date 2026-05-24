export type ManufacturerUrlPatternKind = "product" | "spec";

export type ManufacturerUrlPatternNomination = {
  key: string;
  title: string;
  instruction: string;
};

export type ManufacturerUrlPattern = {
  kind: ManufacturerUrlPatternKind;
  domain: string;
  pattern: string;
};

/** Registrable domain slug for memory keys (santacole.com → santacole_com). */
export function domainKeyFromHostname(hostname: string): string {
  return hostname
    .replace(/^www\./, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
}

/**
 * Generalize a user-confirmed OEM URL into a path pattern (last segment → placeholder).
 * Does not store the exact URL for reuse on other models.
 */
export function parseManufacturerUrlPattern(url: string): ManufacturerUrlPattern | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const href = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(href);
    const domain = u.hostname.replace(/^www\./, "").toLowerCase();
    const segments = u.pathname.split("/").filter(Boolean);
    if (segments.length === 0) return null;

    const last = segments[segments.length - 1]!;
    const isPdf = /\.pdf$/i.test(last);
    const kind: ManufacturerUrlPatternKind = isPdf ? "spec" : "product";
    const baseName = isPdf ? last.replace(/\.pdf$/i, "") : last;
    const slugLike = /^[a-z0-9][a-z0-9._-]{2,}$/i.test(baseName);

    const pathSegments = [...segments];
    if (slugLike) {
      pathSegments[pathSegments.length - 1] = isPdf ? "{spec-document}.pdf" : "{product-slug}";
    }

    const patternPath = pathSegments.length > 0 ? `/${pathSegments.join("/")}/` : "/";
    return {
      kind,
      domain,
      pattern: `${u.protocol}//${u.hostname}${patternPath}`,
    };
  } catch {
    return null;
  }
}

export function nominationFromManufacturerUrl(input: {
  url: string;
  manufacturer: string;
  model: string;
  tag: string;
}): ManufacturerUrlPatternNomination | null {
  const parsed = parseManufacturerUrlPattern(input.url);
  if (!parsed) return null;

  const dk = domainKeyFromHostname(parsed.domain);
  const key =
    parsed.kind === "spec" ? `mfr_spec_path_${dk}` : `mfr_product_path_${dk}`;
  const pageLabel = parsed.kind === "spec" ? "spec sheets" : "product pages";
  const mfr = input.manufacturer.trim() || "the manufacturer";
  const model = input.model.trim() || "the schedule model";
  const tag = input.tag.trim();

  return {
    key,
    title: parsed.kind === "spec" ? "OEM spec URL structure" : "OEM product URL structure",
    instruction: [
      `For ${mfr} (${tag}), ${pageLabel} on ${parsed.domain} often follow: ${parsed.pattern}.`,
      `Search that site for model ${model} — do not reuse this example URL for any other tag or model.`,
    ].join(" "),
  };
}
