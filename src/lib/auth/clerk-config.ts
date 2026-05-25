/** Synthetic user id when Clerk is disabled (local dev without auth). */
export const DEV_USER_ID = "local-dev-user";

function looksLikeClerkKey(value: string, kind: "pk" | "sk"): boolean {
  const prefix = kind === "pk" ? /^pk_(test|live)_/ : /^sk_(test|live)_/;
  return prefix.test(value) && value.length > 24;
}

/**
 * Clerk is opt-in: both keys must look valid. Invalid or placeholder keys are treated as
 * disabled so `clerkMiddleware` / `ClerkProvider` never initialize with bad config.
 */
export function isClerkEnabled(): boolean {
  const publishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim() ?? "";
  const secretKey = process.env.CLERK_SECRET_KEY?.trim() ?? "";
  if (!publishableKey || !secretKey) return false;
  return (
    looksLikeClerkKey(publishableKey, "pk") && looksLikeClerkKey(secretKey, "sk")
  );
}
