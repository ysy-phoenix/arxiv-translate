import { mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { createGunzip } from "node:zlib";
import { extract } from "tar-stream";

const maxEntries = 6000;
const maxPathLength = 760;
const maxPathDepth = 24;
const tarBlockBytes = 512;
const texProbeBytes = 1024 ** 2;
const gzipMagic = Buffer.from([0x1f, 0x8b]);
const maxUnpackedBytes = 256 * 1024 ** 2;
const maxEntryBytes = 100 * 1024 ** 2;
// Never unpack project settings, credentials or instructions for a local CLI.
const reservedNames = new Set([
  ".git",
  ".codex",
  ".agent",
  ".agents",
  ".claude",
  ".grok",
  ".gemini",
  ".antigravity",
  ".cursor",
  ".mcp.json",
  ".env",
  ".vscode",
  "node_modules",
  "bunfig.toml",
  "agents.md",
  "agents.override.md",
  "claude.md",
  "claude.local.md",
  "grok.md",
  "gemini.md",
]);

function safePath(name: string) {
  const clean = name.replace(/^(?:\.\/)+/, "").replace(/\/$/, "");
  const parts = clean.split("/");
  if (
    clean.length > maxPathLength ||
    parts.length > maxPathDepth ||
    /[\\:\x00-\x1f\ufffd]/.test(clean) ||
    parts.some(
      (p) =>
        !p || p === "." || p === ".." || reservedNames.has(p.toLowerCase()),
    )
  )
    throw Error("源码包包含非法路径");
  return clean;
}
async function unpack(bytes: Buffer) {
  if (!bytes.subarray(0, gzipMagic.length).equals(gzipMagic)) return bytes;
  const gunzip = createGunzip();
  gunzip.end(bytes);
  const chunks: Buffer[] = [];
  let count = 0;
  for await (const chunk of gunzip) {
    count += chunk.length;
    if (count > maxUnpackedBytes) throw Error("解压超出大小限制");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
// Destination must be newly created and private. Never use permissions or links from tar.
export async function extractSource(bytes: Buffer, dir: string) {
  const data = await unpack(bytes);
  if (data.length > maxUnpackedBytes) throw Error("源码过大");
  if (data.toString("ascii", 0, 5) === "%PDF-")
    throw Error("此版本仅提供官方 PDF，没有 LaTeX 源码");
  mkdirSync(dir, { mode: 0o700 });
  if (
    !data.subarray(0, tarBlockBytes).includes(0) &&
    /\\(?:documentclass|documentstyle|begin\s*\{document\})/.test(
      data.toString("latin1", 0, texProbeBytes),
    )
  ) {
    writeFileSync(join(dir, "main.tex"), data, { flag: "wx", mode: 0o600 });
    return;
  }
  const tar = extract();
  tar.on("error", () => {}); // the iterator propagates parse failures
  tar.end(data);
  let count = 0,
    tex = false;
  for await (const item of tar) {
    const { name, type, size = 0, linkname } = item.header;
    if (
      ++count > maxEntries ||
      size > maxEntryBytes ||
      size < 0 ||
      !Number.isSafeInteger(size)
    )
      throw Error("归档文件超出限制");
    if (linkname || !(type === "file" || type === "directory"))
      throw Error("拒绝链接或特殊文件");
    if (type === "directory" && (name === "." || name === "./")) {
      item.resume();
      continue;
    }
    const path = join(dir, safePath(name));
    if (type === "directory") {
      if (size) throw Error("目录条目异常");
      mkdirSync(path, { recursive: true, mode: 0o700 });
      item.resume();
      continue;
    }
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const chunks: Buffer[] = [];
    for await (const chunk of item) chunks.push(chunk as Buffer);
    const contents = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks);
    if (contents.length !== size) throw Error("归档已截断");
    writeFileSync(path, contents, { flag: "wx", mode: 0o600 });
    if (/\.tex$/i.test(path)) tex = true;
  }
  if (!tex) throw Error("没有可用的 TeX 文件，仍可阅读官方 PDF");
}
