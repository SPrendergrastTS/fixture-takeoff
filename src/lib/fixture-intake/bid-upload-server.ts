import { inflateRawSync } from "node:zlib";

import {
  isSupportedBidDocumentFile,
  isZipBidUploadFile,
} from "@/lib/fixture-intake/bid-upload";

const CENTRAL_DIRECTORY_FILE_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const LOCAL_FILE_HEADER = 0x04034b50;
const MAX_EOCD_SEARCH_BYTES = 65_557;
const MAX_ZIP_ENTRIES = 2_000;
const MAX_NESTED_ZIP_DEPTH = 4;
const ZIP_UTF8_FLAG = 0x0800;

export async function bidUploadFilesFromFormData(formData: FormData): Promise<File[]> {
  const files = filesFromFormData(formData);
  const expanded: File[] = [];

  for (const file of dedupeFiles(files)) {
    if (!isZipBidUploadFile(file)) {
      expanded.push(file);
      continue;
    }

    const extracted = await extractSupportedBidFilesFromZip(file);
    expanded.push(...(extracted.length > 0 ? extracted : [file]));
  }

  return dedupeFiles(expanded);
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

export async function extractSupportedBidFilesFromZip(
  zipFile: File,
  depth = 0
): Promise<File[]> {
  const bytes = new Uint8Array(await zipFile.arrayBuffer());
  const view = dataView(bytes);
  const eocdOffset = findEndOfCentralDirectory(bytes, view);
  if (eocdOffset < 0) return [];

  const entryCount = Math.min(view.getUint16(eocdOffset + 10, true), MAX_ZIP_ENTRIES);
  const directorySize = view.getUint32(eocdOffset + 12, true);
  const directoryOffset = view.getUint32(eocdOffset + 16, true);
  if (directoryOffset + directorySize > bytes.byteLength) return [];

  const rootName = zipFile.name.replace(/[\\/]+$/g, "").replace(/\.zip$/i, "") || "zip";
  const files: File[] = [];
  let cursor = directoryOffset;

  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > bytes.byteLength) break;
    if (view.getUint32(cursor, true) !== CENTRAL_DIRECTORY_FILE_HEADER) break;

    const flags = view.getUint16(cursor + 8, true);
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const filenameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + filenameLength;
    if (nameEnd > bytes.byteLength) break;

    const entryPath = normalizeZipEntryPath(decodeZipEntryName(bytes.subarray(nameStart, nameEnd), flags));
    cursor = nameEnd + extraLength + commentLength;

    if (
      !entryPath ||
      (!isSupportedBidDocumentFile({ name: entryPath, type: "" }) &&
        !isZipBidUploadFile({ name: entryPath, type: "" }))
    ) {
      continue;
    }

    const entryBytes = inflateZipEntry({
      bytes,
      view,
      compressionMethod,
      compressedSize,
      localHeaderOffset,
      uncompressedSize,
    });
    if (!entryBytes || entryBytes.byteLength === 0) continue;

    const uploadPath = zipEntryUploadPath(rootName, entryPath);
    if (depth < MAX_NESTED_ZIP_DEPTH && isZipBidUploadFile({ name: uploadPath, type: "" })) {
      files.push(
        ...(await extractSupportedBidFilesFromZip(
          new File([arrayBufferForFile(entryBytes)], uploadPath, {
            type: "application/zip",
            lastModified: zipFile.lastModified,
          }),
          depth + 1
        ))
      );
      continue;
    }

    if (!isSupportedBidDocumentFile({ name: entryPath, type: "" })) continue;

    files.push(
      new File([arrayBufferForFile(entryBytes)], uploadPath, {
        type: mimeTypeForBidFile(uploadPath),
        lastModified: zipFile.lastModified,
      })
    );
  }

  return files;
}

function inflateZipEntry({
  bytes,
  view,
  compressionMethod,
  compressedSize,
  localHeaderOffset,
  uncompressedSize,
}: {
  bytes: Uint8Array;
  view: DataView;
  compressionMethod: number;
  compressedSize: number;
  localHeaderOffset: number;
  uncompressedSize: number;
}): Uint8Array | null {
  if (localHeaderOffset + 30 > bytes.byteLength) return null;
  if (view.getUint32(localHeaderOffset, true) !== LOCAL_FILE_HEADER) return null;

  const filenameLength = view.getUint16(localHeaderOffset + 26, true);
  const extraLength = view.getUint16(localHeaderOffset + 28, true);
  const dataStart = localHeaderOffset + 30 + filenameLength + extraLength;
  const dataEnd = dataStart + compressedSize;
  if (dataEnd > bytes.byteLength) return null;

  const compressedBytes = bytes.subarray(dataStart, dataEnd);
  if (compressionMethod === 0) return compressedBytes;
  if (compressionMethod !== 8) return null;

  const inflated = inflateRawSync(compressedBytes);
  if (uncompressedSize > 0 && inflated.byteLength !== uncompressedSize) return null;
  return inflated;
}

function findEndOfCentralDirectory(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.byteLength - MAX_EOCD_SEARCH_BYTES);
  for (let offset = bytes.byteLength - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === END_OF_CENTRAL_DIRECTORY) return offset;
  }
  return -1;
}

function decodeZipEntryName(bytes: Uint8Array, flags: number): string {
  const decoder = new TextDecoder(flags & ZIP_UTF8_FLAG ? "utf-8" : "utf-8", { fatal: false });
  return decoder.decode(bytes);
}

function normalizeZipEntryPath(path: string): string | null {
  const normalized = normalizeUploadPath(path);
  if (!normalized || normalized.endsWith("/")) return null;

  const parts = normalized.split("/");
  if (parts[0]?.toLowerCase() === "__macosx") return null;
  if (parts.some((part) => part === "__MACOSX" || part.startsWith("._"))) return null;
  if (parts.at(-1)?.toLowerCase() === ".ds_store") return null;
  return normalized;
}

function zipEntryUploadPath(rootName: string, entryPath: string): string {
  const rootLeaf = rootName.split("/").at(-1)?.toLowerCase();
  const entryParts = entryPath.split("/");
  if (rootLeaf && entryParts[0]?.toLowerCase() === rootLeaf && entryParts.length > 1) {
    return `${rootName}/${entryParts.slice(1).join("/")}`;
  }
  return `${rootName}/${entryPath}`;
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

function mimeTypeForBidFile(name: string): string {
  const normalized = name.toLowerCase();
  if (normalized.endsWith(".pdf")) return "application/pdf";
  if (normalized.endsWith(".tsv")) return "text/tab-separated-values";
  if (normalized.endsWith(".csv")) return "text/csv";
  if (normalized.endsWith(".txt")) return "text/plain";
  if (normalized.endsWith(".md")) return "text/markdown";
  if (normalized.endsWith(".json")) return "application/json";
  if (normalized.endsWith(".docx")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (normalized.endsWith(".xlsx")) {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  if (normalized.endsWith(".xlsm")) {
    return "application/vnd.ms-excel.sheet.macroEnabled.12";
  }
  if (normalized.endsWith(".eml")) return "message/rfc822";
  if (normalized.endsWith(".msg")) return "application/vnd.ms-outlook";
  return "";
}

function dataView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function arrayBufferForFile(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function dedupeFiles(files: File[]): File[] {
  const seen = new Set<string>();
  const out: File[] = [];
  for (const file of files) {
    const key = `${file.name}\0${file.size}\0${file.type}\0${file.lastModified}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(file);
  }
  return out;
}
