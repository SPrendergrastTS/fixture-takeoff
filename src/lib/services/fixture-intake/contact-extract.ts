import type { DocumentFileInput, FixtureContact } from "@/lib/services/fixture-intake/types";
import { appendEvidence } from "@/lib/services/fixture-intake/evidence-builder";

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

export function extractContactsFromExcelText(
  file: DocumentFileInput,
  text: string
): FixtureContact[] {
  const contacts: FixtureContact[] = [];
  for (const email of [...new Set(text.match(EMAIL_RE) ?? [])].slice(0, 12)) {
    const domain = email.split("@")[1]?.toLowerCase() ?? "";
    contacts.push({
      email,
      domain,
      roleGuess: "unknown",
      confidence: 0.65,
      evidence: appendEvidence([], {
        field: "contact.email",
        value: email,
        sourceFileId: file.id,
        sourceFileName: file.filename,
        evidenceText: email,
        confidence: 0.65,
      }),
    });
  }
  return contacts;
}
