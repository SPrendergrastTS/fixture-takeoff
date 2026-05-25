import { z } from "zod";

const trimmed = z.string().trim();

/** How a procurement agent should navigate a manufacturer's official site. */
export const manufacturerNavigationStrategySchema = z.enum([
  "search_first",
  "sitemap_index",
  "url_template",
  "headless_browse",
  "configurator",
  "acuity_headless",
]);

export type ManufacturerNavigationStrategy = z.infer<
  typeof manufacturerNavigationStrategySchema
>;

export const manufacturerSiteProfileSchema = z.object({
  /** Registrable domain without www (e.g. acuitybrands.com). */
  domain: trimmed.max(120),
  /** Primary navigation strategy for this OEM site. */
  strategy: manufacturerNavigationStrategySchema,
  /** Optional site-search URL template with `{query}` placeholder. */
  searchUrlTemplate: trimmed.max(512).nullable().optional(),
  /** CSS selectors for spec-sheet download buttons (headless browse). */
  specDownloadSelectors: z.array(trimmed.max(120)).max(8).optional(),
  /** Known configurator URL path hints. */
  configuratorPathHint: trimmed.max(240).nullable().optional(),
  /** Human-readable notes for LLM prompts. */
  notes: trimmed.max(400).nullable().optional(),
  /** Where this profile came from. */
  source: z.enum(["builtin", "memory", "probe", "hitl"]).default("builtin"),
});

export type ManufacturerSiteProfile = z.infer<typeof manufacturerSiteProfileSchema>;

/** Built-in profiles for common lighting OEM domains. */
export const BUILTIN_MANUFACTURER_SITE_PROFILES: readonly ManufacturerSiteProfile[] = [
  {
    domain: "acuitybrands.com",
    strategy: "acuity_headless",
    source: "builtin",
    notes: "Acuity Brands family — use headless site search.",
  },
  {
    domain: "lithonia.com",
    strategy: "acuity_headless",
    source: "builtin",
  },
  {
    domain: "we-ef.com",
    strategy: "headless_browse",
    source: "builtin",
    notes: "WE-EF product pages often hide spec PDFs behind JS Downloads.",
  },
  {
    domain: "gothamlighting.com",
    strategy: "acuity_headless",
    source: "builtin",
  },
  {
    domain: "peerlesslighting.com",
    strategy: "acuity_headless",
    source: "builtin",
    notes: "Peerless catalog lives on acuitybrands.com — headless search for spec PDF.",
  },
];

export function domainSlugForProfile(domain: string): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}
