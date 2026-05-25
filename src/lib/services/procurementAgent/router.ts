/**
 * Brand-aware router — selects navigation strategy before per-fixture lookup.
 */

import { getFixtureManufacturerRulesPromptBlock } from "@/lib/services/fixtureAgentMemory.service";
import {
  lookupKnownManufacturerDomain,
  registrableDomain,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  BUILTIN_MANUFACTURER_SITE_PROFILES,
  domainSlugForProfile,
  type ManufacturerNavigationStrategy,
  type ManufacturerSiteProfile,
  manufacturerSiteProfileSchema,
} from "@/schemas/manufacturerSiteProfile";
import type { OfficialManufacturerSite } from "@/schemas/fixtureManufacturerEnrichment";
import {
  loadPersistedProcurementMetrics,
  recommendStrategyFromProcurementMetrics,
} from "@/lib/services/procurementAgent/metrics";

/** Peerless, Gotham, Lithonia, etc. — catalog + spec PDFs on acuitybrands.com. */
export function siteUsesAcuityCatalog(site: Pick<OfficialManufacturerSite, "allowedDomains">): boolean {
  return site.allowedDomains.some((d) =>
    d.replace(/^www\./, "").toLowerCase().includes("acuitybrands.com")
  );
}

function profileFromMemoryRule(
  domain: string,
  key: string,
  instruction: string
): ManufacturerSiteProfile | null {
  const slug = domainSlugForProfile(domain);
  if (key === `mfr_product_path_${slug}` || key === `mfr_spec_path_${slug}`) {
    return manufacturerSiteProfileSchema.parse({
      domain,
      strategy: "url_template",
      source: "memory",
      notes: instruction.slice(0, 400),
    });
  }
    if (key === `mfr_hitl_official_domain`) {
    return manufacturerSiteProfileSchema.parse({
      domain,
      strategy: "search_first",
      source: "memory",
      notes: instruction.slice(0, 400),
    });
  }
  if (key.startsWith("mfr_site_profile_")) {
    const strategyMatch = /Use ([a-z_]+) navigation/i.exec(instruction);
    const strategy = (strategyMatch?.[1] ?? "search_first") as ManufacturerNavigationStrategy;
    return manufacturerSiteProfileSchema.parse({
      domain,
      strategy,
      source: "memory",
      notes: instruction.slice(0, 400),
    });
  }
  return null;
}

async function profileFromOrgMemory(
  domain: string,
  organizationId?: string | null
): Promise<ManufacturerSiteProfile | null> {
  const block = await getFixtureManufacturerRulesPromptBlock(organizationId);
  if (!block.trim()) return null;
  // Memory is injected as prompt text; infer url_template when path patterns present.
  if (
    block.includes("{product-slug}") ||
    block.includes("{spec-document}") ||
    block.includes("URL pattern")
  ) {
    return manufacturerSiteProfileSchema.parse({
      domain,
      strategy: "url_template",
      source: "memory",
      notes: "Organization memory includes URL path templates for this domain.",
    });
  }
  return null;
}

function builtinProfileForDomain(domain: string): ManufacturerSiteProfile | null {
  const norm = domain.replace(/^www\./, "").toLowerCase();
  for (const p of BUILTIN_MANUFACTURER_SITE_PROFILES) {
    const d = p.domain.replace(/^www\./, "").toLowerCase();
    if (norm === d || norm.endsWith(`.${d}`)) return { ...p, domain: norm };
  }
  if (norm.includes("acuitybrands") || norm.includes("lithonia")) {
    return manufacturerSiteProfileSchema.parse({
      domain: norm,
      strategy: "acuity_headless",
      source: "builtin",
    });
  }
  return null;
}

/** Resolve site profile for an official manufacturer domain. */
export async function resolveManufacturerSiteProfile(input: {
  site: OfficialManufacturerSite;
  manufacturerDisplayName?: string | null;
  organizationId?: string | null;
}): Promise<ManufacturerSiteProfile> {
  const domain =
    registrableDomain(input.site.officialDomain) ??
    input.site.officialDomain.replace(/^www\./, "").toLowerCase();

  if (siteUsesAcuityCatalog(input.site)) {
    return manufacturerSiteProfileSchema.parse({
      domain,
      strategy: "acuity_headless",
      source: "builtin",
      notes: "Acuity Brands catalog site — headless search opens Spec Sheets and captures the PDF.",
    });
  }

  const fromBuiltin = builtinProfileForDomain(domain);
  if (fromBuiltin) return fromBuiltin;

  const knownDomain = lookupKnownManufacturerDomain(
    input.manufacturerDisplayName ?? ""
  );
  if (knownDomain && knownDomain.replace(/^www\./, "").toLowerCase() === domain) {
    const fromKnown = builtinProfileForDomain(domain);
    if (fromKnown) return fromKnown;
  }

  const fromMemory = await profileFromOrgMemory(domain, input.organizationId);
  if (fromMemory) return fromMemory;

  const metricSummaries = await loadPersistedProcurementMetrics();
  const fromMetrics = recommendStrategyFromProcurementMetrics(domain, metricSummaries);
  if (fromMetrics) {
    return manufacturerSiteProfileSchema.parse({
      domain,
      strategy: fromMetrics,
      source: "memory",
      notes: "Strategy selected from persisted procurement metrics for this domain.",
    });
  }

  return manufacturerSiteProfileSchema.parse({
    domain,
    strategy: "search_first",
    source: "probe",
  });
}

export { profileFromMemoryRule, domainSlugForProfile };
