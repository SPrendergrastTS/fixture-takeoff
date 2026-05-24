/**
 * URL template inference + materialization across peer fixtures within a single
 * extraction run.
 *
 * Goal: when several fixtures from the same OEM succeed (e.g. L4, L6 found
 * product pages at `/product-ranges/light-projects/light-projects-mini-spot/`
 * and `/product-ranges/light-projects/light-projects-floodlight/`), infer the
 * shared template `/product-ranges/light-projects/light-projects-{slug}/` and
 * propose candidate URLs for the failing fixture (L5) by substituting its
 * product-name / model slug.
 *
 * Pure logic — no I/O. The caller fetches each candidate and PDF-sniffs.
 */

export type UrlTemplate = {
  /** Always `https://host`. */
  origin: string;
  /** Path segments in order; either a literal or `{slug}` placeholder. */
  segments: Array<{ kind: "literal"; value: string } | { kind: "slug" }>;
  /** True when the last segment was `.pdf`. */
  endsWithPdf: boolean;
  /** Common stem inside slug segment, e.g. "light-projects-" (peers all start with this). */
  slugPrefix: string;
  /** Common tail inside slug segment, e.g. "-spec" or ".pdf" stem suffix. */
  slugSuffix: string;
  /** Number of peer URLs used to infer this template. */
  peerCount: number;
};

const MIN_PEERS_FOR_TEMPLATE = 2;
const MAX_SLUG_CANDIDATES = 8;
const MAX_PATH_SEGMENTS = 8;

/** RFC-3986-safe slug: lowercase, alnum + hyphens, collapsed, trimmed. */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function commonPrefix(strings: string[]): string {
  if (strings.length === 0) return "";
  let prefix = strings[0]!;
  for (const s of strings.slice(1)) {
    while (prefix && !s.startsWith(prefix)) prefix = prefix.slice(0, -1);
    if (!prefix) break;
  }
  return prefix;
}

function commonSuffix(strings: string[]): string {
  if (strings.length === 0) return "";
  let suffix = strings[0]!;
  for (const s of strings.slice(1)) {
    while (suffix && !s.endsWith(suffix)) suffix = suffix.slice(1);
    if (!suffix) break;
  }
  return suffix;
}

/**
 * Adopt an affix only if it ends at a token boundary (hyphen/underscore/dot).
 * Prevents 1-char coincidences like "12w" + "36w" → "w" suffix being applied
 * to unrelated slugs.
 */
function safeSlugPrefix(raw: string): string {
  if (!raw) return "";
  // Require ending with a separator AND ≥ 2 alphanumeric chars before it.
  if (!/[-_.]$/.test(raw)) return "";
  const stripped = raw.replace(/[-_.]+$/, "");
  if (stripped.length < 2) return "";
  return raw;
}

function safeSlugSuffix(raw: string): string {
  if (!raw) return "";
  if (!/^[-_.]/.test(raw)) return "";
  const stripped = raw.replace(/^[-_.]+/, "");
  if (stripped.length < 2) return "";
  return raw;
}

function isSlugLike(s: string): boolean {
  if (!s) return false;
  if (s.length < 2 || s.length > 96) return false;
  return /^[a-z0-9][a-z0-9._-]*$/i.test(s);
}

type Parsed = { origin: string; segments: string[]; endsWithPdf: boolean };

function parseUrl(raw: string): Parsed | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const segs = u.pathname.split("/").filter(Boolean);
    if (segs.length === 0 || segs.length > MAX_PATH_SEGMENTS) return null;
    return {
      origin: `https://${u.hostname.toLowerCase()}`,
      segments: segs,
      endsWithPdf: /\.pdf$/i.test(segs[segs.length - 1] ?? ""),
    };
  } catch {
    return null;
  }
}

/**
 * Infer a URL template from peer URLs. Returns null if peers don't share enough
 * structure to be useful (different hosts, different path lengths, etc.).
 *
 * Strategy:
 *   1. Parse all URLs, drop invalid.
 *   2. Group by (origin, segment count). Pick the largest group with ≥ MIN_PEERS.
 *   3. For each segment position, if all peers share the same value → literal.
 *      Otherwise → slug placeholder.
 *   4. Compute slug prefix/suffix across the variable slot(s) so candidate slugs
 *      can mimic the peer style (e.g. all peers begin with "light-projects-").
 */
export function inferUrlTemplate(urls: ReadonlyArray<string>): UrlTemplate | null {
  const parsed = urls
    .map(parseUrl)
    .filter((p): p is Parsed => p !== null);
  if (parsed.length < MIN_PEERS_FOR_TEMPLATE) return null;

  type Group = { origin: string; len: number; items: Parsed[] };
  const groups = new Map<string, Group>();
  for (const p of parsed) {
    const k = `${p.origin}|${p.segments.length}`;
    const g = groups.get(k);
    if (g) g.items.push(p);
    else groups.set(k, { origin: p.origin, len: p.segments.length, items: [p] });
  }

  let best: Group | null = null;
  for (const g of groups.values()) {
    if (g.items.length < MIN_PEERS_FOR_TEMPLATE) continue;
    if (!best || g.items.length > best.items.length) best = g;
  }
  if (!best) return null;

  const segments: UrlTemplate["segments"] = [];
  const variableValues: string[] = [];

  for (let i = 0; i < best.len; i++) {
    const vals = new Set<string>();
    for (const p of best.items) vals.add(p.segments[i]!);
    if (vals.size === 1) {
      segments.push({ kind: "literal", value: [...vals][0]! });
    } else {
      const all = [...vals];
      // Bail out if values look completely unrelated — too risky to template.
      if (!all.every(isSlugLike)) return null;
      segments.push({ kind: "slug" });
      // Track only the LAST variable slot for prefix/suffix inference (the
      // common case: brand has a stable category path + variable product slug
      // at the end).
      variableValues.length = 0;
      for (const v of all) {
        const bare = best.items[0]!.endsWithPdf && i === best.len - 1
          ? v.replace(/\.pdf$/i, "")
          : v;
        variableValues.push(bare);
      }
    }
  }

  // Require at least one stable segment AND at least one slug slot for a useful
  // template (otherwise every URL would match every fixture).
  const hasSlug = segments.some((s) => s.kind === "slug");
  const hasLiteral = segments.some((s) => s.kind === "literal");
  if (!hasSlug || !hasLiteral) return null;

  return {
    origin: best.origin,
    segments,
    endsWithPdf: best.items.every((p) => p.endsWithPdf),
    slugPrefix: safeSlugPrefix(commonPrefix(variableValues)),
    slugSuffix: safeSlugSuffix(commonSuffix(variableValues)),
    peerCount: best.items.length,
  };
}

export type FixtureSlugInput = {
  productName?: string | null;
  model?: string | null;
  manufacturer?: string | null;
};

/**
 * Build candidate slug strings for a fixture, ordered from most-likely
 * (full product name) to most-aggressive (model fragments). Honors the
 * peer-derived prefix/suffix so candidate URLs look like the brand's
 * existing URLs.
 */
export function buildCandidateSlugs(
  fixture: FixtureSlugInput,
  template: Pick<UrlTemplate, "slugPrefix" | "slugSuffix">
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string | null | undefined): void => {
    if (!raw) return;
    const slug = slugify(raw);
    if (!slug || slug.length < 2) return;
    const decorated = applyAffix(slug, template.slugPrefix, template.slugSuffix);
    for (const candidate of [decorated, slug]) {
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      out.push(candidate);
      if (out.length >= MAX_SLUG_CANDIDATES) return;
    }
  };

  push(fixture.productName);
  push(fixture.model);

  // product name + model combos (some sites use both: "spot-light-foo-12w")
  if (fixture.productName && fixture.model) {
    push(`${fixture.productName} ${fixture.model}`);
  }

  // Model-token fragments (drop trailing config codes like " 4548 OEO 1 G")
  if (fixture.model) {
    const tokens = fixture.model.split(/[\s_/-]+/).filter(Boolean);
    if (tokens.length > 1) push(tokens[0]!);
  }

  return out.slice(0, MAX_SLUG_CANDIDATES);
}

function applyAffix(slug: string, prefix: string, suffix: string): string {
  let s = slug;
  // Avoid double-prefixing if the slug already starts with the brand prefix.
  if (prefix && !s.startsWith(prefix)) s = `${prefix}${s}`;
  if (suffix && !s.endsWith(suffix)) s = `${s}${suffix}`;
  return s;
}

/** Materialize candidate URLs from a template + a fixture. Dedupes preserving order. */
export function materializeUrlTemplate(
  template: UrlTemplate,
  fixture: FixtureSlugInput
): string[] {
  const slugs = buildCandidateSlugs(fixture, template);
  if (slugs.length === 0) return [];

  const out: string[] = [];
  const seen = new Set<string>();
  for (const slug of slugs) {
    const path = template.segments
      .map((s) => (s.kind === "literal" ? s.value : template.endsWithPdf ? `${slug}.pdf` : slug))
      .join("/");
    const url = `${template.origin}/${path}${template.endsWithPdf ? "" : "/"}`;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

/** Pretty-print template for trace logs. */
export function formatUrlTemplate(template: UrlTemplate): string {
  const path = template.segments
    .map((s) => (s.kind === "literal" ? s.value : template.endsWithPdf ? "{slug}.pdf" : "{slug}"))
    .join("/");
  return `${template.origin}/${path}${template.endsWithPdf ? "" : "/"}`;
}
