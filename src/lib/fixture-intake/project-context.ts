export type ProjectContextExtractionStatus =
  | "pending"
  | "readable"
  | "partial"
  | "needs_ocr"
  | "unsupported"
  | "failed";

export type ProjectContextFile = {
  id: string;
  documentId: string;
  filename: string;
  contentType: string | null;
  size: number;
  uploadedAt: string;
  extractedTextLength: number;
  contextLineCount: number;
  summary: string | null;
  warnings: string[];
  extractionStatus?: ProjectContextExtractionStatus;
  analyzedAt?: string | null;
  pageCount?: number | null;
  readablePageCount?: number | null;
  viewUrl?: string;
  downloadUrl?: string;
};

export type ProjectContextResponse = {
  documentId: string;
  files: ProjectContextFile[];
  contextLineCount: number;
};

export type ProjectContextLiteOcrResponse = {
  context: ProjectContextResponse;
  filesProcessed: number;
  pagesProcessed: number;
  textLineCount: number;
  warnings: string[];
};
