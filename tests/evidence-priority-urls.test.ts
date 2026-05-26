import { describe, expect, it } from "vitest";

import { collectPriorityDirectSpecUrls } from "@/lib/services/spec-searcher/evidence-drilldown";

describe("collectPriorityDirectSpecUrls", () => {
  it("ranks lp-ms-12 before accessory URLs for 4531 mini", () => {
    const urls = collectPriorityDirectSpecUrls(
      {
        fixtureId: "f1",
        modelNumberRaw: "4531 0 00 1 0 - 927 70",
        description: "LEDSTAR Mini spotlight",
      },
      "designlightprojects.co.uk"
    );

    expect(urls[0]).toMatch(/453100010927|lp-ms-12/);
    expect(urls.some((url) => /lp-ms-12\.pdf/i.test(url))).toBe(true);
    expect(urls.some((url) => /product-ranges.*mini-spot/i.test(url))).toBe(true);
  });
});
