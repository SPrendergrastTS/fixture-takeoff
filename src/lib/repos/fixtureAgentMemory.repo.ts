import { prisma } from "@/lib/repos/db";
import { FIXTURE_AGENT_MEMORY_ROW_ID } from "@/schemas/fixtureAgentMemory";

export async function getFixtureAgentMemoryPayloadJson(
  memoryRowId: string = FIXTURE_AGENT_MEMORY_ROW_ID
): Promise<string | null> {
  const row = await prisma.fixtureAgentMemory.findUnique({
    where: { id: memoryRowId },
  });
  return row?.payloadJson ?? null;
}

export async function upsertFixtureAgentMemoryPayloadJson(
  payloadJson: string,
  memoryRowId: string = FIXTURE_AGENT_MEMORY_ROW_ID
): Promise<void> {
  await prisma.fixtureAgentMemory.upsert({
    where: { id: memoryRowId },
    create: { id: memoryRowId, payloadJson },
    update: { payloadJson },
  });
}
