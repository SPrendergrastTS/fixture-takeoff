import { describe, expect, it } from "vitest";

import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";
import { validateFixtureCandidates } from "@/lib/services/fixture-intake/fixture-validator";
import { detectFixtureCandidatesFromExtractions } from "@/lib/services/fixture-intake/fixture-candidate-detector";
import { classifyDocumentFile } from "@/lib/services/fixture-intake/file-classifier";
import type { DocumentFileInput, PdfExtractionUnit } from "@/lib/services/fixture-intake/types";

const CLEAN_SCHEDULE_CSV = `TYPE,MANUFACTURER,MODEL #,DESCRIPTION,QTY,VOLTAGE,FINISH
L1,Lithonia,CPX 2X4 ALO8 SWW7,2x4 LED flat panel,42,MVOLT,white
L2,Lithonia,CPX 2X2 ALO8 SWW7,2x2 LED flat panel,18,MVOLT,white`;

const MESSY_SCHEDULE = `Ref. L3A L3B
TYPE\tMFR\tCAT. NO.\tDESC\tQTY
L3A\tGotham\tEVO 40/25 6AR LS MVOLT GZ1\t6" square downlight\t1\tMVOLT\t`;

const DUPLICATE_TAG_CSV = `TYPE,MANUFACTURER,MODEL #
L4,Peerless,OPM4 LLP 16FT
L4,Prudential,P43-PSTD`;

const SCHEDULE_PRIORITY_CSV = `TYPE,MANUFACTURER,Luminaire code,DESCRIPTION,Location,Power consumptions
L1,WE-EF,139-2512,FLC220 LED (GP),Colonnade pathway,42W`;

const CONTROL_SCHEDULE_CSV = `TYPE,DESCRIPTION,Location,WATTAGE,Emergency
L1,50,30.0,8,0`;

function csvFile(id: string, filename: string, content: string): DocumentFileInput {
  return {
    id,
    filename,
    mimeType: "text/csv",
    uploadedAt: new Date().toISOString(),
    content: Buffer.from(content, "utf8"),
  };
}

function textFile(id: string, filename: string, content: string): DocumentFileInput {
  return {
    id,
    filename,
    mimeType: "text/plain",
    uploadedAt: new Date().toISOString(),
    content: Buffer.from(content, "utf8"),
  };
}

describe("fixture document intake", () => {
  it("extracts a clean lighting schedule with evidence", async () => {
    const pkg = await runFixtureDocumentIntake({
      projectId: "test",
      files: [csvFile("f1", "lighting-schedule.csv", CLEAN_SCHEDULE_CSV)],
    });

    expect(pkg.fixtures.length).toBeGreaterThanOrEqual(2);
    const l1 = pkg.fixtures.find((f) => f.tag === "L1");
    expect(l1).toMatchObject({
      manufacturerRaw: "Lithonia",
      modelNumberRaw: "CPX 2X4 ALO8 SWW7",
      status: "ready_for_search",
    });
    expect(l1?.evidence.some((e) => e.field === "tag" && e.value === "L1")).toBe(true);
    expect(l1?.searchHints.some((h) => h.includes("Lithonia"))).toBe(true);
  });

  it("handles messy fixture schedule rows", async () => {
    const pkg = await runFixtureDocumentIntake({
      files: [csvFile("f2", "fixture-schedule.tsv", MESSY_SCHEDULE)],
    });
    const l3a = pkg.fixtures.find((f) => f.tag === "L3A");
    expect(l3a?.manufacturerRaw).toBe("Gotham");
    expect(l3a?.modelNumberRaw).toContain("EVO");
  });

  it("flags duplicate tag conflicts", () => {
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [csvFile("f3", "dup.csv", DUPLICATE_TAG_CSV)],
      pdfUnits: [],
      excelUnits: [
        {
          fileId: "f3",
          filename: "dup.csv",
          sheets: [],
          detectedTables: [
            {
              sourceFileId: "f3",
              sheetName: "dup",
              headerRowIndex: 0,
              headers: ["TYPE", "MANUFACTURER", "MODEL #"],
              rows: [
                ["L4", "Peerless", "OPM4 LLP 16FT"],
                ["L4", "Prudential", "P43-PSTD"],
              ],
            },
          ],
          contacts: [],
        },
      ],
    });

    const { fixtures } = validateFixtureCandidates(candidates);
    expect(fixtures.some((f) => f.status === "conflicting_data")).toBe(true);
  });

  it("keeps duplicate model/catalog columns from overwriting fixture identity", () => {
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [csvFile("f-cols", "duplicate-columns.csv", "")],
      pdfUnits: [],
      excelUnits: [
        {
          fileId: "f-cols",
          filename: "duplicate-columns.csv",
          sheets: [],
          detectedTables: [
            {
              sourceFileId: "f-cols",
              sheetName: "dup-cols",
              headerRowIndex: 0,
              headers: ["TYPE", "MANUFACTURER", "MODEL #", "CATALOG #"],
              rows: [["L10", "Lithonia", "CPANL-2X4", "ALT-200"]],
            },
          ],
          contacts: [],
        },
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.modelNumberRaw).toBe("CPANL-2X4");
    expect(candidates[0]?.evidence.filter((item) => item.field === "modelNumberRaw")).toHaveLength(2);
  });

  it("maps luminaire card labels into model and lumens instead of duplicate attributes", () => {
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [csvFile("f-luminaire", "luminaire-labels.csv", "")],
      pdfUnits: [],
      excelUnits: [
        {
          fileId: "f-luminaire",
          filename: "luminaire-labels.csv",
          sheets: [],
          detectedTables: [
            {
              sourceFileId: "f-luminaire",
              sheetName: "labels",
              headerRowIndex: 0,
              headers: [
                "TYPE",
                "MANUFACTURER",
                "Luminaire code",
                "Luminaire lumens output",
              ],
              rows: [["L20", "Zero Lighting", "12007306D30", "1900 lm"]],
            },
          ],
          contacts: [],
        },
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.modelNumberRaw).toBe("12007306D30");
    expect(candidates[0]?.technicalAttributes).toMatchObject({ lumens: "1900 lm" });
    expect(candidates[0]?.technicalAttributes).not.toHaveProperty(
      "Luminaire lumens output"
    );
  });

  it("lets the luminaire schedule win canonical fields over a control schedule", async () => {
    const pkg = await runFixtureDocumentIntake({
      files: [
        csvFile(
          "control",
          "BPR-BDP-ZZ-00-SC-YL-70-80-0002_Lighting Control Schedule.csv",
          CONTROL_SCHEDULE_CSV
        ),
        csvFile(
          "schedule",
          "BPR-BDP-ZZ-00-SC-YL-70-80-0001_Schedule of Luminaires.csv",
          SCHEDULE_PRIORITY_CSV
        ),
      ],
    });

    const l1 = pkg.fixtures.find((fixture) => fixture.tag === "L1");
    expect(l1?.manufacturerRaw).toBe("WE-EF");
    expect(l1?.modelNumberRaw).toBe("139-2512");
    expect(l1?.description).toBe("FLC220 LED (GP)");
    expect(l1?.technicalAttributes).toMatchObject({ wattage: "42W" });
    expect(l1?.technicalAttributes).not.toHaveProperty("emergency");
  });

  it("fills quantity from repeated fixture tags on drawing layouts", () => {
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [
        csvFile("schedule", "fixture-schedule.csv", ""),
        {
          id: "drawing",
          filename: "BPR-BDP-ZZ-00-DR-YL-70-80-0001.pdf",
          mimeType: "application/pdf",
          uploadedAt: new Date().toISOString(),
          content: Buffer.from(""),
        },
      ],
      pdfUnits: [
        {
          fileId: "drawing",
          filename: "BPR-BDP-ZZ-00-DR-YL-70-80-0001.pdf",
          pages: [
            {
              pageNumber: 1,
              text: "L1 L1 L1 L2",
              tableTsv: "",
            },
          ],
          detectedTables: [],
          imageCandidates: [],
          contacts: [],
          ocrPending: false,
        },
      ],
      excelUnits: [
        {
          fileId: "schedule",
          filename: "fixture-schedule.csv",
          sheets: [],
          detectedTables: [
            {
              sourceFileId: "schedule",
              sheetName: "schedule",
              headerRowIndex: 0,
              headers: ["TYPE", "MANUFACTURER", "MODEL #"],
              rows: [["L1", "WE-EF", "139-2512"]],
            },
          ],
          contacts: [],
        },
      ],
    });

    const l1 = candidates.find((fixture) => fixture.tag === "L1");
    expect(l1?.quantity).toBe(3);
    expect(l1?.evidence.some((item) => item.field === "quantity" && item.value === "3")).toBe(
      true
    );
  });

  it("keeps generic schedule physical and rating columns as technical attributes", () => {
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [csvFile("f-physical", "physical-columns.csv", "")],
      pdfUnits: [],
      excelUnits: [
        {
          fileId: "f-physical",
          filename: "physical-columns.csv",
          sheets: [],
          detectedTables: [
            {
              sourceFileId: "f-physical",
              sheetName: "physical",
              headerRowIndex: 0,
              headers: [
                "TYPE",
                "MANUFACTURER",
                "MODEL #",
                "Diameter",
                "Height",
                "Cut out required",
                "Recess depth",
                "Weight",
                "IP rating",
                "Beam angle",
                "Accessories",
              ],
              rows: [
                [
                  "L21",
                  "Light Graphix",
                  "LD56-C1-500",
                  "52mm",
                  "70mm",
                  "44mm",
                  "52mm",
                  "0.8kg",
                  "IP 66",
                  "25 deg",
                  "Spring clips",
                ],
              ],
            },
          ],
          contacts: [],
        },
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.technicalAttributes).toMatchObject({
      accessories: "Spring clips",
      beamAngle: "25 deg",
      cutOutRequired: "44mm",
      diameter: "52mm",
      environmentRating: "IP 66",
      height: "70mm",
      recessDepth: "52mm",
      weight: "0.8kg",
    });
    expect(candidates[0]?.evidence.map((item) => item.field)).toEqual(
      expect.arrayContaining([
        "accessories",
        "beamAngle",
        "cutOutRequired",
        "diameter",
        "environmentRating",
        "height",
        "recessDepth",
        "weight",
      ])
    );
  });

  it("rejects specification prose rows that only look like schedule columns", () => {
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [csvFile("f-spec", "specification.pdf", "")],
      pdfUnits: [
        {
          fileId: "f-spec",
          filename: "specification.pdf",
          pages: [],
          detectedTables: [
            {
              sourceFileId: "f-spec",
              pageNumber: 3,
              headerRowIndex: 0,
              headers: ["Type", "Manufacturer", "Model", "Qty"],
              rows: [
                ["SOLE", "PRODUCT OR MANUFACTURER", "SOURCE", "-"],
                ["SINGLE", "PRODUCT OR MANUFACTURER", "SOURCE IS NAMED", "-"],
                ["SUBJECT", "TO COMPLIANCE WITH REQUIREMENTS", "COMPARABLE", "-"],
              ],
            },
          ],
          imageCandidates: [],
          contacts: [],
          ocrPending: false,
        },
      ],
      excelUnits: [],
    });

    expect(candidates).toEqual([]);
  });

  it("flags missing manufacturer", async () => {
    const csv = `TYPE,MODEL #,QTY
L9,ABC-100,3`;
    const pkg = await runFixtureDocumentIntake({
      files: [csvFile("f4", "missing-mfr.csv", csv)],
    });
    expect(pkg.fixtures[0]?.status).toBe("needs_user_review");
    expect(pkg.fixtures[0]?.missingRequiredFields).toContain("manufacturer");
  });

  it("collects contact/domain hints", async () => {
    const csv = `TYPE,MANUFACTURER,MODEL #,NOTES
L1,Peerless,OPM4,Contact sales@peerlesslighting.com for submittal`;
    const pkg = await runFixtureDocumentIntake({
      files: [csvFile("f5", "contacts.csv", csv)],
    });
    expect(pkg.globalContacts.some((c) => c.email?.includes("@"))).toBe(true);
  });

  it("extracts commercial fields from bid rows", async () => {
    const csv = `TYPE,MANUFACTURER,MODEL #,QTY,UNIT PRICE,EXTENDED PRICE,LEAD TIME,ALTERNATE
L1,WE-EF,139-2512,2,$100.00,$200.00,6 weeks,Base bid`;
    const pkg = await runFixtureDocumentIntake({
      files: [csvFile("f-bid", "lighting-bid.csv", csv)],
    });

    const l1 = pkg.fixtures.find((fixture) => fixture.tag === "L1");
    expect(l1?.technicalAttributes).toMatchObject({
      bidUnitPrice: "$100.00",
      bidExtendedPrice: "$200.00",
      bidLeadTime: "6 weeks",
      bidAlternate: "Base bid",
    });
  });

  it("extracts commercial fields from common bidder header aliases", async () => {
    const csv = `TYPE,MFR,SKU,DESCRIPTION,QTY,UNIT RATE,LINE TOTAL,DELIVERY
L4,Selux,SX 963 99-9,Selux pendant,2,£10.50,£21.00,5 weeks`;
    const pkg = await runFixtureDocumentIntake({
      files: [csvFile("f-bid-aliases", "selux quote.csv", csv)],
    });

    const l4 = pkg.fixtures.find((fixture) => fixture.tag === "L4");
    expect(l4?.modelNumberRaw).toBe("SX 963 99-9");
    expect(l4?.technicalAttributes).toMatchObject({
      bidUnitPrice: "£10.50",
      bidExtendedPrice: "£21.00",
      bidLeadTime: "5 weeks",
    });
  });

  it("extracts bid rows from readable email body text", async () => {
    const text = `Subject: Lighting bid

TYPE,MANUFACTURER,MODEL #,QTY,UNIT PRICE,EXTENDED PRICE,LEAD TIME
L7,Zero Lighting,7829301HF-F,4,$2439.65,$9758.60,8 weeks`;
    const pkg = await runFixtureDocumentIntake({
      files: [textFile("f-email-body", "Vendor email/email-body.txt", text)],
    });

    const l7 = pkg.fixtures.find((fixture) => fixture.tag === "L7");
    expect(l7?.manufacturerRaw).toBe("Zero Lighting");
    expect(l7?.technicalAttributes).toMatchObject({
      bidUnitPrice: "$2439.65",
      bidExtendedPrice: "$9758.60",
      bidLeadTime: "8 weeks",
    });
  });

  it("extracts tagged pricing references from email body prose", () => {
    const bodyFile = textFile(
      "email-body",
      "Fwd_ Your project list/email-body.txt",
      "Ref L1 x BEGA 84969 = EUR 1142.30 each + Vat, Ref L4a/b x BEGA 85187 = EUR 206.50 each + Vat"
    );
    const projectList = pdfFile(
      "bega-project-list",
      "Fwd_ Your project list/attachments/123_151_Buckingham_Palace_Road.pdf"
    );
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [bodyFile, projectList],
      pdfUnits: [
        quotePdfUnit(
          projectList,
          `Project list "123-151 Buckingham Palace Road"
Parts list:
Gobo floodlight 84969K3
Go to product description
Unit price\ton request
Quantity\t1 Unit
Gross list price excluding VAT*\ton request
Garden floodlight 85187K3
Go to product description
Unit price\ton request
Quantity\t1 Unit`
        ),
      ],
      excelUnits: [
        {
          fileId: bodyFile.id,
          filename: bodyFile.filename,
          sheets: [
            {
              name: "email-body",
              rows: [["Subject: Project list"], [Buffer.from(bodyFile.content ?? []).toString("utf8")]],
            },
          ],
          detectedTables: [],
          contacts: [],
        },
      ],
    });

    expect(candidates.map((candidate) => candidate.tag)).toEqual(["L1", "L4A", "L4B"]);
    expect(candidates[0]).toMatchObject({
      tag: "L1",
      manufacturerRaw: "BEGA",
      modelNumberRaw: "84969",
      description: "Gobo floodlight 84969K3",
      quantity: 1,
      technicalAttributes: {
        bidUnitPrice: "EUR 1142.30",
      },
    });
    expect(candidates.find((candidate) => candidate.tag === "L4B")).toMatchObject({
      manufacturerRaw: "BEGA",
      modelNumberRaw: "85187",
      description: "Garden floodlight 85187K3",
      technicalAttributes: {
        bidUnitPrice: "EUR 206.50",
      },
    });
  });

  it("extracts OPP pricing engine PDF line items when Pos and Ref share a cell", () => {
    const file = pdfFile(
      "opp-pricing",
      "TX-1160 Buckingham Palace Road - London Q3 2026 - OPP Import - Pricing Engine v2705.pdf"
    );
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [file],
      pdfUnits: [
        quotePdfUnit(
          file,
          `BUDGET PRICING
CPR TX-1160V1
Quote By\tKonstantin Kulikov\tDate\t27/05/2026
Pos\tRef\tIC Code\tDescription\tQty\tLine Item\tTotal
1 L8\tDL24102095655\tRIBBON GO 5 FL DC 4W 827 140 5M IP66\t4\t54.78\t219.12
2 L8\tDA24102107355\tPOWER SUPPLY 5 150W 24V DALI INDOOR\t4\t124.74\t498.96`,
          [
            {
              company: "Traxon e:cue",
              domain: "traxon-ecue.com",
              roleGuess: "manufacturer",
              confidence: 0.78,
              evidence: [
                {
                  field: "contact.domain",
                  value: "traxon-ecue.com",
                  sourceFileId: file.id,
                  sourceFileName: file.filename,
                  pageNumber: 1,
                  evidenceText: "PDF link: https://eu.traxon-ecue.com/terms-and-conditions/",
                  confidence: 0.82,
                },
              ],
            },
          ]
        ),
      ],
      excelUnits: [],
    });

    expect(candidates).toHaveLength(2);
    expect(validateFixtureCandidates(candidates).fixtures.every((fixture) => fixture.status !== "conflicting_data")).toBe(
      true
    );
    expect(candidates[0]).toMatchObject({
      tag: "L8",
      manufacturerRaw: "Traxon e:cue",
      modelNumberRaw: "DL24102095655",
      description: "RIBBON GO 5 FL DC 4W 827 140 5M IP66",
      quantity: 4,
      technicalAttributes: {
        bidExtendedPrice: "219.12",
        bidUnitPrice: "54.78",
        environmentRating: "IP66",
        wattage: "4W",
      },
    });
    expect(candidates[0]?.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: "bidderName",
          value: "Traxon e:cue",
          evidenceText: "Bidder: Traxon e:cue",
        }),
        expect.objectContaining({
          field: "manufacturerRaw",
          value: "Traxon e:cue",
          evidenceText: "PDF link domain: traxon-ecue.com",
        }),
      ])
    );
    expect(candidates[1]).toMatchObject({
      modelNumberRaw: "DA24102107355",
      technicalAttributes: {
        bidUnitPrice: "124.74",
        control: "DALI",
        wattage: "150W",
      },
    });
  });

  it("extracts priced quote rows that carry the fixture tag in a REF section header", () => {
    const file = pdfFile("quote-l17", "Quotation - L17 - LUMASCAPE.pdf");
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [file],
      pdfUnits: [
        quotePdfUnit(file, `Architainment Lighting Ltd
TISHMAN SPEYER\tQuotation # SO14764
DESCRIPTION\tQUANTITY\tPRICE\tTAX\tAMOUNT
REF: L17
[LS9122-33D-827-84-NR-01-DL-SL-006] Lumascape Quadralux Q2 Foundation 30w 2700K Dali\t9.0 Unit(s)\t557.26\t20%\t£ 5,015.34
[LS6201-SL] Lumascape Accessory Holder\t9.0 Unit(s)\t34.18\t20%\t£ 307.62
Subtotal\t£ 6,245.64`),
      ],
      excelUnits: [],
    });

    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({
      tag: "L17",
      manufacturerRaw: "Lumascape",
      modelNumberRaw: "LS9122-33D-827-84-NR-01-DL-SL-006",
      quantity: 9,
      technicalAttributes: {
        bidUnitPrice: "557.26",
        bidExtendedPrice: "£ 5,015.34",
      },
    });
    expect(candidates[1]?.modelNumberRaw).toBe("LS6201-SL");
  });

  it("extracts priced quote rows with bidder table header aliases", () => {
    const file = pdfFile("quote-l3", "Selux quotation L3.pdf");
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [file],
      pdfUnits: [
        quotePdfUnit(file, `Selux quote
REF: L3
ITEM DESCRIPTION\tQTY\tUNIT RATE\tLINE TOTAL
[SX 963 99-9] Selux pendant\t2\t£10.50\t£21.00`),
      ],
      excelUnits: [],
    });

    expect(candidates[0]).toMatchObject({
      tag: "L3",
      manufacturerRaw: "Selux",
      modelNumberRaw: "SX 963 99-9",
      quantity: 2,
      technicalAttributes: {
        bidUnitPrice: "£10.50",
        bidExtendedPrice: "£21.00",
      },
    });
  });

  it("extracts loose sales quote table blocks without quote wording in the filename", () => {
    const file = pdfFile(
      "quote-orlight",
      "Orlight/SQ064386 - 123 Buckingham Palace Road - External.pdf"
    );
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [file],
      pdfUnits: [
        quotePdfUnit(file, `Sales Quote SQ064386
2 June 2026\tProject: 123 Buckingham Palace Road - External
No.\tLine Ref\tImage\tDescription\tWattage\tLumens\tControl\tEM Option\tIP Rating\tQuantity\tUOM\tLine Discount %
Temp\t(mm)\tExcl.\tExcl. VAT
14820\tL15
ORLLEDBAR-3000K-1000mm
20W\t1457LM\t3000K\tDALI\tIP65\t1000MM\t25\tEach\t85.00\t0\t2,125.00
DC24V 20W IP65 CRI90`),
      ],
      excelUnits: [],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      tag: "L15",
      manufacturerRaw: "Orlight",
      modelNumberRaw: "ORLLEDBAR-3000K-1000mm",
      quantity: 25,
      technicalAttributes: {
        bidUnitPrice: "85.00",
        bidExtendedPrice: "2,125.00",
        colorTemp: "3000K",
        environmentRating: "IP65",
        lumens: "1457LM",
        wattage: "20W",
      },
    });
  });

  it("extracts XAL quotation rows with split headers and Pcs units", () => {
    const file = pdfFile("xal-quote", "XLUKSQT000037181.pdf");
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [file],
      pdfUnits: [
        quotePdfUnit(file, `XAL LTD
Quotation
office.uk@xal.com
www.xal.com
Catalog item no.\tItem name
Item no.\tDescription\tAmount
No.\tExternal item no.\tColor\tTariff no.\tQuantity\tPrice\tRunning totals
L3
10\tW744120Q0-02\tTUBE CARRE OUTDOOR WALL SURF\t9405 42 39\t1 Pcs\t95.20\t95.20
000550504\t1.0 PAR16 Q
W744120Q0-02\tmax. 5W GU10 100-240VAC
L4a
20\tW737368Q5-01\tSTIPO OUTDOOR FLOOR PROJ 3.0 LED\t9405 42 39\t1 Pcs\t137.20\t137.20
000468107\t3000K Q
W737368Q5-01\t7W 220-240VAC DIM CRI90
30\tW910064Q0-01\tSTIPO POLE 400 Q\t9405 99 00\t1 Pcs\t26.60\t26.60
000475593\tincl. base
W910064Q0-01`),
      ],
      excelUnits: [],
    });

    expect(candidates).toHaveLength(3);
    expect(candidates[0]).toMatchObject({
      tag: "L3",
      manufacturerRaw: "XAL",
      modelNumberRaw: "W744120Q0-02",
      description: "TUBE CARRE OUTDOOR WALL SURF 1.0 PAR16 Q max. 5W GU10 100-240VAC",
      quantity: 1,
      technicalAttributes: {
        bidExtendedPrice: "95.20",
        bidUnitPrice: "95.20",
        wattage: "5W",
      },
    });
    expect(candidates.filter((candidate) => candidate.tag === "L4A")).toHaveLength(2);
    expect(candidates[1]).toMatchObject({
      manufacturerRaw: "XAL",
      modelNumberRaw: "W737368Q5-01",
      technicalAttributes: {
        bidExtendedPrice: "137.20",
        bidUnitPrice: "137.20",
        colorTemp: "3000K",
        wattage: "7W",
      },
    });
    expect(candidates[2]).toMatchObject({
      tag: "L4A",
      modelNumberRaw: "W910064Q0-01",
      description: "STIPO POLE 400 Q incl. base",
      technicalAttributes: {
        bidExtendedPrice: "26.60",
        bidUnitPrice: "26.60",
      },
    });
  });

  it("extracts fixture rows from procurement count PDFs with F-type tags", () => {
    const file = pdfFile(
      "procurement-credit",
      "001 - Prime Contract OCO #001 - Light Fixture and Controls Procurement Credit.pdf"
    );
    const candidates = detectFixtureCandidatesFromExtractions({
      files: [file],
      pdfUnits: [
        procurementCountPdfUnit(file, [
          `QUANTITY\tTYPE\tPART NUMBER / DESCRIPTION / COMMENTS\tCOMMENTS TOTAL
LIGHTING - CONSESUS COUNTS
AS SPECIFIED
5\tF1A\tSOL-RD-NC.T.17.120/277.WF.309.0-10V
5\tF1A\tSOL-RD.T.MWW
4\tF1C\tFIN-RD-NC-TL
F1C\tCONFIRM TYPE`,
          `QUANTITY\tTYPE\tPART NUMBER / DESCRIPTION / COMMENTS
67\tF10B\tNLCP4.530E
4\tF10B\tZ-CUSTCRB
3\tF15E\tLRS4-3000L-30K-DIM-C5
1\tF16A\tSTRAND ONION PENDANT 31.5" (SPEC #: MUU888861 | ID: MSTRPDLPC31)
19\tX1\tELT2-EM-G-2M-FT-BA-MRC-AU-SD`,
        ]),
      ],
      excelUnits: [],
    });

    expect(candidates.map((candidate) => candidate.tag)).toContain("F1A");
    expect(candidates.map((candidate) => candidate.tag)).toContain("F10B");
    expect(candidates.map((candidate) => candidate.tag)).toContain("X1");
    expect(candidates.some((candidate) => candidate.tag === "L30K")).toBe(false);
    const sol = candidates.find(
      (candidate) => candidate.modelNumberRaw === "SOL-RD-NC.T.17.120/277.WF.309.0-10V"
    );
    expect(sol?.manufacturerRaw).toBe("Amerlux");
    expect(sol?.description).toBeUndefined();
    expect(sol?.evidence).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: "productName",
          value: 'Solace 3" Shallow Round Downlight',
        }),
      ])
    );
    expect(candidates.find((candidate) => candidate.tag === "F16A")?.modelNumberRaw).toBe(
      "MSTRPDLPC31"
    );
    expect(candidates.find((candidate) => candidate.tag === "F16A")).toMatchObject({
      manufacturerRaw: "Muuto",
      description: expect.stringContaining("STRAND ONION PENDANT"),
    });
    expect(candidates.find((candidate) => candidate.modelNumberRaw === "FIN-RD-NC-TL")?.technicalAttributes.bidNotes).toBe(
      "CONFIRM TYPE"
    );
  });

  it("does not classify product spec sheets as fixture schedules only because they have ordering headers", () => {
    const file = pdfFile("spec", "L15 TROV_L60_RGBW_SpecSheet.pdf");
    const classification = classifyDocumentFile(file, {
      fileId: file.id,
      filename: file.filename,
      pages: [
        {
          pageNumber: 1,
          text: "TROV SPECIFICATIONS ORDERING MODEL LENGTH POWER CCT CRI OPTICS FINISH",
          tableTsv: "MODEL\tLENGTH\tPOWER\tCCT\tCRI\tOPTICS\tFINISH\nL60\t48\t18\t27\t90\t10x65\tK",
        },
      ],
      detectedTables: [],
      imageCandidates: [],
      contacts: [],
      ocrPending: false,
    });

    expect(classification.classification).not.toBe("fixture_schedule");
  });
});

function pdfFile(id: string, filename: string): DocumentFileInput {
  return {
    id,
    filename,
    mimeType: "application/pdf",
    uploadedAt: new Date().toISOString(),
    content: Buffer.from("%PDF", "utf8"),
  };
}

function quotePdfUnit(
  file: DocumentFileInput,
  tableTsv: string,
  contacts: PdfExtractionUnit["contacts"] = []
): PdfExtractionUnit {
  return {
    fileId: file.id,
    filename: file.filename,
    pages: [
      {
        pageNumber: 1,
        text: tableTsv.replace(/\t/g, " "),
        tableTsv,
      },
    ],
    detectedTables: [],
    imageCandidates: [],
    contacts,
    ocrPending: false,
  };
}

function procurementCountPdfUnit(
  file: DocumentFileInput,
  pageTableTsvs: string[]
): PdfExtractionUnit {
  return {
    fileId: file.id,
    filename: file.filename,
    pages: pageTableTsvs.map((tableTsv, index) => ({
      pageNumber: index + 1,
      text: tableTsv.replace(/\t/g, " "),
      tableTsv,
    })),
    detectedTables: [],
    imageCandidates: [],
    contacts: [],
    ocrPending: false,
  };
}
