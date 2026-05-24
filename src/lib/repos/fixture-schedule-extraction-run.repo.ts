import { prisma } from "@/lib/repos/db";

export type FixtureScheduleExtractionRunRow = {
  id: string;
  drawingUploadId: string;
  status: string;
  step: string | null;
  attempt: number;
  lockedAt: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  traceJson: string | null;
  previewJson: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export async function createFixtureScheduleExtractionRun(
  drawingUploadId: string
): Promise<FixtureScheduleExtractionRunRow> {
  return prisma.fixtureScheduleExtractionRun.create({
    data: { drawingUploadId, status: "queued" },
  });
}

export async function getFixtureScheduleExtractionRunById(id: string) {
  return prisma.fixtureScheduleExtractionRun.findUnique({
    where: { id },
    include: {
      drawingUpload: {
        select: {
          id: true,
          organizationId: true,
          originalFileName: true,
          pageCount: true,
          fixtureSchedule: { select: { id: true } },
        },
      },
    },
  });
}

export async function getLatestExtractionRunForDrawingUpload(drawingUploadId: string) {
  return prisma.fixtureScheduleExtractionRun.findFirst({
    where: { drawingUploadId },
    orderBy: { createdAt: "desc" },
  });
}

export async function updateFixtureScheduleExtractionRun(
  id: string,
  data: Partial<{
    status: string;
    step: string | null;
    attempt: number;
    lockedAt: Date | null;
    startedAt: Date | null;
    finishedAt: Date | null;
    traceJson: string | null;
    previewJson: string | null;
    errorCode: string | null;
    errorMessage: string | null;
  }>
): Promise<FixtureScheduleExtractionRunRow> {
  return prisma.fixtureScheduleExtractionRun.update({ where: { id }, data });
}

export async function markFixtureScheduleExtractionRunRunning(id: string): Promise<boolean> {
  const r = await prisma.fixtureScheduleExtractionRun.updateMany({
    where: { id, status: "queued" },
    data: {
      status: "running",
      step: "inventory_pages",
      startedAt: new Date(),
      attempt: { increment: 1 },
    },
  });
  return r.count === 1;
}
