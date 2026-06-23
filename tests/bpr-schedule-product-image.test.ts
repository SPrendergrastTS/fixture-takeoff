import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import { runFixtureDocumentIntake } from "@/lib/services/fixture-intake/intake-agent";
import {
  extractScheduleProductImageBuffersFromPdfBytes,
  isLikelyFixtureProductReferenceImage,
} from "@/lib/services/fixtureSchedulePdfImages.service";

const BPR_PDF = "./storage/fixture-intake/uploads/2f6b8e64-80ad-4923-84ce-93944d4ea315.pdf";
const bprIt = existsSync(BPR_PDF) ? it : it.skip;

describe("BPR schedule product images", () => {
  it("does not treat photometric charts as product reference images", async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const canvas = createCanvas(260, 220);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = "rgb(205, 205, 205)";
    ctx.lineWidth = 2;
    for (let radius = 28; radius <= 96; radius += 20) {
      ctx.beginPath();
      ctx.arc(130, 110, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(130, 110);
      ctx.lineTo(130 + Math.cos(angle) * 104, 110 + Math.sin(angle) * 104);
      ctx.stroke();
    }

    ctx.strokeStyle = "rgb(220, 30, 30)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(130, 34);
    ctx.lineTo(130, 186);
    ctx.stroke();

    ctx.strokeStyle = "rgb(45, 75, 220)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (let i = 0; i <= 48; i++) {
      const angle = Math.PI * 0.15 + (i / 48) * Math.PI * 0.7;
      const radius = 74 + Math.sin(i / 5) * 10;
      const x = 130 + Math.cos(angle) * radius;
      const y = 110 + Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    expect(await isLikelyFixtureProductReferenceImage(canvas.toBuffer("image/png"))).toBe(
      false
    );
  });

  it("does not treat schedule text/table crops as product reference images", async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const canvas = createCanvas(360, 180);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = "rgb(190, 190, 190)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= canvas.width; x += 72) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
      ctx.stroke();
    }
    for (let y = 0; y <= canvas.height; y += 30) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }

    ctx.fillStyle = "rgb(40, 40, 40)";
    ctx.font = "14px sans-serif";
    const rows = ["TYPE MANUFACTURER MODEL", "L1 ABC LIGHT TBC", "L2 ABC LIGHT XXX"];
    rows.forEach((row, index) => ctx.fillText(row, 12, 24 + index * 32));

    expect(await isLikelyFixtureProductReferenceImage(canvas.toBuffer("image/png"))).toBe(
      false
    );
  });

  bprIt("extracts embedded product photos for L1 from card layout schedule", async () => {
    const bytes = new Uint8Array(await readFile(BPR_PDF));

    const buffersByTag = await extractScheduleProductImageBuffersFromPdfBytes(
      bytes,
      [{ tag: "L1", sourcePageNumbers: [1] }],
      [1]
    );

    const l1Images = buffersByTag.get("L1");
    expect(l1Images?.length).toBeGreaterThan(0);
    expect(l1Images![0]!.length).toBeGreaterThan(500);
  });

  bprIt("attaches scheduleProductImagePng during full intake", async () => {
    const bytes = new Uint8Array(await readFile(BPR_PDF));
    const pkg = await runFixtureDocumentIntake({
      files: [
        {
          id: "bpr",
          filename: "bpr.pdf",
          mimeType: "application/pdf",
          uploadedAt: new Date().toISOString(),
          content: bytes,
        },
      ],
    });

    const l1 = pkg.fixtures.find((fixture) => fixture.tag === "L1");
    expect(l1?.scheduleProductImagePng?.length).toBeGreaterThan(500);

    const withImages = pkg.fixtures.filter((f) => f.scheduleProductImagePng?.length);
    expect(withImages.length).toBeGreaterThanOrEqual(3);
  });
});
