import { z } from "zod";

const trimmed = z.string().trim();

export const fixtureAgentStandingRuleSchema = z.object({
  key: trimmed.max(48),
  title: trimmed.max(160),
  instruction: trimmed.max(800),
  promotedAt: trimmed.max(40),
  /** Drawing uploads that contributed evidence before promotion. */
  sourceDrawingIds: z.array(trimmed.max(80)).max(30),
});

export const fixtureAgentMemoryPendingSchema = z.object({
  title: trimmed.max(160),
  instruction: trimmed.max(800),
  sources: z.array(trimmed.max(80)).max(40),
});

export const fixtureAgentMemoryPayloadV1Schema = z.object({
  version: z.literal(1),
  standingRules: z.array(fixtureAgentStandingRuleSchema).max(24),
  /** Keys not yet promoted: pattern key -> evidence list */
  pendingByKey: z.record(z.string(), fixtureAgentMemoryPendingSchema),
});

export type FixtureAgentMemoryPayloadV1 = z.infer<typeof fixtureAgentMemoryPayloadV1Schema>;
export type FixtureAgentStandingRule = z.infer<typeof fixtureAgentStandingRuleSchema>;

/** Global cross-tenant takeoff + manufacturer memory. */
export const FIXTURE_AGENT_MEMORY_ROW_ID = "global" as const;

export function fixtureAgentMemoryOrgRowId(organizationId: string): string {
  const id = organizationId.trim();
  if (!id) throw new Error("organizationId is required for org-scoped fixture memory.");
  return `org:${id}`;
}

export function emptyFixtureAgentMemoryPayload(): FixtureAgentMemoryPayloadV1 {
  return { version: 1, standingRules: [], pendingByKey: {} };
}

export function parseFixtureAgentMemoryPayload(
  raw: string | null | undefined
): FixtureAgentMemoryPayloadV1 {
  if (!raw?.trim()) return emptyFixtureAgentMemoryPayload();
  try {
    const j = JSON.parse(raw) as unknown;
    const v = fixtureAgentMemoryPayloadV1Schema.safeParse(j);
    return v.success ? v.data : emptyFixtureAgentMemoryPayload();
  } catch {
    return emptyFixtureAgentMemoryPayload();
  }
}
