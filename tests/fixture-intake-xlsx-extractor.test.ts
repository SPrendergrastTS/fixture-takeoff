import { describe, expect, it } from "vitest";

import { extractExcelDocument } from "@/lib/services/fixture-intake/excel-extractor";
import { detectFixtureCandidatesFromExtractions } from "@/lib/services/fixture-intake/fixture-candidate-detector";
import type { DocumentFileInput } from "@/lib/services/fixture-intake/types";

describe("fixture intake XLSX extraction", () => {
  it("extracts BPR fixture-card workbook rows into clean fixture attributes", async () => {
    const file: DocumentFileInput = {
      id: "workbook-1",
      filename: "Schedule of Luminaires_annotated.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      uploadedAt: new Date(0).toISOString(),
      content: buildMinimalXlsx([
        [
          "Ref.",
          "Luminaire Image",
          "Description",
          "General Information",
          "Manufacturer",
          "Product range & Code No.",
          "Lamp(s)",
        ],
        [
          "L1",
          "Diameter:190mmHeight:251mmLength:378mm",
          "Surface mounted lower output gobo projector.Location:Colonnade pathwayControl:DALI dimmable integral driver.",
          "Finish:BlackIP rating:IP66Weight:tbc by manufacturer",
          "Company:WE-EFContact:Rob MarshTel. no:+44 (0)7904 255457email:r.marsh@we-ef.com",
          "Range:FLC220 LED (GP)Luminaire code:139-2512Acessories: Leaf pattern gobos.",
          "Lamp type: LEDLuminaire lumens output:1343lmPower consumptions:42WColour temperature: 2700KColour rendering (CRI)80Efficacy:32 lm/W",
        ],
      ]),
    };

    const excel = await extractExcelDocument(file);
    const [candidate] = detectFixtureCandidatesFromExtractions({
      files: [file],
      pdfUnits: [],
      excelUnits: [excel],
    });

    expect(candidate?.tag).toBe("L1");
    expect(candidate?.manufacturerRaw).toBe("WE-EF");
    expect(candidate?.modelNumberRaw).toBe("139-2512");
    expect(candidate?.description).toContain("Surface mounted lower output gobo projector");
    expect(candidate?.evidence.find((item) => item.field === "productName")?.value).toBe(
      "FLC220 LED (GP)"
    );
    expect(candidate?.technicalAttributes).toMatchObject({
      diameter: "190mm",
      height: "251mm",
      length: "378mm",
      finish: "Black",
      environmentRating: "IP66",
      weight: "tbc by manufacturer",
      type: "LED",
      lumens: "1343lm",
      wattage: "42W",
      colorTemp: "2700K",
      control: "DALI dimmable integral driver.",
      dimming: "DALI dimmable integral driver.",
    });
  });

  it("reads macro-enabled xlsm workbooks with the same lightweight worksheet parser", async () => {
    const file: DocumentFileInput = {
      id: "quote-workbook-1",
      filename: "Vendor quote.xlsm",
      mimeType: "application/vnd.ms-excel.sheet.macroEnabled.12",
      uploadedAt: new Date(0).toISOString(),
      content: buildMinimalXlsx([
        ["TYPE", "MANUFACTURER", "MODEL #", "QTY", "UNIT PRICE", "EXTENDED PRICE"],
        ["L2", "Selux", "SX 963 99-9", "1", "£21.00", "£21.00"],
      ]),
    };

    const excel = await extractExcelDocument(file);
    const [candidate] = detectFixtureCandidatesFromExtractions({
      files: [file],
      pdfUnits: [],
      excelUnits: [excel],
    });

    expect(candidate?.tag).toBe("L2");
    expect(candidate?.technicalAttributes).toMatchObject({
      bidUnitPrice: "£21.00",
      bidExtendedPrice: "£21.00",
    });
  });
});

function buildMinimalXlsx(rows: string[][]): Buffer {
  const strings = [...new Set(rows.flat())];
  const stringIndex = new Map(strings.map((value, index) => [value, index]));
  const sharedStrings = [
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">`,
    ...strings.map((value) => `<si><t>${escapeXml(value)}</t></si>`),
    "</sst>",
  ].join("");
  const sheetRows = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((value, columnIndex) => {
          const ref = `${xlsxColumnName(columnIndex)}${rowIndex + 1}`;
          return `<c r="${ref}" t="s"><v>${stringIndex.get(value) ?? 0}</v></c>`;
        })
        .join("");
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join("");

  return zipStore({
    "xl/workbook.xml":
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Schedule" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/sharedStrings.xml": sharedStrings,
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`,
  });
}

function zipStore(entries: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const [filename, text] of Object.entries(entries)) {
    const name = Buffer.from(filename, "utf8");
    const data = Buffer.from(text, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + data.length;
  }

  const centralOffset = offset;
  const centralDirectory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(centralOffset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralDirectory, end]);
}

function xlsxColumnName(index: number): string {
  let value = index + 1;
  let name = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
