import path from "node:path";

import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/generated/prisma/client";

import { getDatabaseUrl } from "@/lib/env";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

const databaseUrl =
  getDatabaseUrl() ?? `file:${path.join(process.cwd(), "prisma", "dev.db")}`;

const adapter = new PrismaBetterSqlite3({ url: databaseUrl });

function createPrismaClient(): PrismaClient {
  return new PrismaClient({ adapter });
}

/**
 * After `prisma generate`, dev HMR can keep a singleton `PrismaClient` that was constructed
 * from an older generated class — new models exist on the fresh class but not on the cached
 * instance, so `prisma.newModel` is undefined. Replace the cache when expected delegates are
 * missing (check the newest models added to the schema).
 */
function isCachedClientCurrent(client: PrismaClient | undefined): client is PrismaClient {
  if (!client) return false;
  const delegates = client as unknown as {
    supplierAgentMemory?: { findUnique?: unknown };
    fixtureAgentMemory?: { findUnique?: unknown };
    fixtureSchedule?: { findMany?: unknown };
    drawingUpload?: { findMany?: unknown };
    fixtureIntakeDocument?: { findMany?: unknown };
  };
  return (
    typeof delegates.supplierAgentMemory?.findUnique === "function" &&
    typeof delegates.fixtureAgentMemory?.findUnique === "function" &&
    typeof delegates.fixtureSchedule?.findMany === "function" &&
    typeof delegates.drawingUpload?.findMany === "function" &&
    typeof delegates.fixtureIntakeDocument?.findMany === "function"
  );
}

export const prisma: PrismaClient = (() => {
  if (isCachedClientCurrent(globalForPrisma.prisma)) {
    return globalForPrisma.prisma;
  }
  const fresh = createPrismaClient();
  if (process.env.NODE_ENV !== "production") {
    globalForPrisma.prisma = fresh;
  } else {
    globalForPrisma.prisma ??= fresh;
  }
  return fresh;
})();
