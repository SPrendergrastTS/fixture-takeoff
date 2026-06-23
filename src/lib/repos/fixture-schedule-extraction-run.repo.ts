import { db } from "@/lib/repos/db";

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

export type FixtureScheduleExtractionRunWithUpload = FixtureScheduleExtractionRunRow & {
  drawingUpload: {
    id: string;
    organizationId: string | null;
    originalFileName: string;
    pageCount: number | null;
    fixtureSchedule: { id: string } | null;
  } | null;
};

export async function createFixtureScheduleExtractionRun(
  drawingUploadId: string
): Promise<FixtureScheduleExtractionRunRow> {
  return db.fixtureScheduleExtractionRun.create({
    data: { drawingUploadId, status: "queued" },
  });
}

export async function getFixtureScheduleExtractionRunById(
  id: string
): Promise<FixtureScheduleExtractionRunWithUpload | null> {
  return db.fixtureScheduleExtractionRun.findUnique({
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
  }) as Promise<FixtureScheduleExtractionRunWithUpload | null>;
}

export async function getLatestExtractionRunForDrawingUpload(drawingUploadId: string) {
  return db.fixtureScheduleExtractionRun.findFirst({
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
  return db.fixtureScheduleExtractionRun.update({ where: { id }, data });
}

export async function markFixtureScheduleExtractionRunRunning(id: string): Promise<boolean> {
  const r = await db.fixtureScheduleExtractionRun.updateMany({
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
