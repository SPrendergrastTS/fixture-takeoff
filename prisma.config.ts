import { defineConfig } from "prisma/config";

/**
 * `DATABASE_URL` overrides the local SQLite default so `prisma migrate deploy` in CI / prod
 * hits the actual datasource (Turso libSQL, Postgres, etc.) without further wiring.
 */
export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: process.env.DATABASE_URL?.trim() || "file:./prisma/dev.db",
  },
  migrations: {
    seed: "node prisma/seed.cjs",
  },
});
