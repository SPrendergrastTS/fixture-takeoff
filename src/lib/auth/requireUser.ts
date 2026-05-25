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
 * When Clerk is disabled (missing or invalid keys) we treat the developer as a synthetic
 * single user (`local-dev-user`). Set valid Clerk keys to flip auth back on.
 */
import { auth } from "@clerk/nextjs/server";

import { DEV_USER_ID, isClerkEnabled } from "@/lib/auth/clerk-config";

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

export async function requireUserId(): Promise<AuthorizedResult | UnauthorizedResult> {
  if (!isClerkEnabled()) {
    return { ok: true, userId: DEV_USER_ID };
  }
  const { userId } = await auth();
  if (!userId) return UNAUTHORIZED;
  return { ok: true, userId };
}
