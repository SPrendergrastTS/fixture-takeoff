/**
 * Centralized environment variable accessors with hard-fail behavior.
 */

import { isLeanFixturePipelineEnabled } from "@/lib/services/fixturePipelineMode.service";
import { getKeyVaultService, isKeyVaultConfigured } from "@/lib/services/keyVault.service";

export class MissingEnvError extends Error {
  readonly envVar: string;
  constructor(envVar: string, hint?: string) {
    super(
      `Missing required environment variable ${envVar}. ${hint ?? ""}`.trim()
    );
    this.name = "MissingEnvError";
    this.envVar = envVar;
  }
}

function readTrimmed(name: string): string | null {
  const v = process.env[name];
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
}

const DEFAULT_OPENAI_KEY_VAULT_SECRET_NAME = "procurement-openai-key";
const DEFAULT_OPENAI_KEY_CACHE_TTL_MS = 5 * 60 * 1000;

let cachedOpenAiApiKey: { value: string; expiresAt: number } | null = null;
let pendingOpenAiApiKey: Promise<string> | null = null;

function getOpenAiKeyVaultSecretName(): string {
  return readTrimmed("AZURE_KEY_VAULT_OPENAI_SECRET_NAME") ?? DEFAULT_OPENAI_KEY_VAULT_SECRET_NAME;
}

function getOpenAiKeyCacheTtlMs(): number {
  const raw = readTrimmed("AZURE_KEY_VAULT_OPENAI_CACHE_TTL_MS");
  if (!raw) return DEFAULT_OPENAI_KEY_CACHE_TTL_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_OPENAI_KEY_CACHE_TTL_MS;
  return parsed;
}

export async function getOpenAiApiKey(): Promise<string> {
  if (!isKeyVaultConfigured()) {
    throw new MissingEnvError(
      "AZURE_KEY_VAULT_NAME",
      "Configure Azure Key Vault for the OpenAI secret."
    );
  }

  const now = Date.now();
  if (cachedOpenAiApiKey && cachedOpenAiApiKey.expiresAt > now) {
    return cachedOpenAiApiKey.value;
  }

  pendingOpenAiApiKey ??= getKeyVaultService().getSecret(getOpenAiKeyVaultSecretName()).then((value) => {
    cachedOpenAiApiKey = {
      value,
      expiresAt: Date.now() + getOpenAiKeyCacheTtlMs(),
    };
    return value;
  });

  try {
    return await pendingOpenAiApiKey;
  } finally {
    pendingOpenAiApiKey = null;
  }
}

export async function ensureOpenAiApiKeyAvailable(): Promise<void> {
  await getOpenAiApiKey();
}

export function getOpenAiApiKeyOptional(): string | null {
  if (!cachedOpenAiApiKey || cachedOpenAiApiKey.expiresAt <= Date.now()) return null;
  return cachedOpenAiApiKey.value;
}

// This is an intent/configuration check, not a permission to skip AI work.
// Required OpenAI steps must call getOpenAiApiKey()/ensureOpenAiApiKeyAvailable()
// so Key Vault or OpenAI failures surface as hard errors.
export function isOpenAiConfigured(): boolean {
  return isKeyVaultConfigured();
}

/**
 * True when headless Chromium may run for product-page preview screenshots.
 * Enabled by default on Node (including lean pipeline); set HEADLESS_PREVIEW_ENABLED=0 to disable.
 */
export function isHeadlessPreviewConfigured(): boolean {
  const explicit = readTrimmed("HEADLESS_PREVIEW_ENABLED");
  if (explicit === "0" || explicit?.toLowerCase() === "false") return false;
  if (explicit === "1" || explicit?.toLowerCase() === "true") return true;
  return typeof process !== "undefined" && process.env.NEXT_RUNTIME !== "edge";
}

/**
 * True when headless-Chromium procurement browse is enabled.
 * Full rescue stays off in lean mode unless HEADLESS_RESCUE_ENABLED=1.
 */
export function isHeadlessRescueConfigured(): boolean {
  if (isLeanFixturePipelineEnabled()) {
    const explicit = readTrimmed("HEADLESS_RESCUE_ENABLED");
    if (explicit === "0" || explicit?.toLowerCase() === "false") return false;
    if (explicit === "1" || explicit?.toLowerCase() === "true") return true;
    // Lean mode: still allow headless rescue when preview is enabled (spec search quality).
    return isHeadlessPreviewConfigured();
  }
  const explicit = readTrimmed("HEADLESS_RESCUE_ENABLED");
  if (explicit === "0" || explicit?.toLowerCase() === "false") return false;
  if (explicit === "1" || explicit?.toLowerCase() === "true") return true;
  return typeof process !== "undefined" && process.env.NEXT_RUNTIME !== "edge";
}

export function getFixtureScheduleJobSecret(): string | null {
  return readTrimmed("FIXTURE_SCHEDULE_JOB_SECRET");
}

