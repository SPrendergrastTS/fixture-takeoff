const GOOGLE_PLACE_DETAILS = "https://maps.googleapis.com/maps/api/place/details/json";

/**
 * True when Google types or the place title indicate a parking asset (not generic retail POI).
 */
export function isParkingLikeGooglePlace(types: string[], placeName: string | null): boolean {
  const set = new Set(types.map((t) => t.toLowerCase()));
  const nm = (placeName ?? "").toLowerCase();
  if (
    set.has("bank") ||
    set.has("atm") ||
    set.has("restaurant") ||
    set.has("meal_takeaway") ||
    set.has("cafe")
  ) {
    return false;
  }
  if (set.has("parking")) return true;
  const parkingishName =
    /\b(parking|garage|park\s*&\s*ride|park\s+and\s+ride|parking\s+garage|parking\s+deck|parking\s+lot)\b/i.test(
      nm
    ) || /\b(garage|vehicle\s+parking|public\s+parking|parkade)\b/i.test(nm);
  if (parkingishName && (set.has("establishment") || set.has("point_of_interest"))) {
    return true;
  }
  return false;
}

export type GooglePlaceBusinessCard = {
  name: string | null;
  types: string[];
  website: string | null;
};

/** Single Details request: name, types, website (for operator / parking classification). */
export async function fetchGooglePlaceDetailsBusinessCard(
  placeId: string
): Promise<GooglePlaceBusinessCard | null> {
  const id = placeId?.trim();
  if (!id) return null;
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim();
  if (!apiKey) return null;

  const u = new URL(GOOGLE_PLACE_DETAILS);
  u.searchParams.set("place_id", id.slice(0, 512));
  u.searchParams.set("fields", "name,types,website");
  u.searchParams.set("key", apiKey);
  try {
    const res = await fetch(u.toString(), { next: { revalidate: 86_400 } });
    if (!res.ok) return null;
    const j = (await res.json()) as {
      status?: string;
      result?: { name?: string; types?: string[]; website?: string };
    };
    if (j.status !== "OK" || !j.result) return null;
    const name = j.result.name?.trim() || null;
    const types = (j.result.types ?? []).filter((t): t is string => Boolean(t?.trim()));
    const w = j.result.website?.trim();
    const website =
      w && (w.startsWith("http://") || w.startsWith("https://")) ? w.slice(0, 2048) : null;
    return { name, types, website };
  } catch {
    return null;
  }
}

/**
 * Returns the canonical `website` URL from Google Places Details when available.
 * Used to corroborate AI-picked operator websites (same-registrable-domain checks).
 */
export async function fetchGooglePlaceDetailsWebsite(
  placeId: string
): Promise<string | null> {
  const card = await fetchGooglePlaceDetailsBusinessCard(placeId);
  return card?.website ?? null;
}
