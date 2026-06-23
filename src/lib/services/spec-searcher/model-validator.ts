import { tokenMatchesGuideColumn } from "@/lib/services/fixtureManufacturerOrderCodeGuide.service";
import {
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
  type UnresolvedPlaceholder,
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
  unresolvedPlaceholders: UnresolvedPlaceholder[];
};

export function validateModelAgainstOrderingGuide(input: {
  fixture: SpecSearchInput;
  guide: OrderingGuide | null;
  sourceText: string;
}): ModelValidationResult {
  const scheduleModel = input.fixture.modelNumberRaw ?? "";
  const tokens = scheduleModelConfigTokens(scheduleModel);
  const unknownScheduleToken = firstUnknownConfigPlaceholder(scheduleModel);
  const segments: SegmentValidation[] = [];
  const finalTokens: string[] = [];
  const unresolvedPlaceholders: UnresolvedPlaceholder[] = [];

  if (!input.guide || input.guide.segments.length === 0) {
    if (sourceContainsExactModel(input.sourceText, scheduleModel)) {
      return {
        segments: [
          {
            segment: "Model Number",
            intakeToken: scheduleModel.trim(),
            resolvedToken: scheduleModel.trim(),
            status: "confirmed",
            reason: "Exact model number appears in OEM source text",
          },
        ],
        finalTokens: [scheduleModel.trim()],
        unresolvedPlaceholders: [],
      };
    }

    return {
      segments: unknownTokenSegments(tokens),
      finalTokens: [],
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
  let orderedSearchStart = 0;

  for (const segment of input.guide.segments) {
    const matched = findScheduleTokenForSegment({
      tokens,
      segment,
      usedTokens,
      catalogFragments,
      startIndex: orderedSearchStart,
    });

    if (matched) {
      const token = matched.token;
      if (isUnknownConfigToken(token)) {
        pushUnresolvedPlaceholder({
          segment,
          intakeToken: token,
          reason: "Schedule token is an unknown placeholder; user input required",
          segments,
          finalTokens,
          unresolvedPlaceholders,
        });
        usedTokens.add(token);
        orderedSearchStart = matched.index + 1;
        continue;
      }

      const inAllowed =
        segment.allowedValues.length === 0 ||
        segment.allowedValues.some((v) => segmentAllowedValueMatches(segment.name, v, token));
      const inSource = input.sourceText.toUpperCase().includes(token.toUpperCase());

      if (!inAllowed) {
        if (isCatalogOrderCodeSegment(segment.name)) {
          segments.push({
            segment: segment.name,
            intakeToken: token,
            status: "conflict",
            reason: "Intake token not listed in ordering guide options",
          });
          finalTokens.push(token);
          usedTokens.add(token);
          orderedSearchStart = matched.index + 1;
          continue;
        }
      } else if (inSource) {
        segments.push({
          segment: segment.name,
          intakeToken: token,
          resolvedToken: token,
          status: "confirmed",
          reason: "Token appears in intake and source text",
        });
        finalTokens.push(token);
        usedTokens.add(token);
        orderedSearchStart = matched.index + 1;
        continue;
      } else {
        segments.push({
          segment: segment.name,
          intakeToken: token,
          resolvedToken: token,
          status: "inferred_from_valid_option",
          reason: "Token matches allowed option in ordering guide",
        });
        finalTokens.push(token);
        usedTokens.add(token);
        orderedSearchStart = matched.index + 1;
        continue;
      }
    }

    const intakeMatch = resolveIntakeSegmentMatch(input.fixture, segment, input.sourceText);
    if (intakeMatch && !usedTokens.has(intakeMatch.resolvedToken)) {
      if (
        isUnknownConfigToken(intakeMatch.rawValue) ||
        isUnknownConfigToken(intakeMatch.resolvedToken)
      ) {
        pushUnresolvedPlaceholder({
          segment,
          intakeToken: intakeMatch.rawValue,
          reason: "Schedule evidence is an unknown placeholder; user input required",
          segments,
          finalTokens,
          unresolvedPlaceholders,
        });
        usedTokens.add(intakeMatch.resolvedToken);
        continue;
      }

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
      pushUnresolvedPlaceholder({
        segment,
        intakeToken: unknownScheduleToken ?? undefined,
        reason: intakeMatch
          ? "Schedule evidence found but could not map to an OEM order-code token"
          : unknownScheduleToken
            ? "Schedule model contains an unknown placeholder; user input required"
          : "No schedule value mapped to this OEM order-code segment",
        segments,
        finalTokens,
        unresolvedPlaceholders,
      });
    }
  }

  return { segments, finalTokens, unresolvedPlaceholders };
}

function findScheduleTokenForSegment(input: {
  tokens: string[];
  segment: OrderingGuide["segments"][number];
  usedTokens: Set<string>;
  catalogFragments: Set<string>;
  startIndex: number;
}): { token: string; index: number } | null {
  const { tokens, segment, usedTokens, catalogFragments, startIndex } = input;
  for (let index = Math.max(0, startIndex); index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (usedTokens.has(token)) continue;
    if (catalogFragments.has(token.toUpperCase())) continue;
    if (scheduleTokenMatchesSegment(token, segment)) return { token, index };
  }
  return null;
}

function scheduleTokenMatchesSegment(
  token: string,
  segment: OrderingGuide["segments"][number]
): boolean {
  return (
    tokenMatchesGuideColumn(token, segment.name) ||
    segment.allowedValues.some((value) =>
      segmentAllowedValueMatches(segment.name, value, token)
    )
  );
}

function segmentAllowedValueMatches(segmentName: string, allowedValue: string, token: string): boolean {
  return isCatalogOrderCodeSegment(segmentName)
    ? weEfCatalogMatchesPartId(token, allowedValue)
    : sameOrderCodeToken(allowedValue, token);
}

function sameOrderCodeToken(a: string, b: string): boolean {
  return a.trim().toUpperCase() === b.trim().toUpperCase();
}

function sourceContainsExactModel(sourceText: string, model: string): boolean {
  const trimmed = model.trim();
  if (!trimmed || trimmed.length < 4 || /^(?:n\/?a|none|tbc|unknown)$/i.test(trimmed)) {
    return false;
  }
  if (containsUnknownConfigPlaceholder(trimmed)) {
    return false;
  }

  const upperSource = sourceText.toUpperCase();
  const upperModel = trimmed.toUpperCase();
  if (upperSource.includes(upperModel)) return true;

  const compactModel = compactModelText(trimmed);
  if (compactModel.length < 5) return false;
  return compactModelText(sourceText).includes(compactModel);
}

function compactModelText(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]+/g, "");
}

function isUnknownConfigToken(token: string | null | undefined): boolean {
  const normalized = token?.trim().replace(/\s+/g, " ") ?? "";
  if (!normalized) return false;
  if (containsUnknownConfigPlaceholder(normalized)) return true;
  const compact = normalized.replace(/[^A-Z0-9?/-]+/gi, "").toUpperCase();
  if (/^X{2,}$/.test(compact)) return true;
  if (/^\?+$/.test(compact) || /^-+$/.test(compact)) return true;
  if (/^(?:TBC|TBD|TBA|UNKNOWN|UNK|N\/?A|NA|NONE|PENDING|VARIES)$/.test(compact)) {
    return true;
  }
  return /^(?:FINISH|MOUNT(?:ING)?|CONTROL(?:S)?|BEAM|CCT|VOLTAGE|OPTION(?:S)?)?(?:TBC|TBD|UNKNOWN|XXX)$/i.test(
    compact
  );
}

function firstUnknownConfigPlaceholder(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? "";
  if (!normalized) return null;
  const matches = normalized.match(
    /(?:^|[^A-Z0-9])((?:X{2,})|TBC|TBD|TBA|UNKNOWN|UNK|N\/?A|NA|NONE|PENDING|VARIES)(?=$|[^A-Z0-9])/i
  );
  return matches?.[1]?.toUpperCase() ?? null;
}

function containsUnknownConfigPlaceholder(value: string | null | undefined): boolean {
  return firstUnknownConfigPlaceholder(value) != null;
}

function unknownTokenSegments(tokens: string[]): SegmentValidation[] {
  return tokens
    .filter(isUnknownConfigToken)
    .map((token, index) => ({
      segment: `unknown_token_${index + 1}`,
      intakeToken: token,
      status: "unresolved",
      reason: "Schedule model contains an unknown placeholder; OEM ordering guide is required",
    }));
}

function pushUnresolvedPlaceholder(input: {
  segment: OrderingGuide["segments"][number];
  intakeToken?: string;
  reason: string;
  segments: SegmentValidation[];
  finalTokens: string[];
  unresolvedPlaceholders: UnresolvedPlaceholder[];
}) {
  const placeholder = formatUnresolvedPlaceholder(input.segment.name);
  input.segments.push({
    segment: input.segment.name,
    intakeToken: input.intakeToken,
    status: "unresolved",
    resolvedToken: placeholder,
    reason: input.reason,
  });
  input.finalTokens.push(placeholder);
  input.unresolvedPlaceholders.push({
    segment: input.segment.name,
    reason: input.reason,
    allowedValues:
      input.segment.allowedValues.length > 0 ? input.segment.allowedValues : undefined,
  });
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
