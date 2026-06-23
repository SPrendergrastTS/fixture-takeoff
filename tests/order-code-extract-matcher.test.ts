import { describe, expect, it } from "vitest";

import { matchExtractedOrderCodeValueToSpecOption } from "@/lib/services/spec-searcher/order-code-extract-matcher";

describe("order code extract matcher", () => {
  it("accepts a near-identical PDF lumen value from the spec option list", () => {
    const match = matchExtractedOrderCodeValueToSpecOption("Lumens", "1343lm", [
      "1300.8 lm",
      "1343.5 lm",
    ]);

    expect(match).toMatchObject({
      value: "1343.5 lm",
      kind: "near_numeric",
      delta: 0.5,
      unit: "lm",
    });
  });

  it("matches a finish extract to the labeled spec-sheet finish option", () => {
    const match = matchExtractedOrderCodeValueToSpecOption(
      "Finish",
      "Black",
      ["RAL9004", "RAL9006", "RAL9007", "RAL7016", "RAL9016"],
      {
        sourceText: `Specifications
Material description
Colours
RAL9004 RAL9006 RAL9007 RAL7016
Signal black White aluminium Grey aluminium Anthracite grey
RAL9016
Traffic white`,
      }
    );

    expect(match).toMatchObject({
      value: "RAL9004",
      kind: "label",
      label: "Signal black",
    });
  });

  it("collapses equivalent RAL and bare finish code matches", () => {
    const match = matchExtractedOrderCodeValueToSpecOption(
      "Finish",
      "Black",
      ["RAL9004", "RAL9016", "RAL8019", "RAL9007", "9004"],
      {
        sourceText: `Colours
RAL9004 Signal black RAL9006 White aluminium RAL9007 Grey aluminium`,
      }
    );

    expect(match).toMatchObject({
      value: "RAL9004",
      kind: "label",
      label: "Signal black",
    });
  });

  it("matches extracted beam angles to numeric beam options", () => {
    const match = matchExtractedOrderCodeValueToSpecOption("Beam", "70°", [
      "20",
      "35",
      "70",
    ]);

    expect(match).toMatchObject({
      value: "70",
      kind: "exact",
    });
  });

  it("leaves ambiguous finish labels unresolved", () => {
    const match = matchExtractedOrderCodeValueToSpecOption(
      "Finish",
      "White",
      ["RAL9006", "RAL9016"],
      {
        sourceText: `Colours
RAL9006 RAL9016
White aluminium Traffic white`,
      }
    );

    expect(match).toBeNull();
  });
});
