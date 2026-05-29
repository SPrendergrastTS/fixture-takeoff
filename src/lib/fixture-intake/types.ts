export type FixtureStatus =
  | "ready_for_search"
  | "missing_required_data"
  | "conflicting_data"
  | "low_confidence_extraction"
  | "needs_review"
  | "approved_for_search";

export type IntakeDocument = {
  id: string;
  filename: string;
  projectName?: string | null;
  contentType: string | null;
  documentType: string;
  status: string;
  classificationReason: string | null;
};

export type EvidenceHighlight = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type EvidenceItem = {
  id: string | null;
  fieldName: string;
  value: string | null;
  rawText: string;
  sourceFile: string;
  page: number | null;
  sheet: string | null;
  row: number | null;
  column: string | null;
  inferred: boolean;
  extractor: string;
  highlight?: EvidenceHighlight | null;
};

export type FixtureSeed = {
  fixtureId: string;
  tag: string | null;
  manufacturerRaw: string | null;
  manufacturerNormalized: string | null;
  modelNumberRaw: string | null;
  modelNumberCleanGuess: string | null;
  description: string | null;
  quantity: number | null;
  technicalAttributes: Record<string, unknown>;
  contacts: Array<Record<string, string>>;
  sourceEvidence: EvidenceItem[];
  confidence: {
    requiredFields: number;
    modelConfidence: number;
    quantityConfidence: number;
    overall: number;
  };
  status: FixtureStatus;
  searchHints: string[];
  scheduleProductImageFileId?: string | null;
};

export type ExtractionResult = {
  document: IntakeDocument;
  fixtures: FixtureSeed[];
  warnings?: string[];
};

export type SearchTask = {
  id: string;
  fixtureId: string;
  status: string;
  payload: FixtureSeed;
};

export type FixtureAttachedFile = {
  id: string;
  fixtureId: string;
  filename: string;
  contentType: string | null;
  size: number;
  uploadedAt: string;
};

/** Agent 2 output status for workbench display. */
export type SpecFindPhaseStatus = "found" | "partial" | "not_found" | "needs_review" | "pending";

/** Agent 3 output status for workbench display. */
export type ModelConfigurePhaseStatus =
  | "resolved"
  | "resolved_partial"
  | "needs_review"
  | "not_found"
  | "conflicting_sources"
  | "pending";

