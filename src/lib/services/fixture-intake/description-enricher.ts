import { lookupKnownManufacturerDomain } from "@/lib/services/fixtureManufacturerWeb.service";
import {
  cleanModelGuess,
  normalizeManufacturerName,
} from "@/lib/services/fixture-intake/fixture-candidate-detector";
import { appendEvidence } from "@/lib/services/fixture-intake/evidence-builder";
import type { FixtureCandidate, TechnicalAttributes } from "@/lib/services/fixture-intake/types";

const MANUFACTURER_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bPEERLESS(?:\s+LIGHTING|\s+BY\s+ACUITY)?\b/i, label: "Peerless Lighting" },
  { pattern: /\bLITHONIA(?:\s+LIGHTING)?\b/i, label: "Lithonia Lighting" },
  { pattern: /\bGOTHAM(?:\s+LIGHTING)?\b/i, label: "Gotham Lighting" },
  { pattern: /\bHOLOPHANE\b/i, label: "Holophane" },
  { pattern: /\bCOOPER\s+LIGHTING\b/i, label: "Cooper Lighting" },
  { pattern: /\bACUITY\s+BRANDS\b/i, label: "Acuity Brands" },
  { pattern: /\bJUNO\s+LIGHTING\b/i, label: "Juno Lighting" },
  { pattern: /\bCOLUMBIA\s+LIGHTING\b/i, label: "Columbia Lighting" },
  { pattern: /\bFINELITE\b/i, label: "Finelite" },
  { pattern: /\bPRULITE\b/i, label: "Prulite" },
  { pattern: /\bPRUDENTIAL\s+LIGHTING\b/i, label: "Prudential Lighting" },
  { pattern: /\bMARK\s+LIGHTING\b/i, label: "Mark Lighting" },
  { pattern: /\bALW\b/i, label: "Architectural Lighting Works" },
  { pattern: /\bARCHITECTURAL\s+LIGHTING\s+WORKS\b/i, label: "Architectural Lighting Works" },
  { pattern: /\bFLUORESCENT\s+LIGHTING\b/i, label: "Fluorescent Lighting" },
  { pattern: /\bSPEC\s+LIGHTING\b/i, label: "Spec Lighting" },
  { pattern: /\bFLUXWERX(?:\s+LIGHTING)?\b/i, label: "Fluxwerx Lighting" },
];

const MODEL_STOP_TOKENS = new Set([
  "LED",
  "FLUSH",
  "FLSH",
  "RECESSED",
  "SUSP",
  "SUSPENDED",
  "PENDANT",
  "SURFACE",
  "MOUNT",
  "MOUNTED",
  "DIRECT",
  "INDIRECT",
  "FIXTURE",
  "FIXTURES",
  "UNV",
  "UNIVERSAL",
  "CRI",
  "K",
  "V",
  "VA",
  "W",
  "WATT",
  "WATTS",
  "VOLT",
  "VOLTS",
  "REFER",
  "PER",
  "PLANS",
  "LIGHTING",
  "LENGTH",
  "DIMMING",
  "DIMMABLE",
]);

const TRAILING_NOISE =
  /\s+(?:REFER\s+TO\s+LIGHTING\s+PLANS.*|[A-Z]{2,}\s*,\s*[A-Z]{2}\s*,\s*\d{5}.*)$/i;

function titleCaseWords(value: string): string {
  return value
    .trim()
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

function detectManufacturer(description: string): string | undefined {
  for (const entry of MANUFACTURER_PATTERNS) {
    if (entry.pattern.test(description)) return entry.label;
  }

  const genericLighting = description.match(
    /^([A-Z][A-Z0-9\s&\-']{2,48}?LIGHTING)\b/i
  );
  if (genericLighting?.[1]) {
    return titleCaseWords(genericLighting[1]);
  }

  const leadingBrand = description.match(/^([A-Z][A-Z0-9&\-']{2,30})\s+[A-Z0-9]/);
  if (leadingBrand?.[1] && lookupKnownManufacturerDomain(leadingBrand[1])) {
    return titleCaseWords(leadingBrand[1]);
  }

  return undefined;
}

function stripManufacturerPrefix(description: string, manufacturerRaw: string): string {
  let remainder = description.trim();
  for (const entry of MANUFACTURER_PATTERNS) {
    remainder = remainder.replace(entry.pattern, " ");
  }
  const escaped = manufacturerRaw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  remainder = remainder.replace(new RegExp(`^${escaped}`, "i"), " ");
  return remainder.replace(/\s+/g, " ").trim();
}

function normalizeModelToken(rawToken: string): string {
  return rawToken.replace(/^[("']+|[)"',]+$/g, "");
}

function shouldStopModelToken(token: string): boolean {
  const upper = token.toUpperCase();
  if (MODEL_STOP_TOKENS.has(upper)) return true;
  if (/^R\(PER$/i.test(token) || upper === "PER") return true;
  if (/^\d+X\d+$/i.test(token) || /^\d+FT$/i.test(token)) return true;
  if (/^@/.test(token)) return true;
  if (upper === "VA" || upper === "W") return true;
  if (/^\d+$/.test(token) && Number(token) >= 100) return true;
  return false;
}

function isSpacedOrderSegment(token: string): boolean {
  if (shouldStopModelToken(token)) return false;
  if (/^\d+$/.test(token)) return Number(token) < 100;
  return /^[A-Z0-9]{1,4}$/i.test(token);
}

function extractCompactModelTokens(tokens: string[]): string | undefined {
  const modelTokens: string[] = [];

  for (const rawToken of tokens) {
    const token = normalizeModelToken(rawToken);
    if (!token) continue;
    if (shouldStopModelToken(token)) break;

    const looksLikeModel =
      /^[A-Z0-9][A-Z0-9\-/]{1,}$/i.test(token) && (/\d/.test(token) || modelTokens.length > 0);

    if (modelTokens.length === 0) {
      if (looksLikeModel) {
        modelTokens.push(token);
        continue;
      }
      break;
    }

    if (
      /^[A-Z]{2,5}$/i.test(token) &&
      !/\d/.test(token) &&
      modelTokens.length === 1
    ) {
      modelTokens.push(token);
      continue;
    }

    if (/^[A-Z0-9\-/]{2,6}$/i.test(token) && modelTokens.length < 2 && /\d/.test(token)) {
      modelTokens.push(token);
      continue;
    }
    break;
  }

  return modelTokens.length > 0 ? modelTokens.join(" ") : undefined;
}

function extractSpacedOrderCode(tokens: string[]): string | undefined {
  const segments: string[] = [];

  for (const rawToken of tokens) {
    const token = normalizeModelToken(rawToken);
    if (!token) continue;
    if (segments.length > 0 && shouldStopModelToken(token)) break;
    if (!isSpacedOrderSegment(token)) break;

    segments.push(token);
    if (segments.length >= 14) break;
  }

  if (segments.length === 0) return undefined;
  if (segments.length === 1 && !/\d/.test(segments[0]!)) return segments[0];
  return segments.length > 1 ? segments.join(" ") : undefined;
}

function extractModelFromRemainder(remainder: string): string | undefined {
  const tokens = remainder.split(/\s+/).filter(Boolean);
  return extractCompactModelTokens(tokens) ?? extractSpacedOrderCode(tokens);
}

function detectModelFromDescription(description: string, manufacturerRaw?: string): string | undefined {
  let remainder = description.trim();
  if (manufacturerRaw) {
    remainder = stripManufacturerPrefix(description, manufacturerRaw);
  }
  remainder = remainder.replace(TRAILING_NOISE, "").trim();
  return extractModelFromRemainder(remainder);
}

export function cleanupScheduleDescription(description: string, tag?: string): string {
  let cleaned = description.replace(/\s+/g, " ").trim();
  cleaned = cleaned.replace(TRAILING_NOISE, "").trim();

  if (tag) {
    cleaned = cleaned.replace(new RegExp(`\\s+${tag}\\s*$`, "i"), "").trim();
  }

  return cleaned;
}

function parseTechnicalAttributesFromDescription(description: string): TechnicalAttributes {
  const attrs: TechnicalAttributes = {};
  const upper = description.toUpperCase();

  if (/\bRECESSED\b/.test(upper)) attrs.mounting = "Recessed";
  else if (/\bSUSP(?:ENDED)?\b|\bPENDANT\b/.test(upper)) attrs.mounting = "Suspended";
  else if (/\bSURFACE\s+MOUNT(?:ED)?\b/.test(upper)) attrs.mounting = "Surface mount";
  else if (/\bWALL\s+MOUNT(?:ED)?\b|\bAWL\b/.test(upper)) attrs.mounting = "Wall mount";

  const voltageMatches = [...description.matchAll(/\b(\d{2,3})\s*V(?:OLT)?S?\b/gi)]
    .map((match) => Number(match[1]))
    .filter((value) => Number.isFinite(value) && value >= 100);
  if (voltageMatches.length > 0) {
    attrs.voltage = `${voltageMatches[voltageMatches.length - 1]}V`;
  }

  if (/\b0-?10V\b/i.test(description) || /\b1%\s*0-?10V\b/i.test(description)) {
    attrs.dimming = "0-10V";
  } else if (/\bDALI\b/i.test(description)) {
    attrs.dimming = "DALI";
  }

  const cct = description.match(/\b(\d{4})K\b/i);
  if (cct?.[1]) attrs.colorTemp = `${cct[1]}K`;

  const cri =
    description.match(/\b(\d{2})CRI\b/i) ??
    description.match(/\bCRI\s*(\d{2,3})\b/i) ??
    description.match(/\b(\d{2,3})\s*CRI\b/i);
  if (cri?.[1]) attrs.cri = cri[1];

  const lumens =
    description.match(/\b(\d{3,5})\s*lm\b/i) ??
    description.match(/output:\s*(\d{3,5})\s*lm/i);
  if (lumens?.[1]) attrs.lumens = `${lumens[1]}lm`;

  if (/\bLED\b/i.test(description)) attrs.type = "LED";

  const mountHeight = description.match(/@\s*(\d+'(?:-\d+")?)\s*AFF/i);
  if (mountHeight?.[1]) attrs.length = mountHeight[1];

  return attrs;
}

function mergeTechnicalAttributes(
  existing: TechnicalAttributes,
  parsed: TechnicalAttributes
): TechnicalAttributes {
  return {
    ...existing,
    ...Object.fromEntries(
      Object.entries(parsed).filter(([, value]) => Boolean(value && String(value).trim()))
    ),
  };
}

export function enrichCandidateFromScheduleDescription(
  candidate: FixtureCandidate
): FixtureCandidate {
  const rawDescription = candidate.description?.trim();
  if (!rawDescription || rawDescription.length < 12) return candidate;

  const description = cleanupScheduleDescription(rawDescription, candidate.tag);
  const manufacturerRaw =
    candidate.manufacturerRaw?.trim() || detectManufacturer(description);
  const modelNumberRaw =
    candidate.modelNumberRaw?.trim() ||
    (manufacturerRaw ? detectModelFromDescription(description, manufacturerRaw) : undefined);

  const parsedAttrs = parseTechnicalAttributesFromDescription(description);
  const technicalAttributes = mergeTechnicalAttributes(
    candidate.technicalAttributes ?? {},
    parsedAttrs
  );

  if (!manufacturerRaw && !modelNumberRaw && Object.keys(parsedAttrs).length === 0) {
    return { ...candidate, description };
  }

  const evidence = [...candidate.evidence];
  if (manufacturerRaw && !candidate.manufacturerRaw?.trim()) {
    appendEvidence(evidence, {
      field: "manufacturerRaw",
      value: manufacturerRaw,
      sourceFileId: "schedule-description",
      sourceFileName: "schedule-description",
      evidenceText: description.slice(0, 240),
      confidence: 0.72,
    });
  }
  if (modelNumberRaw && !candidate.modelNumberRaw?.trim()) {
    appendEvidence(evidence, {
      field: "modelNumberRaw",
      value: modelNumberRaw,
      sourceFileId: "schedule-description",
      sourceFileName: "schedule-description",
      evidenceText: description.slice(0, 240),
      confidence: 0.68,
    });
  }

  return {
    ...candidate,
    description,
    manufacturerRaw: manufacturerRaw ?? candidate.manufacturerRaw,
    manufacturerNormalized: manufacturerRaw
      ? normalizeManufacturerName(manufacturerRaw)
      : candidate.manufacturerNormalized,
    modelNumberRaw: modelNumberRaw ?? candidate.modelNumberRaw,
    modelNumberCleanGuess:
      modelNumberRaw != null
        ? cleanModelGuess(modelNumberRaw)
        : candidate.modelNumberCleanGuess,
    technicalAttributes,
    evidence,
    confidence: scoreEnrichedConfidence(
      candidate,
      manufacturerRaw,
      modelNumberRaw,
      description
    ),
  };
}

function scoreEnrichedConfidence(
  candidate: FixtureCandidate,
  manufacturerRaw?: string,
  modelNumberRaw?: string,
  description?: string
): number {
  let score = 0.2;
  if (candidate.tag) score += 0.2;
  if (manufacturerRaw) score += 0.2;
  if (modelNumberRaw) score += 0.25;
  if (description && description.length >= 12) score += 0.1;
  if ((candidate.evidence?.length ?? 0) > 1) score += 0.05;
  return Math.min(0.95, score);
}

export function enrichCandidatesFromScheduleDescription(
  candidates: FixtureCandidate[]
): FixtureCandidate[] {
  return candidates.map(enrichCandidateFromScheduleDescription);
}
