/** Encode a fixture id for use in URL path segments (handles slashes in ids). */
export function encodeFixtureIdForUrl(fixtureId: string): string {
  return encodeURIComponent(fixtureId);
}

/** Flat storage directory name — no nested paths from slash-containing ids. */
export function sanitizeFixtureIdForStorage(fixtureId: string): string {
  return fixtureId.replace(/[/\\:]/g, "_");
}

/** Slug fragment for generated fixture ids (tag, model, etc.). */
export function slugForFixtureIdPart(value: string): string {
  return value.replace(/[/\\:]/g, "-").replace(/\s+/g, " ").trim();
}
