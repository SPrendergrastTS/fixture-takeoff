import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  legacyWorkspaceStoragePath,
  storageReadCandidatePaths,
  takeoffStoragePath,
} from "@/lib/services/local-storage-root.service";

describe("local storage root", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("honors TAKEOFF_STORAGE_DIR", () => {
    vi.stubEnv("TAKEOFF_STORAGE_DIR", "C:\\takeoff-data");
    vi.spyOn(process, "cwd").mockReturnValue(
      "C:\\Users\\Demo\\OneDrive - Example\\Documents\\Takeoff"
    );

    expect(takeoffStoragePath("local-db.json")).toBe(
      path.resolve("C:\\takeoff-data", "local-db.json")
    );
  });

  it("keeps live writes out of OneDrive by default", () => {
    vi.stubEnv("LOCALAPPDATA", "C:\\Users\\Demo\\AppData\\Local");
    vi.spyOn(process, "cwd").mockReturnValue(
      "C:\\Users\\Demo\\OneDrive - Example\\Documents\\Takeoff"
    );

    expect(takeoffStoragePath("local-db.json")).toBe(
      path.join("C:\\Users\\Demo\\AppData\\Local", "Takeoff", "storage", "local-db.json")
    );
  });

  it("includes the legacy workspace path as a read fallback", () => {
    vi.stubEnv("LOCALAPPDATA", "C:\\Users\\Demo\\AppData\\Local");
    vi.spyOn(process, "cwd").mockReturnValue(
      "C:\\Users\\Demo\\OneDrive - Example\\Documents\\Takeoff"
    );

    expect(storageReadCandidatePaths("local-db.json")).toEqual([
      takeoffStoragePath("local-db.json"),
      legacyWorkspaceStoragePath("local-db.json"),
    ]);
  });
});
