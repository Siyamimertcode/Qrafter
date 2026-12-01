const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const ts = require("typescript");
const Module = require("node:module");
const { PNG } = require("pngjs");
const jsQR = require("jsqr");

const source = fs.readFileSync(
  path.join(__dirname, "src/qr-design.ts"),
  "utf8",
);
const js = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    esModuleInterop: true,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const loaded = new Module(
  path.join(__dirname, "src/qr-design-check.cjs"),
  module,
);
loaded.filename = path.join(__dirname, "src/qr-design-check.cjs");
loaded.paths = Module._nodeModulePaths(__dirname);
loaded._compile(js, loaded.filename);
const { renderQrSvg, defaultDesign } = loaded.exports;
const browser = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].find((candidate) => fs.existsSync(candidate));
if (!browser) throw new Error("Chrome veya Edge bulunamadı.");
const payload = "https://example.com/card";
const shapes = [
  ["square", "square"],
  ["dots", "circle"],
  ["diamond", "rounded"],
];
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "qrafter-scan-"));
const htmlPath = path.join(tempDir, "qr.html");
const pngPath = path.join(tempDir, "qr.png");
try {
  for (const [moduleShape, cornerShape] of shapes) {
    const svg = renderQrSvg(
      payload,
      { ...defaultDesign, density: "hard", moduleShape, cornerShape },
      512,
    );
    fs.writeFileSync(
      htmlPath,
      `<!doctype html><body style="margin:0;background:white">${svg}</body>`,
    );
    const result = spawnSync(
      browser,
      [
        "--headless",
        "--disable-gpu",
        "--no-sandbox",
        "--hide-scrollbars",
        "--window-size=600,600",
        `--screenshot=${pngPath}`,
        `file:///${htmlPath.replace(/\\/g, "/")}`,
      ],
      { timeout: 30000, windowsHide: true },
    );
    if (result.status !== 0) throw new Error(result.stderr.toString());
    const png = PNG.sync.read(fs.readFileSync(pngPath));
    const decoded = jsQR(
      new Uint8ClampedArray(png.data),
      png.width,
      png.height,
    );
    if (decoded?.data !== payload)
      throw new Error(
        `${moduleShape}/${cornerShape} scan failed: ${decoded?.data}`,
      );
    process.stdout.write(`${moduleShape}/${cornerShape}: decoded\n`);
  }
} finally {
  if (fs.existsSync(htmlPath)) fs.unlinkSync(htmlPath);
  if (fs.existsSync(pngPath)) fs.unlinkSync(pngPath);
  fs.rmdirSync(tempDir);
}
