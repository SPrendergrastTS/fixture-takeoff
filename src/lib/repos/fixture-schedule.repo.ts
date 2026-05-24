import { prisma } from "@/lib/repos/db";

import type { FixtureScheduleLineDraft } from "@/schemas/fixtureSchedule";

export async function getFixtureScheduleByDrawingUploadId(drawingUploadId: string) {
  return prisma.fixtureSchedule.findUnique({
    where: { drawingUploadId },
    include: {
      lines: { orderBy: { sortIndex: "asc" } },
    },
  });
}

export async function listRecentFixtureSchedules(input: {
  organizationId?: string | null;
  limit?: number;
}) {
  const orgId = input.organizationId?.trim();
  return prisma.fixtureSchedule.findMany({
    where: orgId ? { organizationId: orgId } : {},
    orderBy: { committedAt: "desc" },
    take: input.limit ?? 20,
    include: {
      drawingUpload: { select: { id: true, originalFileName: true, label: true } },
      _count: { select: { lines: true } },
    },
  });
}

export async function createFixtureScheduleWithLines(input: {
  drawingUploadId: string;
  extractionRunId: string | null;
  organizationId?: string | null;
  createdById?: string | null;
  lines: FixtureScheduleLineDraft[];
}) {
  return prisma.$transaction(async (tx) => {
    const schedule = await tx.fixtureSchedule.create({
      data: {
        drawingUploadId: input.drawingUploadId,
        extractionRunId: input.extractionRunId,
        organizationId: input.organizationId ?? null,
        createdById: input.createdById ?? null,
      },
    });

    if (input.lines.length > 0) {
      await tx.fixtureScheduleLine.createMany({
        data: input.lines.map((line, sortIndex) => ({
          fixtureScheduleId: schedule.id,
          sortIndex,
          tag: line.tag.trim().toUpperCase(),
          quantity: line.quantity ?? 1,
          description: line.description ?? null,
          manufacturer: line.manufacturer ?? null,
          catalogNumber: line.catalogNumber ?? null,
          model: line.model ?? null,
          lampType: line.lampType ?? null,
          wattage: line.wattage ?? null,
          load: line.load ?? null,
          wattsPerFoot: line.wattsPerFoot ?? null,
          driver: line.driver ?? null,
          voltage: line.voltage ?? null,
          extraFieldsJson:
            line.extraFields && Object.keys(line.extraFields).length > 0
              ? JSON.stringify(line.extraFields)
              : null,
          mounting: line.mounting ?? null,
          dimming: line.dimming ?? null,
          colorTemp: line.colorTemp ?? null,
          lumens: line.lumens ?? null,
          roomOrArea: line.roomOrArea ?? null,
          sheetReference: line.sheetReference ?? null,
          remarks: line.remarks ?? null,
          sourcePageNumbersJson:
            line.sourcePageNumbers && line.sourcePageNumbers.length > 0
              ? JSON.stringify(line.sourcePageNumbers)
              : null,
          confidence: line.confidence ?? null,
          manufacturerEnrichmentJson:
            line.manufacturerEnrichment
              ? JSON.stringify(line.manufacturerEnrichment)
              : null,
        })),
      });
    }

    return tx.fixtureSchedule.findUnique({
      where: { id: schedule.id },
      include: { lines: { orderBy: { sortIndex: "asc" } }, _count: { select: { lines: true } } },
    });
  });
}
