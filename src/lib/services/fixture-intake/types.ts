export type DocumentClassificationType =
  | "fixture_schedule"
  | "lighting_schedule"
  | "equipment_schedule"
  | "reflected_ceiling_plan"
  | "floor_plan"
  | "quote"
  | "submittal"
  | "spec_book"
  | "catalog"
  | "unknown";

export type DocumentFile = {
  id: string;
  filename: string;
  mimeType: string;
  storageUrl?: string | null;
  localPath?: string | null;
  uploadedAt: string;
};

/** Runtime input — optional bytes for tests/API without storage round-trip. */
export type DocumentFileInput = DocumentFile & {
  content?: Uint8Array | Buffer;
};

export type DocumentClassification = {
  fileId: string;
  classification: DocumentClassificationType;
  confidence: number;
  reasons: string[];
};

export type TechnicalAttributes = {
  type?: string;
  mounting?: string;
  size?: string;
  length?: string;
  shape?: string;
  wattage?: string;
  lumens?: string;
  voltage?: string;
  driver?: string;
  dimming?: string;
  colorTemp?: string;
  cri?: string;
  beamAngle?: string;
  finish?: string;
  lens?: string;
  emergency?: string;
  environmentRating?: string;
  certifications?: string;
};

export type NormalizedHighlight = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type FixtureEvidence = {
  field: string;
  value: string;
  sourceFileId: string;
  sourceFileName: string;
  pageNumber?: number;
  sheetName?: string;
  row?: number;
  column?: string;
  cell?: string;
  evidenceText: string;
  confidence: number;
  /** Normalized 0–1 viewport coordinates for PDF row highlight overlays. */
  highlight?: NormalizedHighlight;
};

export type FixtureContactRoleGuess =
  | "manufacturer"
  | "rep"
  | "distributor"
  | "contractor"
  | "unknown";

export type FixtureContact = {
  name?: string;
  company?: string;
  email?: string;
  phone?: string;
  domain?: string;
  roleGuess: FixtureContactRoleGuess;
  confidence: number;
  evidence: FixtureEvidence[];
};

export type FixtureCandidateStatus =
  | "ready_for_search"
  | "needs_user_review"
  | "missing_required_data"
  | "conflicting_data"
  | "likely_duplicate"
  | "low_confidence_extraction";

export type FixtureCandidate = {
  id: string;
  tag?: string;
  manufacturerRaw?: string;
  manufacturerNormalized?: string;
  modelNumberRaw?: string;
  modelNumberCleanGuess?: string;
  description?: string;
  quantity?: number;
  locations: string[];
  drawingRefs: string[];
  technicalAttributes: TechnicalAttributes;
  contacts: FixtureContact[];
  images: string[];
  evidence: FixtureEvidence[];
  conflicts: string[];
  missingRequiredFields: Array<"tag" | "manufacturer" | "modelNumber">;
  confidence: number;
  status: FixtureCandidateStatus;
  searchHints: string[];
  /** Runtime-only PNG extracted from schedule PDF TYPE column (persisted on extract). */
  scheduleProductImagePng?: Buffer;
};

export type FixtureHandoffPackage = {
  projectId?: string;
  sourceDocuments: DocumentClassification[];
  fixtures: FixtureCandidate[];
  globalContacts: FixtureContact[];
  manufacturerDomainHints: string[];
  extractionSummary: {
    fileCount: number;
    fixtureCount: number;
    readyCount: number;
    needsReviewCount: number;
  };
  warnings: string[];
  needsReview: boolean;
};

/** Internal extraction units (deterministic pipeline stages). */
export type PdfPageText = {
  pageNumber: number;
  text: string;
  tableTsv: string;
};

export type DetectedTable = {
  sourceFileId: string;
  pageNumber?: number;
  sheetName?: string;
  headerRowIndex: number;
  headers: string[];
  rows: string[][];
};

export type PdfExtractionUnit = {
  fileId: string;
  filename: string;
  pages: PdfPageText[];
  detectedTables: DetectedTable[];
  imageCandidates: Array<{ pageNumber: number; note: string }>;
  contacts: FixtureContact[];
  /** TODO: OCR / vision crops */
  ocrPending: boolean;
};

export type ExcelSheetUnit = {
  name: string;
  rows: string[][];
  hidden?: boolean;
};

export type ExcelExtractionUnit = {
  fileId: string;
  filename: string;
  sheets: ExcelSheetUnit[];
  detectedTables: DetectedTable[];
  contacts: FixtureContact[];
};

export type DrawingTagStub = {
  tag: string;
  pageNumber: number;
  confidence: number;
  evidenceText: string;
};
