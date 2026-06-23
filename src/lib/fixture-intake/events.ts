import type { IntakeDocument } from "@/lib/fixture-intake/types";

export type IntakeUploadPayload = {
  projectName?: string;
  files: File[];
};

const INTAKE_DOCUMENTS_CHANGED = "fixture-intake:documents-changed";
const INTAKE_DOCUMENT_RENAMED = "fixture-intake:document-renamed";
const INTAKE_UPLOAD_DIALOG_OPEN = "fixture-intake:upload-dialog-open";
const INTAKE_UPLOAD_SUBMIT = "fixture-intake:upload-submit";
const INTAKE_AGENT_ACTIVITY_CHANGED = "fixture-intake:agent-activity-changed";

let pendingUpload: IntakeUploadPayload | null = null;
const runningAgents = new Set<string>();

export function notifyIntakeAgentStarted(documentId: string) {
  if (typeof window === "undefined" || !documentId) return;
  if (runningAgents.has(documentId)) return;
  runningAgents.add(documentId);
  window.dispatchEvent(new CustomEvent(INTAKE_AGENT_ACTIVITY_CHANGED));
}

export function notifyIntakeAgentStopped(documentId: string) {
  if (typeof window === "undefined" || !documentId) return;
  if (!runningAgents.delete(documentId)) return;
  window.dispatchEvent(new CustomEvent(INTAKE_AGENT_ACTIVITY_CHANGED));
}

export function notifyIntakeDocumentsChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(INTAKE_DOCUMENTS_CHANGED));
}

export function notifyIntakeDocumentRenamed(document: IntakeDocument) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<IntakeDocument>(INTAKE_DOCUMENT_RENAMED, {
    detail: document,
  }));
}

export function subscribeIntakeDocumentsChanged(listener: () => void) {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(INTAKE_DOCUMENTS_CHANGED, listener);
  return () => window.removeEventListener(INTAKE_DOCUMENTS_CHANGED, listener);
}

export function subscribeIntakeDocumentRenamed(listener: (document: IntakeDocument) => void) {
  if (typeof window === "undefined") return () => undefined;
  const handle = (event: Event) => {
    listener((event as CustomEvent<IntakeDocument>).detail);
  };
  window.addEventListener(INTAKE_DOCUMENT_RENAMED, handle);
  return () => window.removeEventListener(INTAKE_DOCUMENT_RENAMED, handle);
}

export function openIntakeUploadDialog() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(INTAKE_UPLOAD_DIALOG_OPEN));
}

export function subscribeIntakeUploadDialogOpen(listener: () => void) {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(INTAKE_UPLOAD_DIALOG_OPEN, listener);
  return () => window.removeEventListener(INTAKE_UPLOAD_DIALOG_OPEN, listener);
}

export function submitIntakeUpload(payload: IntakeUploadPayload) {
  if (typeof window === "undefined") return;
  pendingUpload = payload;
  window.dispatchEvent(new CustomEvent(INTAKE_UPLOAD_SUBMIT));
}

export function consumePendingIntakeUpload(): IntakeUploadPayload | null {
  const payload = pendingUpload;
  pendingUpload = null;
  return payload;
}

export function subscribeIntakeUploadSubmit(listener: () => void) {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(INTAKE_UPLOAD_SUBMIT, listener);
  return () => window.removeEventListener(INTAKE_UPLOAD_SUBMIT, listener);
}

/** @deprecated Use openIntakeUploadDialog instead. */
export function requestIntakeUpload() {
  openIntakeUploadDialog();
}

/** @deprecated Use subscribeIntakeUploadDialogOpen instead. */
export function subscribeIntakeUploadRequested(listener: () => void) {
  return subscribeIntakeUploadDialogOpen(listener);
}
