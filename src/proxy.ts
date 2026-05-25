/**
 * Next.js 16 renamed `middleware.ts` to `proxy.ts`. When Clerk is disabled we use a
 * no-op handler so invalid/missing keys never reach `@clerk/nextjs`.
 */
import { isClerkEnabled } from "@/lib/auth/clerk-config";
import passthrough from "@/proxy.passthrough";

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};

type ProxyHandler = typeof passthrough;

let clerkHandler: ProxyHandler | null = null;

function getClerkHandler(): ProxyHandler {
  if (!clerkHandler) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    clerkHandler = require("@/proxy.clerk").default as ProxyHandler;
  }
  return clerkHandler;
}

export default function proxy(
  ...args: Parameters<ProxyHandler>
): ReturnType<ProxyHandler> {
  if (!isClerkEnabled()) return passthrough(...args);
  return getClerkHandler()(...args);
}
