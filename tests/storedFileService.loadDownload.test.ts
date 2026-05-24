import { describe, expect, it, vi } from "vitest";

/**
 * Integration-light test for `loadStoredFileForDownload`. We avoid spinning up an actual
 * SQLite instance here (Prisma + migrations from inside vitest is non-trivial) by mocking
 * the single repo function the service depends on; the goal is to lock the path-safety
 * checks and the missing-row / unreadable-blob return contract.
 */

vi.mock("@/lib/repos/stored-file.repo", () => ({
  findStoredFileById: vi.fn(),
  createStoredFile: vi.fn(),
  deleteStoredFileById: vi.fn(),
  listStoredFiles: vi.fn(),
}));

vi.mock("node:fs/promises", async () => {
  return {
    readFile: vi.fn(async () => {
      throw new Error("file not on disk");
    }),
    mkdir: vi.fn(),
    unlink: vi.fn(),
    writeFile: vi.fn(),
  };
});

import { findStoredFileById } from "@/lib/repos/stored-file.repo";
import { loadStoredFileForDownload } from "@/lib/services/stored-file.service";

const findMock = findStoredFileById as unknown as ReturnType<typeof vi.fn>;

describe("loadStoredFileForDownload", () => {
  it("returns null for empty id", async () => {
    expect(await loadStoredFileForDownload("")).toBeNull();
    expect(findMock).not.toHaveBeenCalled();
  });

  it("rejects path traversal characters before hitting the repo", async () => {
    expect(await loadStoredFileForDownload("../etc/passwd")).toBeNull();
    expect(await loadStoredFileForDownload("a/b")).toBeNull();
    expect(findMock).not.toHaveBeenCalled();
  });

  it("returns null when the row is missing", async () => {
    findMock.mockResolvedValueOnce(null);
    expect(await loadStoredFileForDownload("abc123")).toBeNull();
  });

  it("returns null when the blob is unreadable", async () => {
    findMock.mockResolvedValueOnce({
      id: "abc123",
      originalName: "demo.pdf",
      storedPath: "abc123.pdf",
      mimeType: "application/pdf",
      sizeBytes: 100,
      createdAt: new Date(),
    });
    expect(await loadStoredFileForDownload("abc123")).toBeNull();
  });
});
