import { db } from "@/lib/repos/db";

export async function listStoredFiles() {
  return db.storedFile.findMany({
    orderBy: { createdAt: "desc" },
  });
}

export async function findStoredFileById(id: string) {
  return db.storedFile.findUnique({ where: { id } });
}

export async function createStoredFile(data: {
  originalName: string;
  storedPath: string;
  mimeType: string;
  sizeBytes: number;
}) {
  return db.storedFile.create({ data });
}

export async function deleteStoredFileById(id: string) {
  return db.storedFile.delete({ where: { id } });
}
