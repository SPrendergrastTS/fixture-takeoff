/** Marker in enrichment notes when URLs were captured via headless browser navigation. */
export const HEADLESS_OEM_DISCOVERY_NOTE =
  "Discovered via headless OEM site navigation (Cloudflare blocks server fetch).";

export function isHeadlessOemDiscovery(input: {
  notes?: string | null;
}): boolean {
  return (input.notes ?? "").includes(HEADLESS_OEM_DISCOVERY_NOTE);
}

export function isUserProvidedManufacturerEnrichment(
  notes?: string | null
): boolean {
  return (notes ?? "").toLowerCase().includes("user-provided");
}

/** True when OEM URLs were verified (not synthesized / guessed by the LLM). */
export function shouldPersistOemUrls(input: {
  notes?: string | null;
  proofCaptureOutcome?: string | null;
  proofPageStoredFileId?: string | null;
  proofPageUrl?: string | null;
  proofImageStoredFileId?: string | null;
  proofGuideImageStoredFileIds?: readonly string[] | null;
  modelMatchOnPage?: boolean;
  status?: string;
  modelConfigurationCompleteness?: number | null;
}): boolean {
  if (isUserProvidedManufacturerEnrichment(input.notes)) return true;
  if (isHeadlessOemDiscovery(input)) return true;
  if (input.proofCaptureOutcome === "ok") return true;
  if (
    input.proofPageStoredFileId ||
    input.proofPageUrl?.trim() ||
    input.proofImageStoredFileId ||
    input.proofGuideImageStoredFileIds?.length
  ) {
    return true;
  }
  if ((input.modelConfigurationCompleteness ?? 0) > 0) return true;
  if (
    (input.status === "verified" || input.status === "incomplete") &&
    input.modelMatchOnPage
  ) {
    return true;
  }
  return false;
}
