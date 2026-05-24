/**
 * Server-action defense in depth. `proxy.ts` already enforces auth at the request layer,
 * but every server action also calls {@link requireUserId} so a future routing/proxy
 * mistake never leaks a writable surface. The returned `userId` is the place to thread
 * `createdBy/updatedBy` once those columns are tightened to NOT NULL.
 *
 * Returns a Result instead of throwing so each action can surface a structured response
 * (every action's return type already includes `{ ok: false; error: string }`). Throwing
 * propagated as an unhandled exception to the client, which is hostile UX.
 *
 * Keyless dev mode: when `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` is unset we treat the local
 * developer as a synthetic single user (`local-dev-user`). This mirrors `proxy.ts`, which
 * already skips `auth.protect()` in the same condition. Set real Clerk keys (any
 * environment that does, including production) to flip both layers back on.
 */
import { auth } from "@clerk/nextjs/server";

export type AuthorizedResult = { ok: true; userId: string };
/**
 * `code` is the stable machine key UIs check for special handling (e.g. rendering a
 * sign-in CTA). `error` is the user-visible sentence — kept friendly so generic toast or
 * chat renderers that only display `error` are already useful.
 */
export type UnauthorizedResult = {
  ok: false;
  error: string;
  code: "unauthorized";
};

const UNAUTHORIZED: UnauthorizedResult = {
  ok: false,
  error: "You're not signed in. Open the avatar in the sidebar and choose Sign in to continue.",
  code: "unauthorized",
};

/**
 * Stable userId for the keyless-dev / no-Clerk-key path. Anything later that joins on
 * `userId` (audit columns, per-user data) will key on this single ID for every local
 * developer — fine for dev, deliberately ugly so it never escapes to production.
 */
const DEV_USER_ID = "local-dev-user";

function isClerkConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim());
}

export async function requireUserId(): Promise<AuthorizedResult | UnauthorizedResult> {
  if (!isClerkConfigured()) {
    return { ok: true, userId: DEV_USER_ID };
  }
  const { userId } = await auth();
  if (!userId) return UNAUTHORIZED;
  return { ok: true, userId };
}
