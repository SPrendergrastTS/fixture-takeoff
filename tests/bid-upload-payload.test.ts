import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";

import {
  isSupportedBidUploadFile,
  isEmailBidUploadFile,
  shouldResolveBidOem,
  summarizeBidUploadBatchFailures,
  unsupportedBidUploadMessage,
} from "@/lib/fixture-intake/bid-upload";
import { extractBidEmailPackageFiles } from "@/lib/fixture-intake/bid-email-server";
import { bidUploadFilesFromFormData } from "@/lib/fixture-intake/bid-upload-server";
import { extractOutlookMsg } from "@/lib/fixture-intake/outlook-msg-server";

const OUTLOOK_MSG_SAMPLE = "C:/Users/SPrender/OneDrive - Tishman Speyer/Desktop/Fw_ Buckingham Palace road.msg";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("bid upload payload", () => {
  it("accepts plural bid files from a form payload", async () => {
    const formData = new FormData();
    formData.append("files", bidFile("base-bid.csv", "L1,WE-EF,139-2512"));
    formData.append("files", bidFile("alternate-bid.csv", "L2,WE-EF,139-2391"));

    expect((await bidUploadFilesFromFormData(formData)).map((file) => file.name)).toEqual([
      "base-bid.csv",
      "alternate-bid.csv",
    ]);
  });

  it("keeps the legacy single file field for compatibility", async () => {
    const formData = new FormData();
    formData.append("file", bidFile("legacy-bid.csv", "L1,WE-EF,139-2512"));

    expect((await bidUploadFilesFromFormData(formData)).map((file) => file.name)).toEqual([
      "legacy-bid.csv",
    ]);
  });

  it("dedupes repeated file references across legacy and plural fields", async () => {
    const formData = new FormData();
    const file = bidFile("same-bid.csv", "L1,WE-EF,139-2512");
    formData.append("file", file);
    formData.append("files", file);

    expect(await bidUploadFilesFromFormData(formData)).toHaveLength(1);
  });

  it("preserves folder context supplied beside the file payload", async () => {
    const formData = new FormData();
    formData.append("files", bidFile("alternate.csv", "L2,WE-EF,139-2391"));
    formData.append("paths", "Bids/Alternates/alternate.csv");

    expect((await bidUploadFilesFromFormData(formData)).map((file) => file.name)).toEqual([
      "Bids/Alternates/alternate.csv",
    ]);
  });

  it("expands supported bid documents from zip packages", async () => {
    const formData = new FormData();
    formData.append(
      "files",
      new File([zipFileBytes([{ name: "Vendor A/base-bid.csv", body: "L1,WE-EF,139-2512" }])], "Vendor A.zip", {
        type: "application/zip",
        lastModified: 1,
      })
    );

    const files = await bidUploadFilesFromFormData(formData);

    expect(files.map((file) => file.name)).toEqual(["Vendor A/base-bid.csv"]);
    await expect(files[0]!.text()).resolves.toBe("L1,WE-EF,139-2512");
  });

  it("keeps readable spreadsheet and text bid files from zip packages", async () => {
    const formData = new FormData();
    formData.append(
      "files",
      new File(
        [
          zipFileBytes([
            { name: "Vendor A/base-bid.xlsx", body: "xlsx-bytes" },
            { name: "Vendor A/spec-notes.docx", body: "docx-bytes" },
            { name: "Vendor A/data.json", body: "{\"tag\":\"L1\"}" },
            { name: "Vendor A/notes.txt", body: "Quoted by Vendor A" },
            { name: "Vendor A/logo.png", body: "not a bid document" },
          ]),
        ],
        "Vendor A.zip",
        {
          type: "application/zip",
          lastModified: 1,
        }
      )
    );

    const files = await bidUploadFilesFromFormData(formData);

    expect(files.map((file) => ({ name: file.name, type: file.type }))).toEqual([
      {
        name: "Vendor A/base-bid.xlsx",
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
      {
        name: "Vendor A/spec-notes.docx",
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      },
      { name: "Vendor A/data.json", type: "application/json" },
      { name: "Vendor A/notes.txt", type: "text/plain" },
    ]);
  });

  it("recursively expands nested zip packages", async () => {
    const formData = new FormData();
    formData.append(
      "files",
      new File(
        [
          zipFileBytes([
            {
              name: "Vendor A/nested.zip",
              body: zipFileBytes([
                { name: "nested/base-bid.csv", body: "L1,WE-EF,139-2512" },
              ]),
            },
          ]),
        ],
        "Vendor A.zip",
        {
          type: "application/zip",
          lastModified: 1,
        }
      )
    );

    const files = await bidUploadFilesFromFormData(formData);

    expect(files.map((file) => file.name)).toEqual(["Vendor A/nested/base-bid.csv"]);
  });

  it("defaults OEM resolution on unless explicitly disabled", () => {
    const defaultPayload = new FormData();
    const disabledPayload = new FormData();
    disabledPayload.append("resolveOem", "false");

    expect(shouldResolveBidOem(defaultPayload)).toBe(true);
    expect(shouldResolveBidOem(disabledPayload)).toBe(false);
  });

  it("accepts only bid formats with extractor support", () => {
    expect(isSupportedBidUploadFile(bidFile("base-bid.pdf", "pdf"))).toBe(true);
    expect(isSupportedBidUploadFile(bidFile("base-bid.csv", "csv"))).toBe(true);
    expect(isSupportedBidUploadFile(bidFile("base-bid.tsv", "tsv"))).toBe(true);
    expect(isSupportedBidUploadFile(new File(["eml"], "base-bid.eml", { type: "message/rfc822" }))).toBe(true);
    expect(isSupportedBidUploadFile(new File(["msg"], "base-bid.msg", { type: "application/vnd.ms-outlook" }))).toBe(
      true
    );
    expect(
      isSupportedBidUploadFile(
        new File(["docx"], "base-bid.docx", {
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        })
      )
    ).toBe(true);
    expect(isSupportedBidUploadFile(new File(["json"], "base-bid.json", { type: "application/json" }))).toBe(true);
    const xlsx = new File(["xlsx"], "base-bid.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      lastModified: 1,
    });
    expect(isSupportedBidUploadFile(xlsx)).toBe(true);
    expect(
      isSupportedBidUploadFile(
        new File(["xlsm"], "base-bid.xlsm", {
          type: "application/vnd.ms-excel.sheet.macroEnabled.12",
        })
      )
    ).toBe(true);
    expect(isSupportedBidUploadFile(new File(["txt"], "base-bid.txt", { type: "text/plain" }))).toBe(true);
    expect(isSupportedBidUploadFile(new File(["xls"], "legacy-bid.xls", { type: "application/vnd.ms-excel" }))).toBe(false);
    expect(isSupportedBidUploadFile(new File(["zip"], "bids.zip", { type: "application/zip" }))).toBe(true);
    expect(unsupportedBidUploadMessage(new File(["png"], "logo.png", { type: "image/png" }))).toBe(
      "logo.png is not a supported bid upload. Use PDF, DOCX, XLSX/XLSM, CSV, TSV, JSON, text, EML, MSG, or ZIP."
    );
  });

  it("detects email bid uploads", () => {
    expect(isEmailBidUploadFile(new File(["eml"], "bid.eml", { type: "" }))).toBe(true);
    expect(isEmailBidUploadFile(new File(["eml"], "bid.txt", { type: "message/rfc822" }))).toBe(true);
    expect(isEmailBidUploadFile(new File(["msg"], "bid.msg", { type: "" }))).toBe(true);
    expect(isEmailBidUploadFile(new File(["msg"], "bid.txt", { type: "application/vnd.ms-outlook" }))).toBe(true);
    expect(isEmailBidUploadFile(bidFile("bid.csv", "csv"))).toBe(false);
  });

  it("unpacks an email bid into body text and supported attachments", async () => {
    const attachment = Buffer.from(
      "TYPE,MANUFACTURER,MODEL #,QTY,UNIT PRICE\nL1,WE-EF,139-2512,2,$100.00",
      "utf8"
    ).toString("base64");
    const eml = [
      "From: sales@example.com",
      "To: estimator@example.com",
      "Subject: Updated lighting bid",
      "Content-Type: multipart/mixed; boundary=\"bid-boundary\"",
      "",
      "--bid-boundary",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Please see the attached updated bid.",
      "--bid-boundary",
      "Content-Type: text/csv; name=\"updated-bid.csv\"",
      "Content-Disposition: attachment; filename=\"updated-bid.csv\"",
      "Content-Transfer-Encoding: base64",
      "",
      attachment,
      "--bid-boundary--",
      "",
    ].join("\r\n");

    const files = await extractBidEmailPackageFiles(
      new File([eml], "Vendor A.eml", { type: "message/rfc822", lastModified: 1 })
    );

    expect(files.map((file) => file.name)).toEqual([
      "Vendor A/email-body.txt",
      "Vendor A/attachments/updated-bid.csv",
    ]);
    await expect(files[0]!.text()).resolves.toContain("Subject: Updated lighting bid");
    await expect(files[1]!.text()).resolves.toContain("L1,WE-EF,139-2512");
  });

  it("recursively unpacks email attachments inside email bids", async () => {
    const csv = Buffer.from(
      "TYPE,MANUFACTURER,MODEL #,QTY,UNIT PRICE\nL2,Gotham,EVO,1,$250.00",
      "utf8"
    ).toString("base64");
    const childEmail = [
      "From: sales@example.com",
      "To: estimator@example.com",
      "Subject: Nested quote",
      "Content-Type: multipart/mixed; boundary=\"child-boundary\"",
      "",
      "--child-boundary",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Nested bid body.",
      "--child-boundary",
      "Content-Type: text/csv; name=\"nested-bid.csv\"",
      "Content-Disposition: attachment; filename=\"nested-bid.csv\"",
      "Content-Transfer-Encoding: base64",
      "",
      csv,
      "--child-boundary--",
      "",
    ].join("\r\n");
    const parentEmail = [
      "From: sales@example.com",
      "To: estimator@example.com",
      "Subject: Parent quote",
      "Content-Type: multipart/mixed; boundary=\"parent-boundary\"",
      "",
      "--parent-boundary",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Please see attached email.",
      "--parent-boundary",
      "Content-Type: message/rfc822; name=\"nested.eml\"",
      "Content-Disposition: attachment; filename=\"nested.eml\"",
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(childEmail, "utf8").toString("base64"),
      "--parent-boundary--",
      "",
    ].join("\r\n");

    const files = await extractBidEmailPackageFiles(
      new File([parentEmail], "Parent.eml", { type: "message/rfc822", lastModified: 1 })
    );

    expect(files.map((file) => file.name)).toEqual([
      "Parent/email-body.txt",
      "Parent/attachments/nested/email-body.txt",
      "Parent/attachments/nested/attachments/nested-bid.csv",
    ]);
    await expect(files[2]!.text()).resolves.toContain("L2,Gotham,EVO");
  });

  it("downloads bid documents linked from email HTML", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(Buffer.from("%PDF-1.7\nquote"), {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-disposition": 'attachment; filename="linked-quote.pdf"',
          },
        })
      )
    );
    const eml = [
      "From: sales@example.com",
      "To: estimator@example.com",
      "Subject: Linked quote",
      "Content-Type: text/html; charset=utf-8",
      "",
      '<p>Download quote <a href="https://example.com/download-token">here</a>.</p>',
    ].join("\r\n");

    const files = await extractBidEmailPackageFiles(
      new File([eml], "Linked.eml", { type: "message/rfc822", lastModified: 1 })
    );

    expect(files.map((file) => ({ name: file.name, type: file.type }))).toEqual([
      { name: "Linked/email-body.txt", type: "text/plain" },
      { name: "Linked/downloads/linked-quote.pdf", type: "application/pdf" },
    ]);
    await expect(files[0]!.text()).resolves.toContain(
      "Download quote here https://example.com/download-token"
    );
  });

  it("unpacks an Outlook MSG bid into body text and supported attachments when a sample is available", async () => {
    if (!existsSync(OUTLOOK_MSG_SAMPLE)) return;

    const bytes = readFileSync(OUTLOOK_MSG_SAMPLE);
    const message = extractOutlookMsg(bytes);

    expect(message.subject).toBe("Fw: Buckingham Palace road");
    expect(message.bodyText).toContain("Buckingham Palace road");
    expect(message.attachments.some((attachment) => attachment.filename.endsWith(".pdf"))).toBe(true);

    const files = await extractBidEmailPackageFiles(
      new File([bytes], "Buckingham Palace road.msg", {
        type: "application/vnd.ms-outlook",
        lastModified: 1,
      })
    );

    expect(files.map((file) => file.name)).toContain("Buckingham Palace road/email-body.txt");
    expect(files.some((file) => file.name.includes("/attachments/Quotation - L17 - LUMASCAPE.pdf"))).toBe(true);
    expect(files.every((file) => !file.name.toLowerCase().endsWith(".png"))).toBe(true);
  });

  it("summarizes partial bid upload failures without hiding successful files", () => {
    expect(
      summarizeBidUploadBatchFailures([
        { filename: "base-bid.csv", status: "uploaded" },
        {
          filename: "alternate-bid.csv",
          status: "failed",
          error: "Could not extract fixture rows.",
        },
      ])
    ).toBe("1 bid uploaded. 1 bid upload failed: alternate-bid.csv: Could not extract fixture rows.");
  });

  it("omits a batch upload message when every file succeeded", () => {
    expect(
      summarizeBidUploadBatchFailures([
        { filename: "base-bid.csv", status: "uploaded" },
        { filename: "alternate-bid.csv", status: "uploaded" },
      ])
    ).toBeNull();
  });
});

function bidFile(name: string, content: string): File {
  return new File([content], name, { type: "text/csv", lastModified: 1 });
}

function zipFileBytes(entries: { name: string; body: string | Uint8Array }[]): Uint8Array {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const body =
      typeof entry.body === "string" ? Buffer.from(entry.body, "utf8") : Buffer.from(entry.body);
    const compressed = deflateRawSync(body);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt32LE(0, 10);
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(compressed.byteLength, 18);
    localHeader.writeUInt32LE(body.byteLength, 22);
    localHeader.writeUInt16LE(name.byteLength, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, name, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt32LE(0, 12);
    centralHeader.writeUInt32LE(0, 16);
    centralHeader.writeUInt32LE(compressed.byteLength, 20);
    centralHeader.writeUInt32LE(body.byteLength, 24);
    centralHeader.writeUInt16LE(name.byteLength, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, name);

    offset += localHeader.byteLength + name.byteLength + compressed.byteLength;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const localFiles = Buffer.concat(localParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.byteLength, 12);
  eocd.writeUInt32LE(localFiles.byteLength, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([localFiles, centralDirectory, eocd]);
}
