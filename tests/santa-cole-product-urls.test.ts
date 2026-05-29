import { describe, expect, it } from "vitest";

import { santaColeProductPageUrlGuesses } from "@/lib/services/spec-searcher/fixture-intake-context";
import { guessProductPageUrls } from "@/lib/services/spec-searcher/evidence-drilldown";

describe("Santa & Cole product URLs", () => {
  it("guesses wall-lamp path from product name slug", () => {
    expect(santaColeProductPageUrlGuesses("Wally Cestita")[0]).toBe(
      "https://www.santacole.com/en/lighting/wall-lamps/wally-cestita/"
    );
  });

  it("includes Santa Cole guesses in product page resolver", () => {
    const urls = guessProductPageUrls(
      {
        fixtureId: "l16",
        modelNumberRaw: "N/A",
        description: "Wally Cestita",
        intakeEvidence: [
          {
            field: "productName",
            value: "Wally Cestita",
            sourceFileId: "d",
            sourceFileName: "s.pdf",
            evidenceText: "Wally Cestita",
            confidence: 0.9,
          },
        ],
      },
      "santacole.com"
    );
    expect(urls.some((url) => url.includes("wall-lamps/wally-cestita"))).toBe(true);
  });
});
