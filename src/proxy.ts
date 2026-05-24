/**
 * Next.js 16 renamed `middleware.ts` to `proxy.ts`. This file gates every route behind Clerk
 * by default; carve out exceptions here (not inside server actions) when we need public surfaces.
 */
import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

const isPublicRoute = createRouteMatcher([
  "/api/jobs/fixture-schedule-extraction",
]);

const hasClerkPublishableKey = Boolean(
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim()
);

export default clerkMiddleware(async (auth, req) => {
  if (isPublicRoute(req)) return;
  if (!hasClerkPublishableKey) return;
  await auth.protect();
});

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};
