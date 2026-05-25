/**
 * Centralized environment variable accessors with hard-fail behavior.
 */

import { isLeanFixturePipelineEnabled } from "@/lib/services/fixturePipelineMode.service";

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

export function getOpenAiApiKey(): string {
  const v = readTrimmed("OPENAI_API_KEY");
  if (!v) {
    throw new MissingEnvError(
      "OPENAI_API_KEY",
      "Set this on the Next.js server for extraction and manufacturer enrichment."
    );
  }
  return v;
}

export function getOpenAiApiKeyOptional(): string | null {
  return readTrimmed("OPENAI_API_KEY");
}

export function isOpenAiConfigured(): boolean {
  return getOpenAiApiKeyOptional() !== null;
}

/**
 * True when headless-Chromium procurement browse is enabled.
 * Enabled by default on Node runtimes; set HEADLESS_RESCUE_ENABLED=0 to disable,
 * or =1 to force on. Edge runtime always off.
 */
export function isHeadlessRescueConfigured(): boolean {
  if (isLeanFixturePipelineEnabled()) return false;
  const explicit = readTrimmed("HEADLESS_RESCUE_ENABLED");
  if (explicit === "0" || explicit?.toLowerCase() === "false") return false;
  if (explicit === "1" || explicit?.toLowerCase() === "true") return true;
  return typeof process !== "undefined" && process.env.NEXT_RUNTIME !== "edge";
}

export function getFixtureScheduleJobSecret(): string | null {
  return readTrimmed("FIXTURE_SCHEDULE_JOB_SECRET");
}

export function getDatabaseUrl(): string | null {
  return readTrimmed("DATABASE_URL");
}
