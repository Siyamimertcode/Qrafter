import { describe, expect, it } from "vitest";
import {
  contrastRatio,
  defaultDesign,
  qrVersion,
  renderQrSvg,
} from "./qr-design";

describe("QR appearance", () => {
  const payload = "https://example.com/card";

  it("increases matrix size with the selected density", () => {
    const versions = Array.from({ length: 8 }, (_, level) =>
      qrVersion(payload, level),
    );
    expect(
      versions.every(
        (version, index) => index === 0 || version > versions[index - 1],
      ),
    ).toBe(true);
    expect(qrVersion(payload, "easy")).toBe(versions[0]);
    expect(qrVersion(payload, "medium")).toBe(versions[3]);
    expect(qrVersion(payload, "hard")).toBe(versions[7]);
  });

  it("renders all selected shapes and colors into the exported SVG", () => {
    const svg = renderQrSvg(payload, {
      ...defaultDesign,
      density: "hard",
      moduleShape: "dots",
      cornerShape: "circle",
      foreground: "#123456",
      cornerOuter: "#234567",
    });
    expect(svg).toContain('fill="#123456"');
    expect(svg).toContain('fill="#234567"');
    expect(svg).toContain("<circle cx=");
    const size = 4 * qrVersion(payload, "hard") + 25;
    expect(svg).toContain(`viewBox="0 0 ${size} ${size}"`);
  });

  it("rejects invalid colors before placing them into SVG markup", () => {
    expect(() =>
      renderQrSvg(payload, { ...defaultDesign, foreground: 'red"/>' }),
    ).toThrow("Geçersiz QR rengi");
  });

  it("identifies colors that are too similar to scan reliably", () => {
    expect(contrastRatio("#FFFFFF", "#FFFFFF")).toBe(1);
    expect(contrastRatio("#000000", "#FFFFFF")).toBeGreaterThan(20);
  });
});
