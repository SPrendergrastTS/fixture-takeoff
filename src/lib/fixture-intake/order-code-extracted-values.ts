import type { FixtureSeed } from "@/lib/fixture-intake/types";

export type PdfExtractedOrderCodeValue = {
  label: string;
  value: string;
};

export type PdfExtractedOrderCodeValues = Record<string, PdfExtractedOrderCodeValue>;

const EXTRACTED_FIELD_LABELS: Record<string, string> = {
  manufacturerRaw: "Manufacturer",
  manufacturer: "Manufacturer",
  modelNumberRaw: "Model",
  model: "Model",
  catalogNumber: "Catalog #",
  productName: "Product",
  scheduleDescription: "Description",
  description: "Description",
  quantity: "Quantity",
  mounting: "Mounting",
  voltage: "Voltage",
  wattage: "Wattage",
  size: "Size",
  length: "Length",
  dimensions: "Dimensions",
  width: "Width",
  height: "Height",
  depth: "Depth",
  diameter: "Diameter",
  cutOutRequired: "Cut out required",
  recessDepth: "Recess depth",
  spikeLength: "Spike length",
  weight: "Weight",
  efficacy: "Efficacy",
  cri: "CRI",
  finish: "Finish",
  distribution: "Distribution",
  beamAngle: "Beam angle",
  lens: "Lens",
  emergency: "Emergency",
  environmentRating: "Environment",
  certifications: "Certifications",
  accessories: "Accessories",
  control: "Control",
  lumens: "Lumens",
  colorTemp: "Color temp",
  dimming: "Dimming",
  remarks: "Remarks",
};

const ORDER_CODE_PDF_FIELD_ALIASES: Record<string, string[]> = {
  "Catalog Number": [
    "modelNumberRaw",
    "model",
    "catalogNumber",
    "Luminaire code",
    "Luminaire code:",
  ],
  Finish: ["Finish", "Finish:", "finish"],
  "Color Temperature": [
    "colorTemp",
    "Colour temperature",
    "Colour temperature:",
    "Color temperature",
    "Color temperature:",
    "Color temp",
  ],
  Wattage: [
    "wattage",
    "Wattage",
    "Watts",
    "Power consumption",
    "Power consumption:",
    "Power consumptions",
    "Power consumptions:",
    "Rated input",
    "Rated input:",
  ],
  Voltage: ["voltage", "Voltage", "Voltage:", "Volt", "Volt:"],
  Mounting: ["mounting", "Mounting", "Mounting:", "Mount", "Mount:"],
  Size: ["size", "Size", "Size:", "dimensions", "Dimensions", "Dimensions:"],
  Dimensions: ["dimensions", "Dimensions", "Dimensions:", "size", "Size", "Size:"],
  Length: ["length", "Length", "Length:"],
  Width: ["width", "Width", "Width:"],
  Height: ["height", "Height", "Height:"],
  Depth: ["depth", "Depth", "Depth:"],
  Diameter: ["diameter", "Diameter", "Diameter:", "Dia", "Dia:", "Diam", "Diam:"],
  "Cut Out": [
    "cutOutRequired",
    "Cut out",
    "Cut out:",
    "Cut out required",
    "Cut out required:",
    "Cutout",
    "Cutout:",
  ],
  "Recess Depth": ["recessDepth", "Recess depth", "Recess depth:", "Recessed depth"],
  "Spike Length": ["spikeLength", "Spike length", "Spike length:"],
  Weight: ["weight", "Weight", "Weight:", "WT", "WT:"],
  Efficacy: ["efficacy", "Efficacy", "Efficacy:"],
  Beam: ["Beam", "Beam:", "Beam angle", "Beam angle:"],
  "Light Distribution": [
    "lightDistribution",
    "Light distribution",
    "Light distribution:",
    "Distribution",
    "Beam",
    "Beam angle",
    "Optic",
    "Optics",
  ],
  Distribution: ["distribution", "Distribution", "Distribution:", "Light distribution"],
  Lumens: ["lumens", "Lumens", "Luminaire lumens output", "Luminaire lumens output:"],
  Driver: ["driver", "Driver", "Power supply", "Power supply:"],
  Dimming: ["Control", "Control:", "dimming", "Dimming"],
  Control: ["control", "Control", "Control:", "dimming", "Dimming"],
  CRI: [
    "cri",
    "CRI",
    "Colour rendering",
    "Colour rendering:",
    "Colour rendering (CRI)",
    "Colour rendering (CRI):",
    "Color rendering",
    "Color rendering:",
    "Color rendering (CRI)",
    "Color rendering (CRI):",
  ],
  "Color Rendering": ["cri", "CRI", "Color rendering", "Color rendering (CRI)"],
  "Colour Rendering": ["cri", "CRI", "Colour rendering", "Colour rendering (CRI)"],
  Lens: ["lens", "Lens", "Lens:"],
  Emergency: ["emergency", "Emergency", "Emergency:"],
  "IP Rating": [
    "environmentRating",
    "IP",
    "IP rating",
    "IP rating:",
    "Ingress protection",
    "Ingress protection:",
  ],
  IP: ["environmentRating", "IP", "IP rating", "IP rating:", "Ingress protection"],
  "Ingress Protection": ["environmentRating", "Ingress protection", "IP rating"],
  Certifications: ["certifications", "Certifications", "Certification"],
  Accessories: ["accessories", "Accessories", "Accessories:"],
};

const ORDER_CODE_TECHNICAL_ATTRIBUTE_ALIASES: Record<string, string[]> = {
  "Catalog Number": ["modelNumberRaw", "modelNumberCleanGuess"],
  Finish: ["finish"],
  "Color Temperature": ["colorTemp", "colorTemperature"],
  Wattage: ["wattage"],
  Voltage: ["voltage"],
  Mounting: ["mounting"],
  Size: ["size", "dimensions"],
  Dimensions: ["dimensions", "size"],
  Length: ["length"],
  Width: ["width"],
  Height: ["height"],
  Depth: ["depth"],
  Diameter: ["diameter"],
  "Cut Out": ["cutOutRequired"],
  "Recess Depth": ["recessDepth"],
  "Spike Length": ["spikeLength"],
  Weight: ["weight"],
  Efficacy: ["efficacy"],
  Beam: ["beamAngle"],
  "Light Distribution": ["lightDistribution", "distribution", "beamAngle"],
  Distribution: ["distribution", "lightDistribution", "beamAngle"],
  Lumens: ["lumens"],
  Driver: ["driver"],
  Dimming: ["dimming", "control"],
  Control: ["control", "dimming"],
  CRI: ["cri"],
  "Color Rendering": ["cri"],
  "Colour Rendering": ["cri"],
  Lens: ["lens"],
  Emergency: ["emergency"],
  "IP Rating": ["environmentRating"],
  IP: ["environmentRating"],
  "Ingress Protection": ["environmentRating"],
  Certifications: ["certifications"],
  Accessories: ["accessories"],
};

export function extractedFieldLabel(fieldName: string): string {
  const explicit = EXTRACTED_FIELD_LABELS[fieldName];
  if (explicit) return explicit;
  const spaced = fieldName
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim();
  return spaced.replace(/^./, (c) => c.toUpperCase());
}

export function pdfExtractedValuesForOrderCode(
  fixture: FixtureSeed
): PdfExtractedOrderCodeValues {
  const values: PdfExtractedOrderCodeValues = {};

  for (const segmentName of Object.keys(ORDER_CODE_PDF_FIELD_ALIASES)) {
    const evidence = findPdfExtractedEvidence(
      fixture.sourceEvidence,
      ORDER_CODE_PDF_FIELD_ALIASES[segmentName] ?? []
    );
    if (evidence) {
      values[segmentName] = evidence;
      continue;
    }

    const technical = findTechnicalAttributeValue(
      fixture,
      ORDER_CODE_TECHNICAL_ATTRIBUTE_ALIASES[segmentName] ?? []
    );
    if (technical) values[segmentName] = technical;
  }

  return values;
}

function findPdfExtractedEvidence(
  evidence: FixtureSeed["sourceEvidence"],
  fieldAliases: string[]
): PdfExtractedOrderCodeValue | null {
  const aliasKeys = new Set(fieldAliases.map(normalizeExtractedFieldName));
  const item = evidence.find((candidate) => {
    const value = candidate.value?.trim();
    return Boolean(value) && aliasKeys.has(normalizeExtractedFieldName(candidate.fieldName));
  });
  if (!item?.value?.trim()) return null;

  return {
    label: extractedFieldLabel(item.fieldName),
    value: item.value.trim(),
  };
}

function findTechnicalAttributeValue(
  fixture: FixtureSeed,
  aliases: string[]
): PdfExtractedOrderCodeValue | null {
  for (const alias of aliases) {
    const value =
      alias === "modelNumberRaw"
        ? fixture.modelNumberRaw
        : alias === "modelNumberCleanGuess"
          ? fixture.modelNumberCleanGuess
          : fixture.technicalAttributes[alias];
    if (typeof value !== "string" || !value.trim()) continue;
    return {
      label: extractedFieldLabel(alias),
      value: value.trim(),
    };
  }

  return null;
}

function normalizeExtractedFieldName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}
