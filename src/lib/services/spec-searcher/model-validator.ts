import { scheduleModelConfigTokens } from "@/lib/services/fixtureManufacturerWeb.service";
import { tokenMatchesGuideColumn } from "@/lib/services/fixtureManufacturerOrderCodeGuide.service";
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

  for (const segment of input.guide.segments) {
    const matched = tokens.find(
      (token) => !usedTokens.has(token) && tokenMatchesGuideColumn(token, segment.name)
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

    if (segment.required) {
      const placeholder = formatUnresolvedPlaceholder(segment.name);
      segments.push({
        segment: segment.name,
        status: "unresolved",
        resolvedToken: placeholder,
        reason: "Required segment missing from intake source",
      });
      finalTokens.push(placeholder);
      unresolvedPlaceholders.push({
        segment: segment.name,
        reason: "Ordering guide requires this segment, but intake did not provide a value",
      });
    }
  }

  return { segments, finalTokens, unresolvedPlaceholders };
}
