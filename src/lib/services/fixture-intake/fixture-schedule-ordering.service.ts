import { compareLuminaireScheduleTags } from "@/lib/services/fixtureScheduleTableParse.service";
import type {
  DocumentClassification,
  FixtureCandidate,
  FixtureEvidence,
} from "@/lib/services/fixture-intake/types";

type SourceInput = {
  id: string;
  filename: string;
};

type CandidateOrderKey = {
  sourceRank: number;
  page: number;
  row: number;
  evidenceIndex: number;
};

const MAX_ORDER = 1_000_000;

export function sortFixtureCandidatesByScheduleOrder(input: {
  fixtures: FixtureCandidate[];
  files: SourceInput[];
  sourceDocuments: DocumentClassification[];
}): FixtureCandidate[] {
  const source = selectFixtureScheduleOrderSource(input);
  return input.fixtures
    .map((fixture, index) => ({
      fixture,
      index,
      orderKey: source ? orderKeyForCandidate(fixture, source.id) : null,
    }))
    .sort((left, right) => {
      const sourceCompare = compareOrderKeys(left.orderKey, right.orderKey);
      if (sourceCompare !== 0) return sourceCompare;

      const tagCompare = compareFixtureTagsForSchedule(left.fixture.tag, right.fixture.tag);
      if (tagCompare !== 0) return tagCompare;

      return left.index - right.index;
    })
    .map(({ fixture }) => fixture);
}

export function selectFixtureScheduleOrderSource(input: {
  fixtures: FixtureCandidate[];
  files: SourceInput[];
  sourceDocuments: DocumentClassification[];
}): SourceInput | null {
  if (input.files.length === 0) return null;
  const classificationByFileId = new Map(
    input.sourceDocuments.map((source) => [source.fileId, source])
  );

  const ranked = input.files
    .map((file, index) => ({
      file,
      index,
      score: scoreFixtureScheduleOrderSource({
        file,
        classification: classificationByFileId.get(file.id),
        fixtures: input.fixtures,
      }),
    }))
    .sort((left, right) => right.score - left.score || left.index - right.index);

  const best = ranked[0];
  return best && best.score > 0 ? best.file : null;
}

export function scoreFixtureScheduleOrderSource(input: {
  file: SourceInput;
  classification?: DocumentClassification;
  fixtures: FixtureCandidate[];
}): number {
  let score = scoreFixtureScheduleFilename(input.file.filename);
  score += scoreFixtureScheduleClassification(input.classification);

  let sourceFixtureCount = 0;
  let tagEvidenceCount = 0;
  let rowEvidenceCount = 0;
  for (const fixture of input.fixtures) {
    const sourceEvidence = fixture.evidence.filter(
      (item) => item.sourceFileId === input.file.id
    );
    if (sourceEvidence.length === 0) continue;
    sourceFixtureCount += 1;
    if (sourceEvidence.some((item) => isTagEvidenceForFixture(item, fixture))) {
      tagEvidenceCount += 1;
    }
    if (sourceEvidence.some((item) => item.row != null || item.pageNumber != null)) {
      rowEvidenceCount += 1;
    }
  }

  score += Math.min(40, sourceFixtureCount * 2);
  score += Math.min(35, tagEvidenceCount * 3);
  score += Math.min(20, rowEvidenceCount);

  return score;
}

export function scoreFixtureScheduleFilename(filename: string): number {
  const normalized = filename.replace(/[_-]+/g, " ");
  let score = 0;

  if (/\bschedule\s+of\s+(luminaires?|fixtures?)\b/i.test(normalized)) score += 95;
  if (/\b(luminaires?|fixtures?)\s+schedule\b/i.test(normalized)) score += 80;
  if (/\blighting\s+fixture\s+schedule\b/i.test(normalized)) score += 75;
  if (/\blighting\s+schedule\b/i.test(normalized)) score += 35;
  if (/\bsched(?:ule)?\b/i.test(normalized)) score += 12;
  if (/\b(luminaires?|fixtures?)\b/i.test(normalized)) score += 8;

  if (/\b(lighting\s+)?control\s+schedule\b/i.test(normalized)) score -= 90;
  if (/\blighting\s+control\b/i.test(normalized)) score -= 70;
  if (/\b(report|drawing|dr|floor\s+plan|rcp|ceiling\s+plan|specification|spec\s+book)\b/i.test(normalized)) {
    score -= 25;
  }

  return score;
}

export function compareFixtureTagsForSchedule(
  left: string | null | undefined,
  right: string | null | undefined
): number {
  const leftTag = left?.trim().toUpperCase() ?? "";
  const rightTag = right?.trim().toUpperCase() ?? "";
  if (!leftTag && !rightTag) return 0;
  if (!leftTag) return 1;
  if (!rightTag) return -1;
  return compareLuminaireScheduleTags(leftTag, rightTag);
}

function scoreFixtureScheduleClassification(
  classification: DocumentClassification | undefined
): number {
  if (!classification) return 0;
  const confidence = classification.confidence * 10;
  switch (classification.classification) {
    case "fixture_schedule":
      return 45 + confidence;
    case "lighting_schedule":
      return 25 + confidence;
    case "equipment_schedule":
      return 8 + confidence;
    case "reflected_ceiling_plan":
    case "floor_plan":
      return -15 + confidence;
    case "quote":
    case "submittal":
    case "spec_book":
    case "catalog":
      return -30 + confidence;
    default:
      return confidence;
  }
}

function orderKeyForCandidate(
  fixture: FixtureCandidate,
  sourceFileId: string
): CandidateOrderKey | null {
  const sourceEvidence = fixture.evidence.filter((item) => item.sourceFileId === sourceFileId);
  if (sourceEvidence.length === 0) return null;

  const ranked = sourceEvidence
    .map((item, evidenceIndex) => ({
      sourceRank: isTagEvidenceForFixture(item, fixture) ? 0 : 1,
      page: item.pageNumber ?? MAX_ORDER,
      row: item.row ?? MAX_ORDER,
      evidenceIndex,
    }))
    .sort(compareConcreteOrderKeys);

  return ranked[0] ?? null;
}

function compareOrderKeys(
  left: CandidateOrderKey | null,
  right: CandidateOrderKey | null
): number {
  if (!left && !right) return 0;
  if (!left) return 1;
  if (!right) return -1;
  return compareConcreteOrderKeys(left, right);
}

function compareConcreteOrderKeys(left: CandidateOrderKey, right: CandidateOrderKey): number {
  return (
    left.sourceRank - right.sourceRank ||
    left.page - right.page ||
    left.row - right.row ||
    left.evidenceIndex - right.evidenceIndex
  );
}

function isTagEvidenceForFixture(item: FixtureEvidence, fixture: FixtureCandidate): boolean {
  const tag = fixture.tag?.trim().toUpperCase();
  if (!tag) return false;
  return (
    item.field.trim().toLowerCase() === "tag" ||
    item.value.trim().toUpperCase() === tag ||
    /\b(type|mark|ref)\b/i.test(item.column ?? "")
  );
}
