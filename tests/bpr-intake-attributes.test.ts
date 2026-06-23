import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";
import { extractPdfDocument } from "@/lib/services/fixture-intake/pdf-extractor";
import { parseScheduleRowsFromTableTsv } from "@/lib/services/fixtureScheduleTableParse.service";

const BPR_PDF = "./storage/fixture-intake/uploads/2f6b8e64-80ad-4923-84ce-93944d4ea315.pdf";
const bprIt = existsSync(BPR_PDF) ? it : it.skip;

describe("BPR intake attributes", () => {
  it("parses a single-card final BPR page instead of leaving the last fixture blank", () => {
    const page6Tsv = [
      "123-151 Buckingham Palace Road\tSchedule of Luminaires",
      "P3005079",
      "Product",
      "General",
      "Ref.\tLuminaire Image\tLuminaire diagram\tPhotometric distribution\tDimensions\tDescription\tManufacturer\trange &\tLamp(s)",
      "Information",
      "Code No.",
      "Diameter:\t89 mm\tWall and ceiling-mounted luminaire,\tFinish:\tRust\tCompany:\tIGuzzini\tRange:\tLamt type:\tLED",
      "designed for use with LED lamps and a\tBrown Powder\tTrick",
      "Height:\t57mm\tpatented, 180 degree blade effect optic. The\tCoating\tContact:\tJoe Fysh\tLuminaire lumens output:\t150",
      "Luminaire code:",
      "product consists of a support base and\tlm",
      "BU25.F5",
      "screen. The base is made of\tTel:\t07386 667438",
      "phosphocromatization treated, die-cast\tIP rating:\t66\tPower consumption:\t4.5W",
      "aluminium, with a double base coat and\temail:\tColour",
      "passivation at 120C.\tWeight:\t0.24 kg\tjoe.fysh@iguzzini.com\ttemperature:\t3000K",
      "L20",
      "Remote driver required. The contractor",
      "shall consult the product supplier to",
      "Colour rendering (CRI):\t80+",
      "determine the optimal quantity of",
      "luminaires per driver, distance between",
      "Efficacy:\t33lm/W",
      "luminaire and driver, and driver",
      "installation conditions.",
      "IMPORTANT NOTES",
    ].join("\n");

    const rows = parseScheduleRowsFromTableTsv(page6Tsv);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tag).toBe("L20");
    expect(rows[0]?.fields).toMatchObject({
      manufacturer: "IGuzzini",
      productName: "Trick",
      model: "BU25.F5",
      lampType: "LED",
      lumens: "150lm",
      wattage: "4.5W",
      colorTemp: "3000K",
      remarks: "80+",
      Diameter: "89 mm",
      Height: "57mm",
      Finish: "Rust Brown Powder Coating",
      "IP rating": "66",
      Weight: "0.24 kg",
      Efficacy: "33lm/W",
    });
    expect(rows[0]?.fields?.scheduleDescription).toContain("Remote driver required");
    expect(rows[0]?.fields?.scheduleDescription).not.toContain("joe.fysh");
  });

  bprIt("parses lamp column fields for L1 from card schedule TSV", async () => {
    const bytes = await readFile(BPR_PDF);
    const unit = await extractPdfDocument({
      id: "bpr",
      filename: "bpr.pdf",
      mimeType: "application/pdf",
      uploadedAt: new Date().toISOString(),
      content: Uint8Array.from(bytes),
    });

    const page1 = unit.pages.find((page) => page.pageNumber === 1);
    expect(page1?.tableTsv).toBeTruthy();

    const rows = parseScheduleRowsFromTableTsv(page1!.tableTsv);
    const l1Row = rows.find((row) => row.tag === "L1");
    expect(l1Row?.fields).toMatchObject({
      remarks: "80",
      lumens: "1343lm",
      colorTemp: "2700K",
      lampType: "LED",
      wattage: "42W",
    });
  });

  bprIt("extracts CRI and lumens into technicalAttributes for L1", async () => {
    const bytes = await readFile(BPR_PDF);
    const pkg = await runFixtureDocumentIntake({
      files: [
        {
          id: "bpr",
          filename: "bpr.pdf",
          mimeType: "application/pdf",
          uploadedAt: new Date().toISOString(),
          content: Uint8Array.from(bytes),
        },
      ],
    });

    const l1 = pkg.fixtures.find((fixture) => fixture.tag === "L1");
    expect(l1?.technicalAttributes).toMatchObject({
      cri: "80",
      colorTemp: "2700K",
      finish: "Black",
      lumens: "1343lm",
      type: "LED",
      wattage: "42W",
    });
  });
});
