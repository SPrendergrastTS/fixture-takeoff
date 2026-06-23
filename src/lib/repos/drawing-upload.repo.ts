import { db } from "@/lib/repos/db";

export type DrawingUploadRow = {
  id: string;
  storedFileId: string;
  originalFileName: string;
  pageCount: number | null;
  label: string | null;
  organizationId: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type DrawingUploadWithSchedule = DrawingUploadRow & {
  fixtureSchedule: { id: string; committedAt: Date } | null;
};

export type DrawingUploadWithRelations = DrawingUploadWithSchedule & {
  storedFile: {
    id: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
  } | null;
};

export async function createDrawingUpload(data: {
  storedFileId: string;
  originalFileName: string;
  pageCount?: number | null;
  label?: string | null;
  organizationId?: string | null;
  createdById?: string | null;
}): Promise<DrawingUploadRow> {
  return db.drawingUpload.create({
    data: {
      storedFileId: data.storedFileId,
      originalFileName: data.originalFileName,
      pageCount: data.pageCount ?? null,
      label: data.label ?? null,
      organizationId: data.organizationId ?? null,
      createdById: data.createdById ?? null,
    },
  });
}

export async function getDrawingUploadById(id: string): Promise<DrawingUploadWithRelations | null> {
  return db.drawingUpload.findUnique({
    where: { id },
    include: {
      storedFile: {
        select: { id: true, originalName: true, mimeType: true, sizeBytes: true },
      },
      fixtureSchedule: { select: { id: true, committedAt: true } },
    },
  }) as Promise<DrawingUploadWithRelations | null>;
}

export async function updateDrawingUploadPageCount(id: string, pageCount: number) {
  return db.drawingUpload.update({
    where: { id },
    data: { pageCount },
  });
}

export async function listRecentDrawingUploads(input: {
  createdById?: string | null;
  organizationId?: string | null;
  limit?: number;
}): Promise<DrawingUploadWithSchedule[]> {
  const where: Record<string, string> = {};
  if (input.organizationId?.trim()) {
    where.organizationId = input.organizationId.trim();
  } else if (input.createdById?.trim()) {
    where.createdById = input.createdById.trim();
  }

  return db.drawingUpload.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: input.limit ?? 20,
    include: {
      fixtureSchedule: { select: { id: true, committedAt: true } },
    },
  }) as Promise<DrawingUploadWithSchedule[]>;
}
