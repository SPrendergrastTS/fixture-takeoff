import type { ConfiguratorMirrorSegment, ResolvedFixture } from "@/lib/services/spec-searcher/types";

export type ProcurementQuestionAudience = "designer" | "bidder";

export type ProcurementQuestionStatus = "open" | "answered" | "dismissed";

export type ProcurementQuestionSeverity = "blocker" | "review";

export type ProcurementQuestionCategory =
  | "missing_spec_data"
  | "spec_not_found"
  | "configuration_gap"
  | "model_mismatch"
  | "bid_link"
  | "bid_oem"
  | "commercial_gap"
  | "technical_mismatch";

export type ProcurementQuestionSource = "project_fixture" | "bid_fixture";

export type ProcurementQuestionSourceRef = {
  source: ProcurementQuestionSource;
  documentId: string;
  fixtureId: string;
  fixtureTag: string | null;
  bidDocumentId?: string | null;
  bidFixtureId?: string | null;
  vendorName?: string | null;
  field?: string | null;
  evidenceText?: string | null;
  sourceUrl?: string | null;
};

export type ProcurementQuestion = {
  id: string;
  projectDocumentId: string;
  dedupeKey: string;
  status: ProcurementQuestionStatus;
  audience: ProcurementQuestionAudience;
  category: ProcurementQuestionCategory;
  severity: ProcurementQuestionSeverity;
  question: string;
  suggestedOptions: string[];
  sourceRefs: ProcurementQuestionSourceRef[];
  answer: string | null;
  answeredAt: string | null;
  dismissedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type FixtureValidationSnapshot = {
  documentId: string;
  fixtureId: string;
  fixtureTag: string | null;
  source: ProcurementQuestionSource;
  vendorName?: string | null;
  status: ResolvedFixture["status"] | "not_started";
  fullModelNumber: string | null;
  specSheetUrl: string | null;
  productPageUrl: string | null;
  confidenceScore: number | null;
  confidenceLabel: ResolvedFixture["confidenceLabel"] | null;
  configuratorSegments: ConfiguratorMirrorSegment[];
  evidenceRefs: ProcurementQuestionSourceRef[];
  unresolvedQuestionIds: string[];
  lastCheckedAt: string;
};

export type ProcurementQuestionSummary = {
  total: number;
  open: number;
  answered: number;
  dismissed: number;
  blockers: number;
  designerOpen: number;
  bidderOpen: number;
};

export type ProcurementQuestionsResponse = {
  projectDocumentId: string;
  questions: ProcurementQuestion[];
  snapshots: FixtureValidationSnapshot[];
  summary: ProcurementQuestionSummary;
};
