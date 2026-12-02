import { describe, expect, it } from "vitest";
import { createPreviewSuffix, dynamicCode, dynamicPreviewUrl, slugifyQrTitle } from "./dynamic-link";

describe("dynamic QR addresses", () => {
  it("makes a readable, safe slug from Turkish titles", () => {
    expect(slugifyQrTitle("Pati 🐾")).toBe("pati");
    expect(slugifyQrTitle("İyi Şeyler")).toBe("iyi-seyler");
    expect(slugifyQrTitle("Öğrenci Kartviziti")).toBe("ogrenci-kar");
    expect(slugifyQrTitle("!!!")).toBe("qr");
  });

  it("keeps the visible preview path equal to the submitted code", () => {
    const suffix = "AbC123_xYz90";
    expect(dynamicCode("Pati", suffix)).toBe("pati-AbC123_xYz90");
    expect(dynamicPreviewUrl("https://qrafter.example.com/", "Pati", suffix)).toBe(
      "https://qrafter.example.com/pati-AbC123_xYz90",
    );
  });

  it("uses a unique URL-safe suffix for each new QR", () => {
    const first = createPreviewSuffix();
    const second = createPreviewSuffix();
    expect(first).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(second).not.toBe(first);
    expect(dynamicCode("A very long title for a QR", first).length).toBeLessThanOrEqual(24);
  });
});
