import { createHash } from "node:crypto";

import type {
  BidComparisonResponse,
  BidFeatureComparisonRow,
  BidFixtureComparison,
} from "@/lib/fixture-intake/bids";
import type {
  FixtureValidationSnapshot,
  ProcurementQuestion,
  ProcurementQuestionCategory,
  ProcurementQuestionSeverity,
  ProcurementQuestionSourceRef,
  ProcurementQuestionSummary,
  ProcurementQuestionsResponse,
} from "@/lib/fixture-intake/questions";
import type { FixtureSeed } from "@/lib/fixture-intake/types";
import {
  listProcurementQuestionsFromDb,
  updateProcurementQuestionInDb,
  upsertProcurementQuestionInDb,
} from "@/lib/repos/procurement-question.repo";
import type {
  ResolvedFixture,
  SpecFindResult,
} from "@/lib/services/spec-searcher/types";

export function buildProcurementQuestions(input: {
  projectDocumentId: string;
  specFixtures: FixtureSeed[];
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
  bidComparison?: BidComparisonResponse | null;
  now?: string;
}): ProcurementQuestion[] {
  const now = input.now ?? new Date().toISOString();
  const out: ProcurementQuestion[] = [];
  const specFindByFixtureId = new Map(
    input.specFindResults.map((result) => [result.fixtureId, result])
  );
  const modelByFixtureId = new Map(
    input.modelConfigureResults.map((result) => [result.fixtureId, result])
  );

  for (const fixture of input.specFixtures) {
    out.push(
      ...projectFixtureQuestions({
        projectDocumentId: input.projectDocumentId,
        fixture,
        specFind: specFindByFixtureId.get(fixture.fixtureId) ?? null,
        model: modelByFixtureId.get(fixture.fixtureId) ?? null,
        now,
      })
    );
  }

  for (const bid of input.bidComparison?.bids ?? []) {
    for (const comparison of bid.fixtures) {
      out.push(
        ...bidFixtureQuestions({
          projectDocumentId: input.projectDocumentId,
          vendorName: bid.vendorName,
          comparison,
          now,
        })
      );
    }
  }

  return dedupeQuestions(out);
}

export function buildValidationSnapshots(input: {
  projectDocumentId: string;
  specFixtures: FixtureSeed[];
  modelConfigureResults: ResolvedFixture[];
  questions: ProcurementQuestion[];
  bidComparison?: BidComparisonResponse | null;
  now?: string;
}): FixtureValidationSnapshot[] {
  const now = input.now ?? new Date().toISOString();
  const modelByFixtureId = new Map(
    input.modelConfigureResults.map((result) => [result.fixtureId, result])
  );
  const questionsByFixtureId = questionsByFixture(input.questions);
  const snapshots = input.specFixtures.map((fixture) =>
    validationSnapshot({
      documentId: input.projectDocumentId,
      fixture,
      model: modelByFixtureId.get(fixture.fixtureId) ?? null,
      source: "project_fixture",
      unresolvedQuestionIds: questionsByFixtureId.get(fixture.fixtureId) ?? [],
      now,
    })
  );

  for (const bid of input.bidComparison?.bids ?? []) {
    for (const comparison of bid.fixtures) {
      snapshots.push(
        validationSnapshot({
          documentId: bid.document.id,
          fixture: comparison.bidFixture,
          model: comparison.bidOemResult,
          source: "bid_fixture",
          vendorName: bid.vendorName,
          unresolvedQuestionIds: questionsByFixtureId.get(comparison.bidFixtureId) ?? [],
          now,
        })
      );
    }
  }

  return snapshots;
}

export async function syncProcurementQuestions(input: {
  projectDocumentId: string;
  generated: ProcurementQuestion[];
}): Promise<ProcurementQuestion[]> {
  const existing = await listProcurementQuestionsFromDb({
    projectDocumentId: input.projectDocumentId,
  });
  const existingByDedupe = new Map(existing.map((question) => [question.dedupeKey, question]));
  const generatedKeys = new Set(input.generated.map((question) => question.dedupeKey));

  for (const generated of input.generated) {
    const current = existingByDedupe.get(generated.dedupeKey);
    await upsertProcurementQuestionInDb({
      ...generated,
      id: current?.id ?? generated.id,
      status: current?.status ?? generated.status,
      answer: current?.answer ?? generated.answer,
      answeredAt: current?.answeredAt ?? generated.answeredAt,
      dismissedAt: current?.dismissedAt ?? generated.dismissedAt,
      createdAt: current?.createdAt ?? generated.createdAt,
    });
  }

  const now = new Date().toISOString();
  for (const stale of existing) {
    if (generatedKeys.has(stale.dedupeKey) || stale.status !== "open") continue;
    await updateProcurementQuestionInDb({
      ...stale,
      status: "dismissed",
      answer: stale.answer ?? "Resolved by current validation state.",
      dismissedAt: now,
      updatedAt: now,
    });
  }

  return listProcurementQuestionsFromDb({ projectDocumentId: input.projectDocumentId });
}

export async function answerProcurementQuestion(input: {
  projectDocumentId: string;
  questionId: string;
  answer: string;
}): Promise<ProcurementQuestion> {
  const questions = await listProcurementQuestionsFromDb({
    projectDocumentId: input.projectDocumentId,
  });
  const question = questions.find((entry) => entry.id === input.questionId);
  if (!question) throw new Error("Procurement question not found.");
  const now = new Date().toISOString();
  return updateProcurementQuestionInDb({
    ...question,
    status: "answered",
    answer: input.answer.trim(),
    answeredAt: now,
    dismissedAt: null,
    updatedAt: now,
  });
}

export async function dismissProcurementQuestion(input: {
  projectDocumentId: string;
  questionId: string;
}): Promise<ProcurementQuestion> {
  const questions = await listProcurementQuestionsFromDb({
    projectDocumentId: input.projectDocumentId,
  });
  const question = questions.find((entry) => entry.id === input.questionId);
  if (!question) throw new Error("Procurement question not found.");
  const now = new Date().toISOString();
  return updateProcurementQuestionInDb({
    ...question,
    status: "dismissed",
    dismissedAt: now,
    updatedAt: now,
  });
}

export function procurementQuestionSummary(
  questions: ProcurementQuestion[]
): ProcurementQuestionSummary {
  const open = questions.filter((question) => question.status === "open");
  return {
    total: questions.length,
    open: open.length,
    answered: questions.filter((question) => question.status === "answered").length,
    dismissed: questions.filter((question) => question.status === "dismissed").length,
    blockers: open.filter((question) => question.severity === "blocker").length,
    designerOpen: open.filter((question) => question.audience === "designer").length,
    bidderOpen: open.filter((question) => question.audience === "bidder").length,
  };
}

export function procurementQuestionsResponse(input: {
  projectDocumentId: string;
  questions: ProcurementQuestion[];
  snapshots: FixtureValidationSnapshot[];
}): ProcurementQuestionsResponse {
  return {
    projectDocumentId: input.projectDocumentId,
    questions: input.questions,
    snapshots: input.snapshots,
    summary: procurementQuestionSummary(input.questions),
  };
}

function projectFixtureQuestions(input: {
  projectDocumentId: string;
  fixture: FixtureSeed;
  specFind: SpecFindResult | null;
  model: ResolvedFixture | null;
  now: string;
}): ProcurementQuestion[] {
  const out: ProcurementQuestion[] = [];
  const missing = missingFixtureFields(input.fixture);
  if (missing.length > 0) {
    out.push(
      makeQuestion({
        projectDocumentId: input.projectDocumentId,
        dedupeKey: `project:${input.fixture.fixtureId}:missing:${missing.join(",")}`,
        audience: "designer",
        category: "missing_spec_data",
        severity: "blocker",
        question: `${fixtureLabel(input.fixture)}: please confirm ${formatList(missing)} so the fixture can be validated.`,
        sourceRefs: [projectSourceRef(input.projectDocumentId, input.fixture, missing.join(", "))],
        now: input.now,
      })
    );
  }

  if (input.specFind?.failureReason || input.specFind?.status === "not_found") {
    out.push(
      makeQuestion({
        projectDocumentId: input.projectDocumentId,
        dedupeKey: `project:${input.fixture.fixtureId}:spec-not-found`,
        audience: "designer",
        category: "spec_not_found",
        severity: "blocker",
        question: `${fixtureLabel(input.fixture)}: please provide the official OEM spec sheet or confirm the manufacturer/model.`,
        sourceRefs: [
          projectSourceRef(
            input.projectDocumentId,
            input.fixture,
            "spec sheet",
            input.specFind.failureReason ?? "No matching OEM spec sheet was found.",
            input.specFind.specSheetUrl
          ),
        ],
        now: input.now,
      })
    );
  }

  for (const segment of gapSegments(input.model)) {
    out.push(
      makeQuestion({
        projectDocumentId: input.projectDocumentId,
        dedupeKey: `project:${input.fixture.fixtureId}:gap:${segment.name}`,
        audience: "designer",
        category: "configuration_gap",
        severity: "blocker",
        question: `${fixtureLabel(input.fixture)}: which ${segment.name} option should be used in the full model number?`,
        suggestedOptions: segment.allowedValues,
        sourceRefs: [
          projectSourceRef(
            input.projectDocumentId,
            input.fixture,
            segment.name,
            segment.reason,
            input.model?.specSheetUrl
          ),
        ],
        now: input.now,
      })
    );
  }

  if (input.model?.status === "conflicting_sources") {
    out.push(
      makeQuestion({
        projectDocumentId: input.projectDocumentId,
        dedupeKey: `project:${input.fixture.fixtureId}:conflicting-sources`,
        audience: "designer",
        category: "model_mismatch",
        severity: "blocker",
        question: `${fixtureLabel(input.fixture)}: please confirm the correct full model number; the available sources conflict.`,
        sourceRefs: [projectSourceRef(input.projectDocumentId, input.fixture, "model number")],
        now: input.now,
      })
    );
  }

  return out;
}

function bidFixtureQuestions(input: {
  projectDocumentId: string;
  vendorName: string | null;
  comparison: BidFixtureComparison;
  now: string;
}): ProcurementQuestion[] {
  const out: ProcurementQuestion[] = [];
  const label = bidFixtureLabel(input.comparison, input.vendorName);

  if (input.comparison.linkKind === "unmatched") {
    out.push(
      bidQuestion({
        input,
        dedupeKey: `bid:${input.comparison.bidDocumentId}:${input.comparison.bidFixtureId}:link`,
        category: "bid_link",
        severity: "blocker",
        question: `${label}: which project fixture tag does this bid row correspond to?`,
        field: "linked project fixture",
      })
    );
  }

  if (input.comparison.oemComparison.status === "pending_bid_oem") {
    out.push(
      bidQuestion({
        input,
        dedupeKey: `bid:${input.comparison.bidDocumentId}:${input.comparison.bidFixtureId}:oem`,
        category: "bid_oem",
        severity: "blocker",
        question: `${label}: please provide the full catalog number and official spec-sheet proof for this bid fixture.`,
        field: "bid OEM proof",
      })
    );
  }

  for (const segment of gapSegments(input.comparison.bidOemResult)) {
    out.push(
      bidQuestion({
        input,
        dedupeKey: `bid:${input.comparison.bidDocumentId}:${input.comparison.bidFixtureId}:gap:${segment.name}`,
        category: "configuration_gap",
        severity: "blocker",
        question: `${label}: which ${segment.name} option is included in the bidder's model number?`,
        field: segment.name,
        suggestedOptions: segment.allowedValues,
        evidenceText: segment.reason,
        sourceUrl: input.comparison.bidOemResult?.specSheetUrl,
      })
    );
  }

  if (input.comparison.oemComparison.status === "mismatch") {
    out.push(
      bidQuestion({
        input,
        dedupeKey: `bid:${input.comparison.bidDocumentId}:${input.comparison.bidFixtureId}:model-mismatch`,
        category: "model_mismatch",
        severity: "blocker",
        question: `${label}: confirm whether the bid model is an exact match or an alternate to the basis-of-design fixture.`,
        field: "model number",
      })
    );
  }

  for (const row of input.comparison.featureRows) {
    if (row.status === "match" || row.status === "unknown") continue;
    if (row.key === "modelNumber" && input.comparison.oemComparison.status !== "matched") {
      continue;
    }
    if (row.group === "commercial" && row.status !== "missing_bid") continue;
    if (row.group === "technical" && row.status === "missing_spec") continue;
    out.push(
      bidFeatureQuestion({
        input,
        row,
        label,
      })
    );
  }

  return out;
}

function bidFeatureQuestion(input: {
  input: {
    projectDocumentId: string;
    vendorName: string | null;
    comparison: BidFixtureComparison;
    now: string;
  };
  row: BidFeatureComparisonRow;
  label: string;
}): ProcurementQuestion {
  const category: ProcurementQuestionCategory =
    input.row.group === "commercial" ? "commercial_gap" : "technical_mismatch";
  const severity: ProcurementQuestionSeverity =
    input.row.group === "commercial" ? "review" : "blocker";
  const question =
    input.row.group === "commercial"
      ? `${input.label}: please provide ${input.row.label.toLowerCase()} for bid leveling.`
      : `${input.label}: please confirm ${input.row.label.toLowerCase()}; project is ${formatValue(input.row.specValue)} and bid is ${formatValue(input.row.bidValue)}.`;
  return bidQuestion({
    input: input.input,
    dedupeKey: `bid:${input.input.comparison.bidDocumentId}:${input.input.comparison.bidFixtureId}:feature:${input.row.key}`,
    category,
    severity,
    question,
    field: input.row.key,
    evidenceText: `${input.row.label}: project ${formatValue(input.row.specValue)}, bid ${formatValue(input.row.bidValue)}`,
  });
}

function bidQuestion(input: {
  input: {
    projectDocumentId: string;
    vendorName: string | null;
    comparison: BidFixtureComparison;
    now: string;
  };
  dedupeKey: string;
  category: ProcurementQuestionCategory;
  severity: ProcurementQuestionSeverity;
  question: string;
  field?: string | null;
  suggestedOptions?: string[];
  evidenceText?: string | null;
  sourceUrl?: string | null;
}): ProcurementQuestion {
  const comparison = input.input.comparison;
  return makeQuestion({
    projectDocumentId: input.input.projectDocumentId,
    dedupeKey: input.dedupeKey,
    audience: "bidder",
    category: input.category,
    severity: input.severity,
    question: input.question,
    suggestedOptions: input.suggestedOptions ?? [],
    sourceRefs: [
      {
        source: "bid_fixture",
        documentId: comparison.bidDocumentId,
        fixtureId: comparison.bidFixtureId,
        fixtureTag: comparison.bidFixture.tag,
        bidDocumentId: comparison.bidDocumentId,
        bidFixtureId: comparison.bidFixtureId,
        vendorName: input.input.vendorName,
        field: input.field ?? null,
        evidenceText: input.evidenceText ?? null,
        sourceUrl: input.sourceUrl ?? null,
      },
    ],
    now: input.input.now,
  });
}

function makeQuestion(input: {
  projectDocumentId: string;
  dedupeKey: string;
  audience: "designer" | "bidder";
  category: ProcurementQuestionCategory;
  severity: ProcurementQuestionSeverity;
  question: string;
  sourceRefs: ProcurementQuestionSourceRef[];
  now: string;
  suggestedOptions?: string[];
}): ProcurementQuestion {
  return {
    id: stableQuestionId(input.projectDocumentId, input.dedupeKey),
    projectDocumentId: input.projectDocumentId,
    dedupeKey: input.dedupeKey,
    status: "open",
    audience: input.audience,
    category: input.category,
    severity: input.severity,
    question: input.question,
    suggestedOptions: input.suggestedOptions ?? [],
    sourceRefs: input.sourceRefs,
    answer: null,
    answeredAt: null,
    dismissedAt: null,
    createdAt: input.now,
    updatedAt: input.now,
  };
}

function validationSnapshot(input: {
  documentId: string;
  fixture: FixtureSeed;
  model: ResolvedFixture | null;
  source: "project_fixture" | "bid_fixture";
  vendorName?: string | null;
  unresolvedQuestionIds: string[];
  now: string;
}): FixtureValidationSnapshot {
  return {
    documentId: input.documentId,
    fixtureId: input.fixture.fixtureId,
    fixtureTag: input.fixture.tag,
    source: input.source,
    vendorName: input.vendorName,
    status: input.model?.status ?? "not_started",
    fullModelNumber: displayModelNumber(input.model, input.fixture),
    specSheetUrl: input.model?.specSheetUrl ?? null,
    productPageUrl: input.model?.productPageUrl ?? null,
    confidenceScore: input.model?.confidenceScore ?? null,
    confidenceLabel: input.model?.confidenceLabel ?? null,
    configuratorSegments: input.model?.configuratorMirror?.segments ?? [],
    evidenceRefs: (input.model?.evidence ?? []).slice(0, 8).map((evidence) => ({
      source: input.source,
      documentId: input.documentId,
      fixtureId: input.fixture.fixtureId,
      fixtureTag: input.fixture.tag,
      field: evidence.field,
      evidenceText: evidence.evidenceText,
      sourceUrl: evidence.sourceUrl,
      vendorName: input.vendorName,
    })),
    unresolvedQuestionIds: input.unresolvedQuestionIds,
    lastCheckedAt: input.now,
  };
}

function projectSourceRef(
  projectDocumentId: string,
  fixture: FixtureSeed,
  field?: string | null,
  evidenceText?: string | null,
  sourceUrl?: string | null
): ProcurementQuestionSourceRef {
  return {
    source: "project_fixture",
    documentId: projectDocumentId,
    fixtureId: fixture.fixtureId,
    fixtureTag: fixture.tag,
    field: field ?? null,
    evidenceText: evidenceText ?? null,
    sourceUrl: sourceUrl ?? null,
  };
}

function gapSegments(result: ResolvedFixture | null | undefined): Array<{
  name: string;
  allowedValues: string[];
  reason: string | null;
}> {
  const mirrorSegments = result?.configuratorMirror?.segments ?? [];
  if (mirrorSegments.length > 0) {
    return mirrorSegments
      .filter((segment) => segment.gap)
      .map((segment) => ({
        name: segment.name,
        allowedValues: segment.allowedValues,
        reason: segment.reason,
      }));
  }
  return (result?.unresolvedPlaceholders ?? []).map((placeholder) => ({
    name: placeholder.segment,
    allowedValues: placeholder.allowedValues ?? [],
    reason: placeholder.reason,
  }));
}

function missingFixtureFields(fixture: FixtureSeed): string[] {
  const missing: string[] = [];
  if (!fixture.tag?.trim()) missing.push("fixture tag");
  if (!fixture.manufacturerRaw?.trim() && !fixture.manufacturerNormalized?.trim()) {
    missing.push("manufacturer");
  }
  if (!fixture.modelNumberRaw?.trim() && !fixture.modelNumberCleanGuess?.trim()) {
    missing.push("model number");
  }
  return missing;
}

function questionsByFixture(questions: ProcurementQuestion[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const question of questions) {
    if (question.status !== "open") continue;
    for (const ref of question.sourceRefs) {
      const current = out.get(ref.fixtureId) ?? [];
      current.push(question.id);
      out.set(ref.fixtureId, current);
    }
  }
  return out;
}

function dedupeQuestions(questions: ProcurementQuestion[]): ProcurementQuestion[] {
  const byKey = new Map<string, ProcurementQuestion>();
  for (const question of questions) {
    if (!byKey.has(question.dedupeKey)) byKey.set(question.dedupeKey, question);
  }
  return [...byKey.values()].sort((a, b) => questionRank(a) - questionRank(b));
}

function questionRank(question: ProcurementQuestion): number {
  const severity = question.severity === "blocker" ? 0 : 20;
  const audience = question.audience === "designer" ? 0 : 5;
  return severity + audience;
}

function stableQuestionId(projectDocumentId: string, dedupeKey: string): string {
  const digest = createHash("sha256")
    .update(`${projectDocumentId}:${dedupeKey}`)
    .digest("hex")
    .slice(0, 18);
  return `q_${digest}`;
}

function fixtureLabel(fixture: FixtureSeed): string {
  return fixture.tag?.trim() || fixture.fixtureId;
}

function bidFixtureLabel(comparison: BidFixtureComparison, vendorName: string | null): string {
  const vendor = vendorName?.trim() || "Bidder";
  const tag = comparison.bidFixture.tag?.trim() || comparison.bidFixtureId;
  return `${vendor} ${tag}`;
}

function displayModelNumber(
  result: ResolvedFixture | null,
  fixture?: FixtureSeed | null
): string | null {
  return (
    result?.configuratorMirror?.assembledModelNumber?.trim() ||
    result?.finalModelNumber?.trim() ||
    result?.modelNumberRaw?.trim() ||
    fixture?.modelNumberCleanGuess?.trim() ||
    fixture?.modelNumberRaw?.trim() ||
    null
  );
}

function formatList(values: string[]): string {
  if (values.length <= 2) return values.join(values.length === 2 ? " and " : "");
  return `${values.slice(0, -1).join(", ")}, and ${values[values.length - 1]}`;
}

function formatValue(value: string | number | null): string {
  return value == null || String(value).trim() === "" ? "missing" : String(value);
}
