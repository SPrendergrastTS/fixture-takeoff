import os from "node:os";
import path from "node:path";

const DEFAULT_APP_STORAGE_NAME = "Takeoff";

export function legacyWorkspaceStorageRoot(): string {
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "storage");
}

export function takeoffStorageRoot(): string {
  const configured = process.env.TAKEOFF_STORAGE_DIR?.trim();
  if (configured) return path.resolve(configured);

  if (isOneDriveBackedPath(/*turbopackIgnore: true*/ process.cwd())) {
    return path.join(localAppDataRoot(), DEFAULT_APP_STORAGE_NAME, "storage");
  }

  return legacyWorkspaceStorageRoot();
}

export function takeoffStoragePath(...segments: string[]): string {
  return path.join(takeoffStorageRoot(), ...segments);
}

export function legacyWorkspaceStoragePath(...segments: string[]): string {
  return path.join(legacyWorkspaceStorageRoot(), ...segments);
}

export function storageReadCandidatePaths(...segments: string[]): string[] {
  const primary = takeoffStoragePath(...segments);
  const legacy = legacyWorkspaceStoragePath(...segments);
  return samePath(primary, legacy) ? [primary] : [primary, legacy];
}

function localAppDataRoot(): string {
  const configured = process.env.LOCALAPPDATA?.trim();
  if (configured) return configured;

  if (process.platform === "win32") {
    return path.join(os.homedir(), "AppData", "Local");
  }

  return path.join(os.homedir(), ".local", "share");
}

function isOneDriveBackedPath(value: string): boolean {
  const normalized = path.resolve(value).toLowerCase();
  return normalized.split(/[\\/]+/).some((segment) => segment.startsWith("onedrive"));
}

function samePath(a: string, b: string): boolean {
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}
