import type { FixtureSeed } from "@/lib/fixture-intake/types";

export type FixtureModelPrefixHint = {
  manufacturer: string;
  productName: string;
  productFamily?: string;
  source: string;
};

type PrefixHintRule = FixtureModelPrefixHint & {
  pattern: RegExp;
};

const PREFIX_HINTS: PrefixHintRule[] = [
  {
    pattern: /\bSOL-RD\b/i,
    manufacturer: "Amerlux",
    productName: 'Solace 3" Shallow Round Downlight',
    productFamily: "Solace",
    source: "model-prefix:SOL-RD",
  },
  {
    pattern: /\bFIN(?:-RD|PW)\b/i,
    manufacturer: "Amerlux",
    productName: "Finch Round Downlight",
    productFamily: "Finch",
    source: "model-prefix:FIN",
  },
  {
    pattern: /\bCAR2(?:[-.])\b/i,
    manufacturer: "Amerlux",
    productName: 'Carisma 2"',
    productFamily: "Carisma 2",
    source: "model-prefix:CAR2",
  },
  {
    pattern: /\b(?:GRUV(?:\d(?:\.\d)?)?|EDR-\d+-GRUV)\b/i,
    manufacturer: "Amerlux",
    productName: "Gruv",
    productFamily: "Gruv",
    source: "model-prefix:GRUV",
  },
  {
    pattern: /\bRK250RD\b/i,
    manufacturer: "Amerlux",
    productName: "Rook 250 Round Pendant",
    productFamily: "Rook 250",
    source: "model-prefix:RK250RD",
  },
  {
    pattern: /\bPIC2\b/i,
    manufacturer: "Acolyte",
    productName: "Piccolo",
    productFamily: "Piccolo",
    source: "model-prefix:PIC2",
  },
  {
    pattern: /\bDRVW\d+/i,
    manufacturer: "Acolyte",
    productName: "24V Dimmable Driver",
    productFamily: "Drivers",
    source: "model-prefix:DRVW",
  },
  {
    pattern: /\bRB90SWS/i,
    manufacturer: "Acolyte",
    productName: "RibbonLyte",
    productFamily: "RibbonLyte",
    source: "model-prefix:RB90SWS",
  },
  {
    pattern: /\bNLCP/i,
    manufacturer: "Acolyte",
    productName: "Neon Contour Plus",
    productFamily: "Neon Contour Plus",
    source: "model-prefix:NLCP",
  },
  {
    pattern: /\b(?:IP672PIN[FM]|Z-(?:FA|CUSTCRB)|RBMNTSIL)\b/i,
    manufacturer: "Acolyte",
    productName: "Acolyte accessory",
    productFamily: "Accessories",
    source: "model-prefix:acolyte-accessory",
  },
  {
    pattern: /\bLRS[248]?-/i,
    manufacturer: "XtraLight",
    productName: "Linear Radial Strip",
    productFamily: "LRS",
    source: "model-prefix:LRS",
  },
  {
    pattern: /\b(?:MSTRPDLPC\d+|STRAND\s+ONION\s+PENDANT)\b/i,
    manufacturer: "Muuto",
    productName: "Strand Pendant Lamp",
    productFamily: "Strand",
    source: "model-prefix:MSTRPDLPC",
  },
  {
    pattern: /\b4805-\d+/i,
    manufacturer: "Eureka Lighting",
    productName: "Odeon",
    productFamily: "Odeon",
    source: "model-prefix:4805",
  },
  {
    pattern: /\bCP7120\b/i,
    manufacturer: "Visa Lighting",
    productName: "Zume In",
    productFamily: "Zume",
    source: "model-prefix:CP7120",
  },
  {
    pattern: /\bLP70148\b/i,
    manufacturer: "Kuzco Lighting",
    productName: "Gramercy Linear Pendant",
    productFamily: "Gramercy",
    source: "model-prefix:LP70148",
  },
];

export function modelPrefixHintForModel(
  model?: string | null,
  description?: string | null
): FixtureModelPrefixHint | null {
  const haystack = `${model ?? ""} ${description ?? ""}`.trim();
  if (!haystack) return null;

  const match = PREFIX_HINTS.find((hint) => hint.pattern.test(haystack));
  if (!match) return null;

  const { pattern, ...hint } = match;
  void pattern;
  return hint;
}

export function modelPrefixHintForFixtureSeed(seed: FixtureSeed): FixtureModelPrefixHint | null {
  const evidenceText = seed.sourceEvidence
    .map((item) => `${item.fieldName} ${item.value ?? ""} ${item.rawText ?? ""}`)
    .join(" ");

  return modelPrefixHintForModel(
    seed.modelNumberRaw ?? seed.modelNumberCleanGuess,
    [seed.description, evidenceText].filter(Boolean).join(" ")
  );
}

export function isModelLikeDescription(value: string, model?: string | null): boolean {
  const candidate = normalizeModelComparable(stripDescriptionLabel(value));
  const modelComparable = normalizeModelComparable(model);
  return Boolean(candidate && modelComparable && candidate === modelComparable);
}

function stripDescriptionLabel(value: string): string {
  return value
    .trim()
    .replace(/^(?:model|catalog|catalogue|part\s*number|luminaire\s*code)\s*[:#-]\s*/i, "");
}

function normalizeModelComparable(value?: string | null): string {
  return value?.trim().toLowerCase().replace(/[^a-z0-9]+/g, "") ?? "";
}
