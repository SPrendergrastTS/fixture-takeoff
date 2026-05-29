import { buildIntakeDrivenSearchQueries } from "@/lib/services/spec-searcher/spec-search-query-builder";
import { primaryOemManufacturerName } from "@/lib/services/spec-searcher/manufacturer-resolver";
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

/** Santa & Cole product pages use /en/lighting/{category}/{slug}/ — not /products/{slug}. */
export function santaColeProductPageUrlGuesses(productName?: string | null): string[] {
  const slug = productName
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug || slug.length < 3) return [];

  const base = "https://www.santacole.com";
  return [
    `${base}/en/lighting/wall-lamps/${slug}/`,
    `${base}/en/lighting/outdoor/${slug}/`,
    `${base}/en/lighting/floor-lamps/${slug}/`,
    `${base}/en/lighting/pendant-lamps/${slug}/`,
    `${base}/en/lighting/ceiling-lamps/${slug}/`,
    `${base}/en/lighting/table-lamps/${slug}/`,
  ];
}

function slugFromLabel(value?: string | null): string | null {
  const slug = value
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug && slug.length >= 3 ? slug : null;
}

/** Zero Lighting product pages — flat paths like /camouflage-utompe, not /products/{slug}. */
export function zeroLightingProductPageUrlGuesses(
  productName?: string | null,
  _model?: string | null
): string[] {
  const slug = slugFromLabel(productName);
  if (!slug) return [];

  const base = "https://www.zerolighting.com";
  return [
    `${base}/${slug}-utompe`,
    `${base}/${slug}-inompe`,
    `${base}/${slug}800-inompe`,
    `${base}/${slug}-new-2020`,
    `${base}/${slug}`,
  ];
}

/** Known Zero Lighting /s/ PDF paths (indoor pendants often publish here). */
export function zeroLightingDirectSpecUrlGuesses(productName?: string | null): string[] {
  const name = productName?.trim();
  if (!name) return [];

  const slug = slugFromLabel(name);
  const titleCase = name
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");

  const out: string[] = [];
  const seen = new Set<string>();
  const add = (url: string) => {
    if (seen.has(url)) return;
    seen.add(url);
    out.push(url);
  };

  add(`https://www.zerolighting.com/s/${titleCase}-pendel.pdf`);
  add(`https://www.zerolighting.com/s/${titleCase}.pdf`);
  if (slug) {
    add(`https://www.zerolighting.com/s/${slug}-pendel.pdf`);
    add(`https://www.zerolighting.com/s/${slug}.pdf`);
    add(`https://www.zerolighting.com/s/${slug}-utompe.pdf`);
  }

  return out;
}

/** Linea Light extensionless datasheet URLs on static.linealight.com. */
export function lineaLightDirectSpecUrlGuesses(model?: string | null): string[] {
  const compact = model?.trim().replace(/\s+/g, "");
  if (!compact || compact.toUpperCase() === "N/A") return [];

  return [
    `https://static.linealight.com/attachment/datasheet/en-GB/${compact}`,
    `https://static.linealight.com/attachment/datasheet/en-US/${compact}`,
  ];
}

/** Linea Light product pages — /en/group_{family}/{product}/{model}. */
export function lineaLightProductPageUrlGuesses(
  productName?: string | null,
  model?: string | null
): string[] {
  const compact = model?.trim().replace(/\s+/g, "");
  if (!compact || compact.toUpperCase() === "N/A") return [];

  const fullSlug = slugFromLabel(productName);
  if (!fullSlug) {
    return [`https://www.linealight.com/en/products/${compact}`];
  }

  const firstWordSlug = slugFromLabel(productName?.trim().split(/\s+/)[0]);
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (url: string) => {
    if (seen.has(url)) return;
    seen.add(url);
    out.push(url);
  };

  if (firstWordSlug && firstWordSlug !== fullSlug) {
    add(`https://www.linealight.com/en/group_${firstWordSlug}/${fullSlug}/${compact}`);
    add(`https://www.linealight.com/en/group_${firstWordSlug}/${fullSlug}/${compact}/`);
  }
  add(`https://www.linealight.com/en/group_${fullSlug}/${fullSlug}/${compact}`);
  add(`https://www.linealight.com/en/group_${fullSlug}/${fullSlug}/${compact}/`);
  add(`https://www.linealight.com/en/products/${compact}`);
  return out;
}

/** LED Linear family slug from schedule context (XOOLINE HD10 + IP67 → xooline-ip67). */
export function ledLinearProductFamilySlug(
  productName?: string | null,
  model?: string | null
): string | null {
  const hay = `${productName ?? ""} ${model ?? ""}`.toLowerCase();
  if (/xooline/.test(hay)) {
    if (/ip40/.test(hay)) return "xooline-ip40";
    if (/ip67/.test(hay)) return "xooline-ip67";
    return "xooline-ip67";
  }
  if (/xoolight/.test(hay)) {
    if (/ip67/.test(hay)) return "xoolight-ip67";
    return "xoolight-ip67";
  }
  if (/venus/.test(hay)) {
    if (/ip67/.test(hay)) return "venus-family-ip67";
    return "venus-family-ip67";
  }
  return null;
}

/** LED Linear density category: LD → 1, HD/HYD → 2 (embedded in configurator URLs). */
export function ledLinearDensityCategory(model?: string | null): 1 | 2 {
  const hay = (model ?? "").toLowerCase();
  if (/\bld[\s_-]?\d|\bld[\s_-]|low density/.test(hay)) return 1;
  if (/\bhd[\s_-]?\d|\bhyd\b|\bhd[\s_-]|high density/.test(hay)) return 2;
  return 2;
}

/**
 * LED Linear spec sheets live on TYPO3 configurator pages — not the family
 * landing page and not a static /products/{slug}.pdf path. The Downloads tab
 * embeds `tx_led_product[downloads][actions][0]=datasheet` query URLs in HTML.
 */
export function ledLinearConfiguratorPageUrlGuesses(
  productName?: string | null,
  model?: string | null
): string[] {
  const family = ledLinearProductFamilySlug(productName, model);
  if (!family) return [];
  const category = ledLinearDensityCategory(model);
  const base = `https://www.led-linear.com/products/${family}/lighting-source/static-white/category/${category}`;
  return [base, `${base}/`, `${base}#downloads`, `${base}#specs`];
}

/** LED Linear product family pages — not /products/{product-name-slug}. */
export function ledLinearProductPageUrlGuesses(
  productName?: string | null,
  model?: string | null
): string[] {
  const family = ledLinearProductFamilySlug(productName, model);
  if (!family) return [];
  const base = "https://www.led-linear.com";
  return [`${base}/products/${family}`, `${base}/products/${family}/`];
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

  const mfr = primaryOemManufacturerName(
    fixture.manufacturerNormalized ?? fixture.manufacturerRaw ?? ""
  );
  if (mfr) add("Manufacturer", mfr);
  const scheduleMfr = fixture.manufacturerRaw?.trim();
  if (scheduleMfr && scheduleMfr !== mfr) add("Schedule manufacturer line", scheduleMfr);
  const model = fixture.modelNumberRaw?.trim();
  if (model && model.toUpperCase() !== "N/A") add("Luminaire code / model", model);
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
  const priority: string[] = [];
  const domain = input.manufacturerDomain?.replace(/^www\./, "").toLowerCase();
  const product = fixtureProductName(input.fixture);

  if (domain?.includes("we-ef") || /we-ef|we ef/i.test(input.manufacturer)) {
    if (product) {
      priority.push(`site:api.we-ef.com "${product}" filetype:pdf`);
      const slug = weEfLuminaireApiSlug(product);
      if (slug) priority.push(`site:api.we-ef.com ${slug} pdf`);
    }
  }

  if (domain === "santacole.com" && product) {
    priority.push(`site:santacole.com "${product}"`);
    priority.push(`site:santacole.com ${product} spec sheet pdf`);
    priority.push(`site:santacole.com ${product} downloads`);
  }

  if (domain === "zerolighting.com" && product) {
    priority.push(`site:zerolighting.com "${product}"`);
    priority.push(`site:zerolighting.com ${product} spec sheet pdf`);
    priority.push(`site:zerolighting.com/s ${product} pdf`);
    priority.push(`site:zerolighting.com ${product}-utompe`);
    priority.push(`site:zerolighting.com ${product}-inompe`);
  }

  if (domain === "linealight.com" || domain?.endsWith(".linealight.com")) {
    const model = input.fixture.modelNumberRaw?.trim();
    if (model && model.toUpperCase() !== "N/A") {
      priority.push(`site:static.linealight.com ${model} datasheet`);
      priority.push(`site:linealight.com ${model}`);
    }
    if (product) {
      priority.push(`site:linealight.com "${product}"`);
      priority.push(`site:linealight.com ${product} datasheet pdf`);
    }
  }

  if (domain === "led-linear.com" || domain?.endsWith(".led-linear.com")) {
    const family = ledLinearProductFamilySlug(product, input.fixture.modelNumberRaw);
    if (family) {
      priority.push(`site:led-linear.com ${family}`);
      priority.push(`site:led-linear.com/products/${family}`);
    }
    if (product) {
      priority.push(`site:led-linear.com "${product}"`);
      priority.push(`site:led-linear.com ${product} spec sheet`);
    }
  }

  return [...new Set([...priority, ...buildIntakeDrivenSearchQueries(input)])].slice(0, 16);
}
