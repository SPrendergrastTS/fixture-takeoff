import { describe, expect, it } from "vitest";

import { guessProductPageUrls, collectPriorityDirectSpecUrls } from "@/lib/services/spec-searcher/evidence-drilldown";
import {
  lineaLightDirectSpecUrlGuesses,
  lineaLightProductPageUrlGuesses,
  zeroLightingDirectSpecUrlGuesses,
  zeroLightingProductPageUrlGuesses,
} from "@/lib/services/spec-searcher/fixture-intake-context";

describe("Zero Lighting product URLs", () => {
  it("guesses flat outdoor/indoor paths from product name", () => {
    expect(zeroLightingProductPageUrlGuesses("Camouflage")[0]).toBe(
      "https://www.zerolighting.com/camouflage-utompe"
    );
    expect(zeroLightingProductPageUrlGuesses("Camouflage")).toContain(
      "https://www.zerolighting.com/camouflage-inompe"
    );
  });

  it("guesses /s/ PDF paths for pendant families", () => {
    expect(zeroLightingDirectSpecUrlGuesses("Camouflage")).toContain(
      "https://www.zerolighting.com/s/Camouflage-pendel.pdf"
    );
  });

  it("includes Zero guesses in priority direct resolver", () => {
    const urls = collectPriorityDirectSpecUrls(
      {
        fixtureId: "l6",
        modelNumberRaw: "3329-3-85",
        description: "Camouflage",
        intakeEvidence: [
          {
            field: "productName",
            value: "Camouflage",
            sourceFileId: "d",
            sourceFileName: "s.pdf",
            evidenceText: "Camouflage",
            confidence: 0.9,
          },
        ],
      },
      "zerolighting.com"
    );
    expect(urls.some((url) => url.includes("camouflage-utompe"))).toBe(true);
    expect(urls.some((url) => url.includes("Camouflage-pendel.pdf"))).toBe(true);
  });

  it("includes Zero product pages in guess resolver", () => {
    const urls = guessProductPageUrls(
      {
        fixtureId: "l6",
        modelNumberRaw: "3329-3-85",
        description: "Camouflage",
        intakeEvidence: [
          {
            field: "productName",
            value: "Camouflage",
            sourceFileId: "d",
            sourceFileName: "s.pdf",
            evidenceText: "Camouflage",
            confidence: 0.9,
          },
        ],
      },
      "zerolighting.com"
    );
    expect(urls[0]).toBe("https://www.zerolighting.com/camouflage-utompe");
  });
});

describe("Linea Light direct spec URLs", () => {
  it("guesses static.linealight.com datasheet paths from model", () => {
    expect(lineaLightDirectSpecUrlGuesses("80753M15")[0]).toBe(
      "https://static.linealight.com/attachment/datasheet/en-GB/80753M15"
    );
  });

  it("guesses group_cubit/cubit-pro path for Cubit Pro", () => {
    expect(lineaLightProductPageUrlGuesses("Cubit Pro", "77416M12")[0]).toBe(
      "https://www.linealight.com/en/group_cubit/cubit-pro/77416M12"
    );
  });

  it("guesses group_tu-v/tu-v path for single-token families", () => {
    expect(lineaLightProductPageUrlGuesses("Tu-V", "8843")[0]).toBe(
      "https://www.linealight.com/en/group_tu-v/tu-v/8843"
    );
  });
});
