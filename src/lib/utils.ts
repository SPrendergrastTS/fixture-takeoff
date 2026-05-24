import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const KM_TO_MI = 0.621371192237334;
const KM_TO_FT = 3280.83989501312;

const EARTH_RADIUS_KM = 6371.0088;

/** Great-circle distance between two WGS84 points, in kilometers. */
export function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  if (
    !Number.isFinite(lat1) ||
    !Number.isFinite(lon1) ||
    !Number.isFinite(lat2) ||
    !Number.isFinite(lon2)
  ) {
    return Number.NaN;
  }
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/** Great-circle distance stored in km → US customary (ft under ~0.1 mi, else mi). */
export function formatDistanceKmImperial(km: number): string {
  if (!Number.isFinite(km) || km < 0) return "—";
  const mi = km * KM_TO_MI;
  const ft = km * KM_TO_FT;
  if (mi < 0.1) {
    const rounded = Math.max(0, Math.round(ft));
    if (rounded === 0) return "<1 ft";
    return `${rounded.toLocaleString()} ft`;
  }
  if (mi < 10) return `${mi.toFixed(1)} mi`;
  return `${Math.round(mi).toLocaleString()} mi`;
}

export type RatingStarKind = "full" | "half" | "empty";

/** Five-star display with half-star steps (0–5, rounded to nearest 0.5). */
export function ratingStarsFromScore(rating: number): RatingStarKind[] {
  const r = Math.max(0, Math.min(5, rating));
  const roundedHalf = Math.round(r * 2) / 2;
  const out: RatingStarKind[] = [];
  for (let i = 1; i <= 5; i++) {
    if (roundedHalf >= i) out.push("full");
    else if (roundedHalf >= i - 0.5) out.push("half");
    else out.push("empty");
  }
  return out;
}
