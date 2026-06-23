import type {
  ExtractionResult,
  FixtureSeed,
  IntakeDocument,
} from "@/lib/fixture-intake/types";
import type { ProjectContextFile } from "@/lib/fixture-intake/project-context";
import type {
  ResolvedFixture,
  SpecFindResult,
} from "@/lib/services/spec-searcher/types";

export type BidFixtureDecision = "pending" | "promoted" | "eliminated";

export type BidFeatureGroup = "technical" | "commercial";

export type BidFeatureComparisonStatus =
  | "match"
  | "mismatch"
  | "missing_bid"
  | "missing_spec"
  | "unknown";

export type BidFeatureComparisonRow = {
  key: string;
  label: string;
  group: BidFeatureGroup;
  specValue: string | number | null;
  bidValue: string | number | null;
  status: BidFeatureComparisonStatus;
  blocker: boolean;
};

export type BidValidationBlocker = {
  code: string;
  label: string;
  detail: string;
  severity: "blocker" | "review";
};

export type BidFixtureDecisionRecord = {
  decision: BidFixtureDecision;
  note?: string | null;
  updatedAt: string;
};

export type BidFixtureLinkRecord = {
  specFixtureId: string | null;
  rank?: number | null;
  updatedAt: string;
};

export type BidFixtureLinkKind =
  | "exact_tag"
  | "normalized_tag"
  | "model_number"
  | "manual"
  | "unmatched";

export type BidCommercialQuantitySource = "bod" | "bid" | "inferred";

export type BidCommercialPriceSource = "bid" | "calculated";

export type BidOemComparisonStatus =
  | "matched"
  | "mismatch"
  | "bid_gap"
  | "spec_gap"
  | "pending_bid_oem"
  | "pending_spec_oem"
  | "unlinked";

export type BidOemComparison = {
  status: BidOemComparisonStatus;
  label: string;
  specModelNumber: string | null;
  bidModelNumber: string | null;
  specGapCount: number;
  bidGapCount: number;
};

export type BidDecisionReadinessStatus =
  | "ready"
  | "needs_link"
  | "needs_oem"
  | "needs_gap_resolution"
  | "review_mismatch";

export type BidDecisionReadiness = {
  status: BidDecisionReadinessStatus;
  label: string;
  ready: boolean;
  reasons: string[];
};

export type BidFixtureComparison = {
  bidDocumentId: string;
  bidFixtureId: string;
  bidFixture: FixtureSeed;
  linkedSpecFixtureId: string | null;
  linkedSpecTag: string | null;
  linkKind: BidFixtureLinkKind;
  bidRank: number | null;
  specFixture: FixtureSeed | null;
  specOemResult: ResolvedFixture | null;
  bidSpecFindResult: SpecFindResult | null;
  bidOemResult: ResolvedFixture | null;
  oemComparison: BidOemComparison;
  decisionReadiness: BidDecisionReadiness;
  featureRows: BidFeatureComparisonRow[];
  blockers: BidValidationBlocker[];
  commercial: {
    quantity: number | null;
    unitPrice: string | null;
    extendedPrice: string | null;
    quantitySource?: BidCommercialQuantitySource | null;
    unitPriceSource?: BidCommercialPriceSource | null;
    extendedPriceSource?: BidCommercialPriceSource | null;
    leadTime: string | null;
    alternate: string | null;
    notes: string | null;
  };
  decision: BidFixtureDecision;
  decisionNote: string | null;
};

export type BidDocumentComparison = {
  document: IntakeDocument;
  uploadedAt: string;
  vendorName: string | null;
  sourceDocumentIds?: string[];
  contextFiles?: ProjectContextFile[];
  fixtures: BidFixtureComparison[];
  summary: {
    totalFixtures: number;
    linkedFixtures: number;
    unresolvedOemFixtures: number;
    pricedFixtures: number;
    decisionReadyFixtures: number;
      reviewRequiredFixtures: number;
      promotedFixtures: number;
      eliminatedFixtures: number;
      featureMismatchFixtures: number;
      commercialGapFixtures: number;
  };
};

export type BidComparisonResponse = {
  specDocument: IntakeDocument;
  specFixtures: FixtureSeed[];
  bids: BidDocumentComparison[];
};

export type BidFileItem = {
  id: string;
  documentId: string;
  filename: string;
  contentType: string | null;
  size: number | null;
  uploadedAt: string | null;
  contextLineCount: number | null;
  warnings: string[];
  source: "document" | "context";
  viewUrl: string;
  downloadUrl: string;
};

export type BidFileGroup = {
  bidderName: string;
  bidDocumentIds: string[];
  files: BidFileItem[];
};

export type BidFilesResponse = {
  specDocumentId: string;
  groups: BidFileGroup[];
  totalFiles: number;
};

export type BidUploadBatchItem =
  | {
      filename: string;
      status: "uploaded";
      bidDocument: ExtractionResult;
      specFindResults: SpecFindResult[];
      modelConfigureResults: ResolvedFixture[];
    }
  | {
      filename: string;
      status: "failed";
      error: string;
    };

export type BidUploadResponse = {
  run?: {
    id: string;
    status: string;
    step: string;
    errorMessage?: string | null;
  };
  runId?: string;
  bidDocument?: ExtractionResult;
  bidDocuments?: ExtractionResult[];
  uploads?: BidUploadBatchItem[];
  failedUploads?: number;
  comparison: BidComparisonResponse;
};

export type BidValidationResponse = {
  comparison: BidComparisonResponse;
  totalBidDocuments: number;
  processedBidDocuments: number;
  totalFixtures: number;
  processedFixtures: number;
  searchableFixtures: number;
  specFindResults: SpecFindResult[];
  modelConfigureResults: ResolvedFixture[];
  failures: Array<{
    bidDocumentId: string;
    bidFixtureId?: string | null;
    filename?: string | null;
    error: string;
  }>;
};
