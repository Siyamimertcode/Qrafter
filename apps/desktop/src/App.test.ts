import { describe, expect, it } from "vitest";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { staticPayload } from "./App";

describe("static QR payloads", () => {
  it("accepts web URLs and rejects executable schemes", () => {
    expect(staticPayload("url", { value: "https://example.com/card" })).toBe(
      "https://example.com/card",
    );
    expect(staticPayload("url", { value: "javascript:alert(1)" })).toBe("");
    expect(staticPayload("url", { value: "data:text/html,hello" })).toBe("");
  });

  it("escapes Wi-Fi field delimiters", () => {
    expect(
      staticPayload("wifi", {
        ssid: "Office;Guest",
        password: "a:b",
        security: "WPA",
      }),
    ).toBe("WIFI:T:WPA;S:Office\\;Guest;P:a\\:b;H:false;;");
  });

  it("creates a standard vCard with escaped names", () => {
    const card = staticPayload("vcard", {
      first: "Ada",
      last: "Lovelace",
      company: "A,B",
    });
    expect(card).toContain("BEGIN:VCARD\nVERSION:3.0");
    expect(card).toContain("N:Lovelace;Ada;;;");
    expect(card).toContain("ORG:A\\,B");
    expect(card).toContain("END:VCARD");
  });

  it("produces an image an independent QR decoder reads back", async () => {
    const payload = staticPayload("vcard", {
      first: "Ada",
      last: "Lovelace",
      company: "A,B",
    });
    const buffer = await QRCode.toBuffer(payload, {
      width: 512,
      margin: 4,
      errorCorrectionLevel: "H",
    });
    const png = PNG.sync.read(buffer);
    expect(
      jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data,
    ).toBe(payload);
  });
});
