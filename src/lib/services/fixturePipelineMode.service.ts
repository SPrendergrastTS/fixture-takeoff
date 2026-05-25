/**
 * Lean slate test mode — intake + spec-searcher only; legacy agent stack disabled.
 *
 * Enabled by default. Set `LEAN_FIXTURE_PIPELINE=0` to restore the legacy pipeline.
 */

export const LEAN_FIXTURE_PIPELINE_ACTIVE_WARNING =
  "Lean fixture pipeline active — Document Intake + Spec Searcher only (legacy extraction disabled).";

export const LEGACY_FIXTURE_PIPELINE_DISABLED_MESSAGE =
  "Legacy fixture extraction is disabled while the lean pipeline is active (LEAN_FIXTURE_PIPELINE=0 to restore).";

export class LegacyFixturePipelineDisabledError extends Error {
  constructor(message = LEGACY_FIXTURE_PIPELINE_DISABLED_MESSAGE) {
    super(message);
    this.name = "LegacyFixturePipelineDisabledError";
  }
}

/** True unless LEAN_FIXTURE_PIPELINE is explicitly 0 or false. */
export function isLeanFixturePipelineEnabled(): boolean {
  const explicit = process.env.LEAN_FIXTURE_PIPELINE?.trim().toLowerCase();
  if (explicit === "0" || explicit === "false") return false;
  return true;
}

export function assertLegacyFixturePipelineAllowed(): void {
  if (isLeanFixturePipelineEnabled()) {
    throw new LegacyFixturePipelineDisabledError();
  }
}
