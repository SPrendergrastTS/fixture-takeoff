import { prisma } from "@/lib/repos/db";

export async function listStoredFiles() {
  return prisma.storedFile.findMany({
    orderBy: { createdAt: "desc" },
  });
}

export async function findStoredFileById(id: string) {
  return prisma.storedFile.findUnique({ where: { id } });
}

export async function createStoredFile(data: {
  originalName: string;
  storedPath: string;
  mimeType: string;
  sizeBytes: number;
}) {
  return prisma.storedFile.create({ data });
}

export async function deleteStoredFileById(id: string) {
  return prisma.storedFile.delete({ where: { id } });
}
