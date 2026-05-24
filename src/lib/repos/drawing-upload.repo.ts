import { prisma } from "@/lib/repos/db";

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

export async function createDrawingUpload(data: {
  storedFileId: string;
  originalFileName: string;
  pageCount?: number | null;
  label?: string | null;
  organizationId?: string | null;
  createdById?: string | null;
}): Promise<DrawingUploadRow> {
  return prisma.drawingUpload.create({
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

export async function getDrawingUploadById(id: string) {
  return prisma.drawingUpload.findUnique({
    where: { id },
    include: {
      storedFile: {
        select: { id: true, originalName: true, mimeType: true, sizeBytes: true },
      },
      fixtureSchedule: { select: { id: true, committedAt: true } },
    },
  });
}

export async function updateDrawingUploadPageCount(id: string, pageCount: number) {
  return prisma.drawingUpload.update({
    where: { id },
    data: { pageCount },
  });
}

export async function listRecentDrawingUploads(input: {
  createdById?: string | null;
  organizationId?: string | null;
  limit?: number;
}) {
  const where =
    input.organizationId?.trim()
      ? { organizationId: input.organizationId.trim() }
      : input.createdById?.trim()
        ? { createdById: input.createdById.trim() }
        : {};

  return prisma.drawingUpload.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: input.limit ?? 20,
    include: {
      fixtureSchedule: { select: { id: true, committedAt: true } },
    },
  });
}
