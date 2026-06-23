import type { FixtureSeed } from "@/lib/fixture-intake/types";
import type { ResolvedFixture, SpecFindResult } from "@/lib/services/spec-searcher/types";

export type ModelVerificationStatus = "verified" | "needs_input" | "failed" | "running";

export type ModelVerificationState = {
  status: ModelVerificationStatus;
  label: string;
};

export function modelVerificationState(input: {
  fixture: FixtureSeed;
  specFindResult?: SpecFindResult | null;
  modelConfigureResult?: ResolvedFixture | null;
  running?: boolean;
  queued?: boolean;
}): ModelVerificationState {
  if (input.running || input.queued) {
    return {
      status: "running",
      label: input.queued ? "Model verification queued" : "Model verification running",
    };
  }

  const specFind = input.specFindResult;
  const model = input.modelConfigureResult;
  const fixtureLabel = input.fixture.tag?.trim() || input.fixture.fixtureId;

  if (specFind?.failureReason || specFind?.status === "not_found") {
    return {
      status: "failed",
      label: specFind.failureReason ?? `Spec/model flow failed for ${fixtureLabel}`,
    };
  }

  if (model?.status === "not_found" || model?.status === "conflicting_sources") {
    return {
      status: "failed",
      label:
        model.status === "conflicting_sources"
          ? "Model verification failed because sources conflict"
          : "Model verification failed",
    };
  }

  if (isFullyVerifiedModel(input.fixture, model, specFind)) {
    return {
      status: "verified",
      label: "Model number fully verified",
    };
  }

  if (model && hasOnlyGenericOrderingGuideGap(model)) {
    const explicitInputs = explicitMissingInputsFromModelNumber(model);
    if (explicitInputs.length > 0) {
      return {
        status: "needs_input",
        label: needsInputLabelFor(explicitInputs),
      };
    }

    return {
      status: "failed",
      label:
        "Model verification failed: no exact model number or structured OEM ordering guide was verified",
    };
  }

  if (model?.finalModelNumber?.trim() && !resolvedModelContainsScheduleModel(input.fixture, model)) {
    return {
      status: "needs_input",
      label: "Model verification needs review: resolved model does not include the schedule model",
    };
  }

  return {
    status: "needs_input",
    label: model ? needsInputLabel(model) : "Model verification not complete",
  };
}

function isFullyVerifiedModel(
  fixture: FixtureSeed,
  model: ResolvedFixture | null | undefined,
  specFind?: SpecFindResult | null
): boolean {
  if (!model) return false;
  if (!model.finalModelNumber?.trim()) return false;
  if (modelNumberHasPlaceholder(model.finalModelNumber)) return false;
  if (!resolvedModelContainsScheduleModel(fixture, model)) return false;

  if (model.status === "resolved") {
    if ((model.unresolvedPlaceholders ?? []).length > 0) return false;
    if (model.configuratorMirror?.hasGaps || (model.configuratorMirror?.gapCount ?? 0) > 0) {
      return false;
    }
    return true;
  }

  if (!hasOnlyGenericOrderingGuideGap(model)) return false;
  return exactModelVerified(model, specFind);
}

export function resolvedModelContainsScheduleModel(
  fixture: FixtureSeed,
  model: Pick<ResolvedFixture, "finalModelNumber" | "modelNumberRaw"> | null | undefined
): boolean {
  if (!model?.finalModelNumber?.trim()) return false;

  const scheduleModel = scheduledModelForVerification(fixture);
  if (!scheduleModel) return true;

  const scheduleCompact = compactModelText(scheduleModel);
  if (scheduleCompact.length < 5 || isPlaceholderScheduleModel(scheduleModel)) return true;

  const finalCompact = compactModelText(model.finalModelNumber);
  if (finalCompact.includes(scheduleCompact)) return true;

  const rawCompact = compactModelText(model.modelNumberRaw ?? "");
  if (rawCompact && !finalCompact.includes(rawCompact) && rawCompact.includes(scheduleCompact)) {
    return false;
  }

  return false;
}

function scheduledModelForVerification(fixture: FixtureSeed): string {
  return (
    fixture.modelNumberRaw?.trim() ||
    fixture.modelNumberCleanGuess?.trim() ||
    ""
  );
}

function isPlaceholderScheduleModel(value: string): boolean {
  return /^(?:n\/?a|none|null|tbc|tbd|-|--|unknown)$/i.test(value.trim());
}

function hasOnlyGenericOrderingGuideGap(model: ResolvedFixture | null | undefined): boolean {
  if (!model) return false;

  const mirrorSegments = model.configuratorMirror?.segments ?? [];
  if (mirrorSegments.length > 0) {
    const gapSegments = mirrorSegments.filter((segment) => segment.gap);
    return (
      gapSegments.length > 0 &&
      gapSegments.every((segment) => sameModelToken(segment.name, "ordering_guide"))
    );
  }

  const unresolvedPlaceholders = model.unresolvedPlaceholders ?? [];
  const unresolvedAttributes = Object.entries(model.unresolvedAttributes ?? {}).filter(
    ([, value]) => Boolean(value)
  );
  return (
    (unresolvedPlaceholders.length > 0 || unresolvedAttributes.length > 0) &&
    unresolvedPlaceholders.every((placeholder) =>
      sameModelToken(placeholder.segment, "ordering_guide")
    ) &&
    unresolvedAttributes.every(([segment]) => sameModelToken(segment, "ordering_guide"))
  );
}

function exactModelVerified(
  model: ResolvedFixture,
  specFind: SpecFindResult | null | undefined
): boolean {
  const candidates = [model.finalModelNumber, model.modelNumberRaw]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value))
    .filter((value) => !modelNumberHasPlaceholder(value));
  if (candidates.length === 0) return false;

  const evidence = [...(model.evidence ?? []), ...(specFind?.evidence ?? [])];
  if (
    candidates.some((candidate) =>
      evidence.some(
        (item) =>
          /model|catalog/i.test(item.field) &&
          item.confidence >= 0.7 &&
          sameModelToken(item.value, candidate)
      )
    )
  ) {
    return true;
  }

  const sourceText = specFind?.fetchedSource?.pdfText ?? specFind?.fetchedSource?.text ?? "";
  return candidates.some((candidate) => sourceContainsExactModel(sourceText, candidate));
}

function sourceContainsExactModel(sourceText: string, model: string): boolean {
  if (!sourceText.trim()) return false;
  if (sourceText.toUpperCase().includes(model.toUpperCase())) return true;

  const compactModel = compactModelText(model);
  if (compactModel.length < 5) return false;
  return compactModelText(sourceText).includes(compactModel);
}

function sameModelToken(a: string, b: string): boolean {
  return compactModelText(a) === compactModelText(b);
}

function compactModelText(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]+/g, "");
}

function missingModelInputs(model: ResolvedFixture): string[] {
  const values = new Set<string>();
  for (const segment of model.configuratorMirror?.segments ?? []) {
    if (segment.gap && !sameModelToken(segment.name, "ordering_guide")) {
      values.add(segment.name);
    }
  }
  for (const placeholder of model.unresolvedPlaceholders ?? []) {
    if (!sameModelToken(placeholder.segment, "ordering_guide")) {
      values.add(placeholder.segment);
    }
  }
  for (const [segment, value] of Object.entries(model.unresolvedAttributes ?? {})) {
    if (value && !sameModelToken(segment, "ordering_guide")) {
      values.add(segment);
    }
  }
  return [...values].filter(Boolean).map(modelInputLabel).slice(0, 4);
}

function modelNumberHasPlaceholder(modelNumber: string): boolean {
  return modelNumber.split(/\s+/).some((token) => /^__.+_UNKNOWN__$/.test(token));
}

function needsInputLabel(model: ResolvedFixture): string {
  const missing = missingModelInputs(model);
  if (missing.length === 0) return "Model verification needs user input";
  return needsInputLabelFor(missing);
}

function needsInputLabelFor(missing: string[]): string {
  return `Model verification needs user input: ${formatList(missing)}`;
}

function modelInputLabel(segment: string): string {
  return segment.trim().toLowerCase() === "ordering_guide"
    ? "OEM ordering guide review"
    : segment;
}

function formatList(values: string[]): string {
  if (values.length <= 2) return values.join(values.length === 2 ? " and " : "");
  return `${values.slice(0, -1).join(", ")}, and ${values[values.length - 1]}`;
}

function explicitMissingInputsFromModelNumber(model: ResolvedFixture): string[] {
  const text = [model.modelNumberRaw, model.finalModelNumber].filter(Boolean).join(" ");
  const missing = new Set<string>();

  if (/\bfinish\s*(?:TBC|TBD|to\s+be\s+confirmed)\b/i.test(text)) {
    missing.add("Finish");
  }

  if (/\bX{2,}\b/i.test(text)) {
    missing.add("Length/configuration token (XXX)");
  }

  return [...missing];
}
