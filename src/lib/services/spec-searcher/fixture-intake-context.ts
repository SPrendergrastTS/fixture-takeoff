import type { SpecSearchInput } from "@/lib/services/spec-searcher/types";

/** Luminaire family slug for WE-EF api.we-ef.com PDF paths (e.g. FLC220 LED (GP) → flc220-led). */
export function weEfLuminaireApiSlug(productName?: string | null): string | null {
  const text = productName?.trim() ?? "";
  if (!text) return null;
  const family = text.match(/\b(FLC\d{3}|FRC\d{3}|FPL\d{3}|FTB\d{3}|FSC\d{3}|FMC\d{3})\b/i)?.[1];
  if (!family) return null;
  const lower = family.toLowerCase();
  if (/\bled\b/i.test(text)) return `${lower}-led`;
  return lower;
}

/** WE-EF family PDF slugs vary by product (FLC220 → flc220-led, FLC210 → flc210-led-gp). */
export function weEfLuminaireApiSlugVariants(productName?: string | null): string[] {
  const text = productName?.trim() ?? "";
  const family = text.match(/\b(FLC\d{3}|FRC\d{3}|FPL\d{3}|FTB\d{3}|FSC\d{3}|FMC\d{3})\b/i)?.[1];
  if (!family) {
    const slug = weEfLuminaireApiSlug(productName);
    return slug ? [slug] : [];
  }

  const lower = family.toLowerCase();
  const out: string[] = [];
  const add = (slug: string) => {
    if (!out.includes(slug)) out.push(slug);
  };

  const primary = weEfLuminaireApiSlug(productName);
  if (primary) add(primary);

  if (/\bled\b/i.test(text)) {
    add(`${lower}-led`);
    add(`${lower}-led-gp`);
  } else {
    add(lower);
  }

  return out;
}

/** Direct WE-EF family spec PDF URLs — tried before sitemap / OpenAI noise. */
export function weEfDirectSpecUrlGuesses(
  productName?: string | null,
  model?: string | null
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();

  const add = (url: string) => {
    if (seen.has(url)) return;
    seen.add(url);
    out.push(url);
  };

  for (const slug of weEfLuminaireApiSlugVariants(productName)) {
    add(
      `https://api.we-ef.com/v3/public/luminaires/${slug}/pdf/${slug}.pdf?locale=en-US`
    );
  }

  return out;
}

/** HTML product page guesses on we-ef.com (never api PDF paths). */
export function weEfProductPageUrlGuesses(productName?: string | null): string[] {
  const slug = weEfLuminaireApiSlug(productName);
  if (!slug) return [];
  const gp = productName?.toLowerCase().includes("(gp)") ? "-gp" : "";
  return [
    `https://www.we-ef.com/products/outdoor/${slug}${gp}/`,
    `https://www.we-ef.com/product/${slug}/`,
  ];
}
export function fixtureProductName(fixture: SpecSearchInput): string | null {
  for (const item of fixture.intakeEvidence ?? []) {
    const field = item.field.toLowerCase();
    if (
      field.includes("productname") ||
      field.includes("product_name") ||
      field === "product" ||
      field.includes("range")
    ) {
      const value = item.value?.trim() || item.evidenceText?.trim();
      if (value) return value;
    }
  }
  return fixture.description?.trim() ?? null;
}

/** Lines copied from the user's schedule PDF to steer OEM search. */
export function intakeScheduleEvidenceLines(fixture: SpecSearchInput): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();

  const add = (label: string, value: string) => {
    const line = `${label}: ${value}`.trim();
    if (!line || seen.has(line.toLowerCase())) return;
    seen.add(line.toLowerCase());
    lines.push(line);
  };

  const mfr = fixture.manufacturerNormalized ?? fixture.manufacturerRaw;
  if (mfr?.trim()) add("Manufacturer", mfr.trim());
  if (fixture.modelNumberRaw?.trim()) add("Luminaire code / model", fixture.modelNumberRaw.trim());
  const product = fixtureProductName(fixture);
  if (product) add("Product range", product);
  if (fixture.description?.trim() && fixture.description !== product) {
    add("Description", fixture.description.trim());
  }

  for (const item of fixture.intakeEvidence ?? []) {
    const value = item.value?.trim() || item.evidenceText?.trim();
    if (!value || value.length > 200) continue;
    const field = item.field.trim();
    if (!field || /^(tag|quantity|row|page)$/i.test(field)) continue;
    add(field, value);
  }

  return lines.slice(0, 14);
}

/** Search queries derived from intake — used before generic OEM sitemap noise. */
export function intakeDrivenSearchQueries(input: {
  fixture: SpecSearchInput;
  manufacturer: string;
  manufacturerDomain?: string | null;
}): string[] {
  const out = new Set<string>();
  const mfr = input.manufacturer.trim();
  const domain = input.manufacturerDomain?.replace(/^www\./, "").toLowerCase();
  const model = input.fixture.modelNumberRaw?.trim() ?? "";
  const product = fixtureProductName(input.fixture);
  const description = input.fixture.description?.trim() ?? "";

  if (mfr && model) {
    out.add(`${mfr} ${model} official spec sheet pdf filetype:pdf`);
    out.add(`"${mfr}" "${model}" ordering guide pdf`);
  }
  if (mfr && product) {
    out.add(`${mfr} "${product}" family spec sheet pdf`);
    out.add(`${mfr} ${product} ${model} datasheet pdf`.trim());
  }
  if (domain && model) {
    out.add(`site:${domain} "${model}" filetype:pdf`);
    out.add(`site:${domain} ${model} spec sheet pdf`);
  }
  if (domain && product) {
    out.add(`site:${domain} "${product}" spec sheet pdf`);
    out.add(`site:${domain} ${product} ${model} pdf`.trim());
  }

  if (domain?.includes("we-ef") || /we-ef|we ef/i.test(mfr)) {
    if (product) out.add(`site:api.we-ef.com "${product}" filetype:pdf`);
    if (product) out.add(`site:api.we-ef.com ${weEfLuminaireApiSlug(product) ?? product} pdf`);
    if (model) out.add(`site:api.we-ef.com "${model}" pdf`);
    if (product && model) out.add(`site:we-ef.com ${product} ${model} spec sheet`);
  }

  if (domain === "designlightprojects.co.uk") {
    if (product || description) {
      out.add(`site:${domain} ${product ?? description} lp-ms spec pdf`);
    }
    if (model) {
      const compact = model.replace(/[\s\-_]+/g, "").toLowerCase();
      if (compact.length >= 8) out.add(`site:${domain} ${compact.slice(0, 12)} pdf`);
    }
  }

  for (const hint of input.fixture.searchHints ?? []) {
    if (hint.trim()) out.add(hint.trim());
  }

  return [...out].slice(0, 12);
}
