import { describe, expect, it } from "vitest";

import { collectPriorityDirectSpecUrls } from "@/lib/services/spec-searcher/evidence-drilldown";

describe("collectPriorityDirectSpecUrls", () => {
  it("ranks current LEDStar Mini spec sheet before accessory URLs for 4531 mini", () => {
    const urls = collectPriorityDirectSpecUrls(
      {
        fixtureId: "f1",
        modelNumberRaw: "4531 0 00 1 0 - 927 70",
        description: "LEDSTAR Mini spotlight",
      },
      "lightprojects.co.uk"
    );

    expect(urls[0]).toMatch(/ledstar-ultimate-mini-spotlight|453100000-LEDStar-Mini/i);
    expect(urls.some((url) => /453100000-LEDStar-Mini/i.test(url))).toBe(true);
    expect(urls.some((url) => /ledstar-ultimate-mini-spotlight/i.test(url))).toBe(true);
  });
});
