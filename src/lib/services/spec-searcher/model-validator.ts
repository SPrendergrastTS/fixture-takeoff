import { tokenMatchesGuideColumn } from "@/lib/services/fixtureManufacturerOrderCodeGuide.service";
import {
  extractWeEfCatalogCodes,
  isCatalogOrderCodeSegment,
  scheduleCatalogFragmentTokens,
  scheduleModelConfigTokens,
  weEfCatalogMatchesPartId,
} from "@/lib/services/fixtureManufacturerWeb.service";
import {
  resolveIntakeSegmentMatch,
  type IntakeSegmentMatch,
} from "@/lib/services/spec-searcher/intake-segment-matcher";
import type { OrderingGuide } from "@/lib/services/spec-searcher/types";
import {
  formatUnresolvedPlaceholder,
  type SpecSearchInput,
} from "@/lib/services/spec-searcher/types";

export type SegmentValidationStatus =
  | "confirmed"
  | "inferred_from_valid_option"
  | "unresolved"
  | "conflict";

export type SegmentValidation = {
  segment: string;
  intakeToken?: string;
  resolvedToken?: string;
  status: SegmentValidationStatus;
  reason: string;
};

export type ModelValidationResult = {
  segments: SegmentValidation[];
  finalTokens: string[];
  unresolvedPlaceholders: Array<{ segment: string; reason: string }>;
};

export function validateModelAgainstOrderingGuide(input: {
  fixture: SpecSearchInput;
  guide: OrderingGuide | null;
  sourceText: string;
}): ModelValidationResult {
  const scheduleModel = input.fixture.modelNumberRaw ?? "";
  const tokens = scheduleModelConfigTokens(scheduleModel);
  const segments: SegmentValidation[] = [];
  const finalTokens: string[] = [];
  const unresolvedPlaceholders: Array<{ segment: string; reason: string }> = [];

  if (!input.guide || input.guide.segments.length === 0) {
    return {
      segments: [],
      finalTokens: tokens,
      unresolvedPlaceholders: [
        {
          segment: "ordering_guide",
          reason: "No ordering guide parsed from official source",
        },
      ],
    };
  }

  const usedTokens = new Set<string>();
  const catalogFragments = scheduleCatalogFragmentTokens(scheduleModel);

  for (const segment of input.guide.segments) {
    const matched = tokens.find(
      (token) =>
        !usedTokens.has(token) &&
        !catalogFragments.has(token.toUpperCase()) &&
        tokenMatchesGuideColumn(token, segment.name)
    );

    if (matched) {
      const inAllowed =
        segment.allowedValues.length === 0 ||
        segment.allowedValues.some((v) => v.toUpperCase() === matched.toUpperCase());
      const inSource = input.sourceText.toUpperCase().includes(matched.toUpperCase());

      if (inSource) {
        segments.push({
          segment: segment.name,
          intakeToken: matched,
          resolvedToken: matched,
          status: "confirmed",
          reason: "Token appears in intake and source text",
        });
        finalTokens.push(matched);
        usedTokens.add(matched);
        continue;
      }

      if (inAllowed) {
        segments.push({
          segment: segment.name,
          intakeToken: matched,
          resolvedToken: matched,
          status: "inferred_from_valid_option",
          reason: "Token matches allowed option in ordering guide",
        });
        finalTokens.push(matched);
        usedTokens.add(matched);
        continue;
      }

      segments.push({
        segment: segment.name,
        intakeToken: matched,
        status: "conflict",
        reason: "Intake token not listed in ordering guide options",
      });
      finalTokens.push(matched);
      usedTokens.add(matched);
      continue;
    }

    const intakeMatch = resolveIntakeSegmentMatch(input.fixture, segment, input.sourceText);
    if (intakeMatch && !usedTokens.has(intakeMatch.resolvedToken)) {
      pushIntakeSegmentMatch({
        segment,
        intakeMatch,
        sourceText: input.sourceText,
        segments,
        finalTokens,
        usedTokens,
      });
      continue;
    }

    if (segment.required) {
      const placeholder = formatUnresolvedPlaceholder(segment.name);
      segments.push({
        segment: segment.name,
        status: "unresolved",
        resolvedToken: placeholder,
        reason: intakeMatch
          ? "Schedule evidence found but could not map to an OEM order-code token"
          : "No schedule value mapped to this OEM order-code segment",
      });
      finalTokens.push(placeholder);
      unresolvedPlaceholders.push({
        segment: segment.name,
        reason: intakeMatch
          ? "Schedule evidence found but could not map to an OEM order-code token"
          : "No schedule value mapped to this OEM order-code segment",
        allowedValues: segment.allowedValues.length > 0 ? segment.allowedValues : undefined,
      });
    }
  }

  return { segments, finalTokens, unresolvedPlaceholders };
}

function pushIntakeSegmentMatch(input: {
  segment: OrderingGuide["segments"][number];
  intakeMatch: IntakeSegmentMatch;
  sourceText: string;
  segments: SegmentValidation[];
  finalTokens: string[];
  usedTokens: Set<string>;
}) {
  const { segment, intakeMatch, sourceText } = input;
  const inSource = sourceText.toUpperCase().includes(intakeMatch.resolvedToken.toUpperCase());
  const inAllowed =
    segment.allowedValues.length === 0 ||
    segment.allowedValues.some((value) =>
      isCatalogOrderCodeSegment(segment.name)
        ? weEfCatalogMatchesPartId(intakeMatch.resolvedToken, value)
        : value.toUpperCase() === intakeMatch.resolvedToken.toUpperCase()
    );

  if (isCatalogOrderCodeSegment(segment.name) && !inAllowed) {
    input.segments.push({
      segment: segment.name,
      intakeToken: intakeMatch.rawValue,
      resolvedToken: intakeMatch.resolvedToken,
      status: "conflict",
      reason: "Schedule catalog not listed in OEM ordering guide",
    });
    input.finalTokens.push(intakeMatch.resolvedToken);
    input.usedTokens.add(intakeMatch.resolvedToken);
    return;
  }

  input.segments.push({
    segment: segment.name,
    intakeToken: intakeMatch.rawValue,
    resolvedToken: intakeMatch.resolvedToken,
    status:
      inSource && inAllowed
        ? "confirmed"
        : inAllowed
          ? "inferred_from_valid_option"
          : "conflict",
    reason:
      intakeMatch.source === "technicalAttributes" || intakeMatch.source === "intakeEvidence"
        ? "Matched structured schedule evidence to OEM segment"
        : inAllowed
          ? "Matched schedule description to OEM segment"
          : "Schedule value not listed in OEM ordering guide options",
  });
  input.finalTokens.push(intakeMatch.resolvedToken);
  input.usedTokens.add(intakeMatch.resolvedToken);
}
