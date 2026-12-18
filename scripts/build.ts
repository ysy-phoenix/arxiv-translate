import { cp, mkdir, rm } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";

const agentAssets = "assets/agents";
const logo = "assets/logo.svg";
const assets = [
  "src/web/index.html",
  logo,
  agentAssets,
  "node_modules/@xterm/xterm/css/xterm.css",
  ...[
    "cmaps",
    "standard_fonts",
    "wasm",
    "iccs",
    "web/images",
    "web/pdf_viewer.css",
    "build/pdf.worker.min.mjs",
  ].map((path) => "node_modules/pdfjs-dist/" + path),
];

function buildKey() {
  const hash = new Bun.CryptoHasher("sha256").update(Bun.version);
  const web = ["src/web", agentAssets].flatMap((dir) =>
    Array.from(new Bun.Glob(`${dir}/**/*`).scanSync({ onlyFiles: true })),
  );
  for (const file of [
    "package.json",
    "bun.lock",
    "tsconfig.json",
    "scripts/build.ts",
    "src/model.ts",
    logo,
    ...web.sort(),
  ]) {
    hash.update(file).update(readFileSync(file));
  }
  return hash.digest("hex");
}

async function build() {
  const key = buildKey();
  const manifestPath = "dist/.build.json";
  const manifest = Bun.file(manifestPath);
  if (Bun.argv.includes("--if-needed") && (await manifest.exists())) {
    const previous = await manifest.json().catch(() => null);
    if (
      previous?.key === key &&
      Array.isArray(previous.files) &&
      previous.files.length &&
      previous.files.every(existsSync)
    )
      return;
  }

  await mkdir("dist", { recursive: true });
  await rm(manifestPath, { force: true });
  const [result] = await Promise.all([
    Bun.build({
      entrypoints: ["src/web/main.tsx"],
      outdir: "dist",
      target: "browser",
      minify: true,
      splitting: true,
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
    }),
    Bun.$`bun run tailwindcss -i src/web/app.css -o dist/app.css --minify`,
    ...assets.map((path) =>
      cp(path, "dist/" + basename(path), { recursive: true }),
    ),
  ]);
  if (!result.success) throw new AggregateError(result.logs, "前端构建失败");

  const bundles = new Set(result.outputs.map((file) => basename(file.path)));
  for (const chunk of new Bun.Glob("chunk-*.js").scanSync("dist")) {
    if (!bundles.has(chunk)) await rm("dist/" + chunk);
  }
  const files = Array.from(
    new Bun.Glob("dist/**/*").scanSync({ onlyFiles: true }),
  );
  await Bun.write(manifest, JSON.stringify({ key, files }));
}

await build();
