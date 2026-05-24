import { describe, it, expect } from "vitest";

import { detectBotBlockProvider } from "@/lib/services/fixtureManufacturerWeb.service";
import { pickSpecCandidateFromBrowse } from "@/lib/services/fixtureManufacturerLlmBrowse.service";

describe("detectBotBlockProvider", () => {
  it("detects Cloudflare 'Sorry, you have been blocked' page", () => {
    const html = `<html><body>
      <h1>Sorry, you have been blocked</h1>
      <p>Cloudflare Ray ID: a00686e05a278c63</p>
      <link rel="stylesheet" href="/cdn-cgi/styles/cf.errors.css">
    </body></html>`;
    expect(
      detectBotBlockProvider({ status: 403, html, byteLen: html.length, url: "https://acme.com/" })
    ).toBe("cloudflare");
  });

  it("detects Cloudflare 'Attention Required!' interstitial", () => {
    const html = `<html><head><title>Attention Required! | Cloudflare</title></head>
      <body><p>/cdn-cgi/ is here</p></body></html>`;
    expect(
      detectBotBlockProvider({ status: 200, html, byteLen: html.length, url: "https://acme.com/" })
    ).toBe("cloudflare");
  });

  it("detects Cloudflare JS challenge token", () => {
    const html = `<html><body><script>window.__CF_CHL_TK_OPT={};</script></body></html>`;
    expect(
      detectBotBlockProvider({ status: 200, html, byteLen: html.length, url: "https://acme.com/" })
    ).toBe("cloudflare");
  });

  it("detects Datadome captcha", () => {
    const html = `<html><body><iframe src="https://geo.captcha-delivery.com/captcha/"></iframe></body></html>`;
    expect(detectBotBlockProvider({ status: 200, html, byteLen: html.length, url: "x" })).toBe("datadome");
  });

  it("detects Imperva incapsula", () => {
    const html = `<html><body><script src="/_Incapsula_Resource?SWJIYLWA=..."></script></body></html>`;
    expect(detectBotBlockProvider({ status: 403, html, byteLen: html.length, url: "x" })).toBe("imperva");
  });

  it("falls back to unknown_waf for short 'access denied' HTML with no real product content", () => {
    const html = `<html><body><h1>Access Denied</h1><p>We are verifying you are human.</p></body></html>`;
    expect(detectBotBlockProvider({ status: 403, html, byteLen: html.length, url: "x" })).toBe("unknown_waf");
  });

  it("returns null for a real product page even when it mentions 'blocked'", () => {
    const html = `<html><body>
      <nav>Home</nav>
      <article>
        <h1>Cubit Pro Spot</h1>
        <p>Spec sheet download link: blocked users see fallback message.</p>
        <form>...</form>
      </article>
    </body></html>`;
    expect(detectBotBlockProvider({ status: 200, html, byteLen: html.length, url: "x" })).toBeNull();
  });

  it("returns null for normal small HTML", () => {
    const html = `<html><body><nav>Home</nav><article>Product details here</article></body></html>`;
    expect(detectBotBlockProvider({ status: 200, html, byteLen: html.length, url: "x" })).toBeNull();
  });
});

describe("pickSpecCandidateFromBrowse", () => {
  const allowed = ["acme.com"];

  it("prefers datasheet over installation / photometric", () => {
    const picked = pickSpecCandidateFromBrowse(
      [
        { url: "https://acme.com/files/install.pdf", kind: "installation", label: "Install" },
        { url: "https://acme.com/files/photo.ies", kind: "photometric", label: "IES" },
        { url: "https://acme.com/files/data.pdf", kind: "datasheet", label: "Data sheet" },
      ],
      allowed
    );
    expect(picked?.url).toBe("https://acme.com/files/data.pdf");
  });

  it("filters off-domain candidates", () => {
    const picked = pickSpecCandidateFromBrowse(
      [
        { url: "https://other-cdn.com/files/data.pdf", kind: "datasheet", label: "Data sheet" },
        { url: "https://acme.com/files/install.pdf", kind: "installation", label: "Install" },
      ],
      allowed
    );
    expect(picked?.url).toBe("https://acme.com/files/install.pdf");
  });

  it("allows subdomain hosts (static.acme.com matches acme.com)", () => {
    const picked = pickSpecCandidateFromBrowse(
      [
        { url: "https://static.acme.com/datasheets/x.pdf", kind: "datasheet", label: "DS" },
      ],
      allowed
    );
    expect(picked?.url).toBe("https://static.acme.com/datasheets/x.pdf");
  });

  it("returns null when no eligible downloads remain", () => {
    const picked = pickSpecCandidateFromBrowse(
      [{ url: "https://amazon.com/foo.pdf", kind: "datasheet", label: "x" }],
      allowed
    );
    expect(picked).toBeNull();
  });

  it("returns null on empty input", () => {
    expect(pickSpecCandidateFromBrowse([], allowed)).toBeNull();
  });
});
