import QRCode from "qrcode";

export type QrDesign = {
  density: number | "easy" | "medium" | "hard";
  moduleShape: "square" | "rounded" | "dots" | "diamond";
  cornerShape: "square" | "rounded" | "circle";
  foreground: string;
  background: string;
  cornerOuter: string;
  cornerInner: string;
};

export const defaultDesign: QrDesign = {
  density: 0,
  moduleShape: "square",
  cornerShape: "rounded",
  foreground: "#17213A",
  background: "#FFFFFF",
  cornerOuter: "#17213A",
  cornerInner: "#17213A",
};

export function contrastRatio(a: string, b: string) {
  const luminance = (hex: string) => {
    const channels = [1, 3, 5].map(
      (start) => parseInt(hex.slice(start, start + 2), 16) / 255,
    );
    return channels
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  };
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export function qrVersion(value: string, density: QrDesign["density"]) {
  const minimum = QRCode.create(value, { errorCorrectionLevel: "H" }).version;
  const extra =
    typeof density === "number"
      ? Math.max(0, Math.min(7, Math.round(density)))
      : density === "easy"
        ? 0
        : density === "medium"
          ? 3
          : 7;
  return Math.min(40, minimum + extra);
}

export function renderQrSvg(value: string, design: QrDesign, width = 1200) {
  if (!value) throw new Error("QR içeriği boş olamaz.");
  const colors = [
    design.foreground,
    design.background,
    design.cornerOuter,
    design.cornerInner,
  ];
  if (colors.some((color) => !/^#[0-9a-fA-F]{6}$/.test(color))) {
    throw new Error("Geçersiz QR rengi.");
  }
  const qr = QRCode.create(value, {
    errorCorrectionLevel: "H",
    version: qrVersion(value, design.density),
  });
  const size = qr.modules.size;
  const total = size + 8;
  const shapes: string[] = [];
  const finder = (row: number, col: number) =>
    (row < 7 && col < 7) ||
    (row < 7 && col >= size - 7) ||
    (row >= size - 7 && col < 7);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!qr.modules.get(row, col) || finder(row, col)) continue;
      const x = col + 4;
      const y = row + 4;
      if (qr.modules.isReserved(row, col)) {
        shapes.push(`<rect x="${x}" y="${y}" width="1" height="1"/>`);
        continue;
      }
      if (design.moduleShape === "dots") {
        shapes.push(`<circle cx="${x + 0.5}" cy="${y + 0.5}" r="0.44"/>`);
      } else if (design.moduleShape === "diamond") {
        shapes.push(
          `<path d="M${x + 0.5} ${y + 0.02}L${x + 0.98} ${y + 0.5}L${x + 0.5} ${y + 0.98}L${x + 0.02} ${y + 0.5}Z"/>`,
        );
      } else {
        shapes.push(
          `<rect x="${x}" y="${y}" width="1" height="1"${design.moduleShape === "rounded" ? ' rx="0.28"' : ""}/>`,
        );
      }
    }
  }
  const finderShapes: string[] = [];
  for (const [x, y] of [
    [4, 4],
    [size - 3, 4],
    [4, size - 3],
  ]) {
    if (design.cornerShape === "circle") {
      finderShapes.push(
        `<circle cx="${x + 3.5}" cy="${y + 3.5}" r="3.5" fill="${design.cornerOuter}"/><circle cx="${x + 3.5}" cy="${y + 3.5}" r="2.5" fill="${design.background}"/><circle cx="${x + 3.5}" cy="${y + 3.5}" r="1.5" fill="${design.cornerInner}"/>`,
      );
    } else {
      const radius = design.cornerShape === "rounded" ? 1.5 : 0;
      const innerRadius = design.cornerShape === "rounded" ? 0.6 : 0;
      finderShapes.push(
        `<rect x="${x}" y="${y}" width="7" height="7" rx="${radius}" fill="${design.cornerOuter}"/><rect x="${x + 1}" y="${y + 1}" width="5" height="5" rx="${Math.max(0, radius - 0.5)}" fill="${design.background}"/><rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="${innerRadius}" fill="${design.cornerInner}"/>`,
      );
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${width}" height="${width}" shape-rendering="geometricPrecision"><rect width="${total}" height="${total}" fill="${design.background}"/><g fill="${design.foreground}">${shapes.join("")}</g>${finderShapes.join("")}</svg>`;
}

export function svgDataUrl(svg: string) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export async function renderQrPng(svg: string, width = 2400) {
  const image = new Image();
  const source = URL.createObjectURL(
    new Blob([svg], { type: "image/svg+xml" }),
  );
  try {
    image.src = source;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = width;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("PNG oluşturulamadı.");
    context.imageSmoothingEnabled = false;
    context.drawImage(image, 0, 0, width, width);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (result) =>
          result ? resolve(result) : reject(new Error("PNG oluşturulamadı.")),
        "image/png",
      ),
    );
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(source);
  }
}
