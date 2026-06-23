import { NextResponse } from "next/server";

import { listLocalProjectContextFilesFast } from "@/lib/services/fixture-intake-local/project-context-read.service";

export async function GET(
  _req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  try {
    return Response.json(await listLocalProjectContextFilesFast(documentId));
  } catch (error) {
    const status = statusFromError(error);
    if (status) return NextResponse.json({ error: errorMessage(error) }, { status });
    const message = error instanceof Error ? error.message : "Could not load project files.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const { documentId } = await context.params;

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: "Project file payload could not be read." }, { status: 400 });
  }

  const files = filesFromFormData(formData);
  if (files.length === 0) {
    return NextResponse.json({ error: "At least one project file is required." }, { status: 400 });
  }

  try {
    const { uploadLocalProjectContextFiles } = await import(
      "@/lib/services/fixture-intake-local/project-context.service"
    );
    return Response.json(await uploadLocalProjectContextFiles(documentId, files), { status: 201 });
  } catch (error) {
    const status = statusFromError(error);
    if (status) return NextResponse.json({ error: errorMessage(error) }, { status });
    const message = error instanceof Error ? error.message : "Could not save project files.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

function filesFromFormData(formData: FormData): File[] {
  const files = [
    ...formData.getAll("files"),
    ...formData.getAll("file"),
  ].filter((value): value is File => value instanceof File && value.size > 0);
  const paths = [
    ...formData.getAll("paths"),
    ...formData.getAll("path"),
  ].filter((value): value is string => typeof value === "string");

  return files.map((file, index) => withUploadPath(file, paths[index]));
}

function withUploadPath(file: File, rawPath: string | undefined): File {
  const path = normalizeUploadPath(rawPath);
  if (!path || path === file.name) return file;
  return new File([file], path, { type: file.type, lastModified: file.lastModified });
}

function normalizeUploadPath(path: string | undefined): string | null {
  if (!path) return null;
  const parts = path
    .replace(/\\/g, "/")
    .replace(/^[a-z]:/i, "")
    .replace(/^\/+/, "")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length === 0) return null;
  if (parts.some((part) => part === "." || part === ".." || part.includes("\0"))) return null;
  return parts.join("/");
}

function statusFromError(error: unknown): number | null {
  if (typeof error === "object" && error && "status" in error) {
    const status = Number((error as { status: unknown }).status);
    if (Number.isInteger(status) && status >= 400 && status < 600) return status;
  }
  return null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Request failed.";
}
