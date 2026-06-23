export type BidUploadSummaryItem = {
  filename: string;
  status: "uploaded" | "failed";
  error?: string;
};

export function isSupportedBidDocumentFile(file: Pick<File, "name" | "type">): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return (
    name.endsWith(".pdf") ||
    name.endsWith(".csv") ||
    name.endsWith(".tsv") ||
    name.endsWith(".txt") ||
    name.endsWith(".md") ||
    name.endsWith(".json") ||
    name.endsWith(".docx") ||
    name.endsWith(".xlsx") ||
    name.endsWith(".xlsm") ||
    name.endsWith(".eml") ||
    name.endsWith(".msg") ||
    type.includes("pdf") ||
    type.startsWith("text/") ||
    type === "text/csv" ||
    type === "text/tab-separated-values" ||
    type === "application/json" ||
    type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    type === "application/vnd.ms-excel.sheet.macroenabled.12" ||
    type.includes("spreadsheet") ||
    type === "message/rfc822" ||
    type === "application/vnd.ms-outlook"
  );
}

export function isEmailBidUploadFile(file: Pick<File, "name" | "type">): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return (
    name.endsWith(".eml") ||
    name.endsWith(".msg") ||
    type === "message/rfc822" ||
    type === "application/vnd.ms-outlook"
  );
}

export function isZipBidUploadFile(file: Pick<File, "name" | "type">): boolean {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return (
    name.endsWith(".zip") ||
    type === "application/zip" ||
    type === "application/x-zip-compressed" ||
    type === "multipart/x-zip"
  );
}

export function isSupportedBidUploadFile(file: Pick<File, "name" | "type">): boolean {
  return isSupportedBidDocumentFile(file) || isZipBidUploadFile(file);
}

export function unsupportedBidUploadMessage(file: Pick<File, "name">): string {
  return `${file.name} is not a supported bid upload. Use PDF, DOCX, XLSX/XLSM, CSV, TSV, JSON, text, EML, MSG, or ZIP.`;
}

export function unsupportedBidDocumentMessage(file: Pick<File, "name">): string {
  return `${file.name} is not a supported bid document. Use PDF, DOCX, XLSX/XLSM, CSV, TSV, JSON, text, EML, or MSG.`;
}

export function shouldResolveBidOem(formData: FormData): boolean {
  const resolveOemRaw = formData.get("resolveOem");
  if (typeof resolveOemRaw !== "string") return true;
  return !["0", "false", "no"].includes(resolveOemRaw.trim().toLowerCase());
}

export function summarizeBidUploadBatchFailures(
  uploads: BidUploadSummaryItem[] | undefined
): string | null {
  if (!uploads || uploads.length === 0) return null;

  const failed = uploads.filter((upload) => upload.status === "failed");
  if (failed.length === 0) return null;

  const uploadedCount = uploads.length - failed.length;
  const failedSummary = failed
    .slice(0, 3)
    .map((upload) => {
      const detail = upload.error?.replace(/[.]+$/, "");
      return detail ? `${upload.filename}: ${detail}` : `${upload.filename}: upload failed`;
    })
    .join("; ");
  const extraFailures = failed.length > 3 ? `; ${failed.length - 3} more` : "";
  const failureText = `${failed.length} bid upload${failed.length === 1 ? "" : "s"} failed: ${failedSummary}${extraFailures}.`;

  if (uploadedCount === 0) return failureText;
  return `${uploadedCount} bid${uploadedCount === 1 ? "" : "s"} uploaded. ${failureText}`;
}
