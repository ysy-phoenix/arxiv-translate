import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { pack, type Header } from "tar-stream";
import { extractSource } from "../src/engine/archive";
import { audit } from "../src/engine/checks";
import { readMetadata } from "../src/engine/download";
import { atomic } from "../src/files";
import { parseID } from "../src/model";
import { tempDirectory } from "./fixtures";

test("accept arXiv links without losing the requested version", () => {
  const id = "2601.12345v2";
  for (const input of [
    id,
    `https://arxiv.org/abs/${id}`,
    `https://arxiv.org/pdf/${id}.pdf#page=1`,
  ])
    expect(parseID(input)).toBe(id);
  for (const invalid of [
    "https://arxiv.org.evil/abs/2601.12345",
    "2613.12345",
    "2601.12345v0",
    "../2601.12345",
  ])
    expect(() => parseID(invalid)).toThrow();
});

test("read the cited version, title and authors and reject mismatched abstracts", () => {
  const html = `<meta name="citation_title" content="A &amp; B">
    <meta name="citation_date" content="2021/04/05">
    <meta name="citation_arxiv_id" content="2104.01234">
    <meta name="citation_author" content="Chen">
    <meta name="citation_author" content="Adams">
    <strong>[v3]</strong>`;
  expect(readMetadata(html, "2104.01234")).toEqual({
    id: "2104.01234v3",
    version: 3,
    published: "2021-04-05",
    title: "A & B",
    authors: ["Chen", "Adams"],
  });
  for (const wrong of ["2104.01234v1", "2104.01235"])
    expect(() => readMetadata(html, wrong)).toThrow("无法核实");
});

async function tar(name: string, type: Header["type"] = "file") {
  const stream = pack();
  if (type === "file") stream.entry({ name }, "hello");
  else stream.entry({ name, type, linkname: "../outside" }, "");
  stream.finalize();
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(part as Buffer);
  return gzipSync(Buffer.concat(parts));
}

test("extract single TeX and tar sources but reject PDF-only submissions", async () => {
  using dir = tempDirectory();
  const source = `\\documentclass{article}\\begin{document}Text\\end{document}`;
  const flat = join(dir.path, "flat");
  const tree = join(dir.path, "tree");
  await extractSource(gzipSync(source), flat);
  await extractSource(await tar("./body/main.tex"), tree);
  expect(readFileSync(join(flat, "main.tex"), "utf8")).toBe(source);
  expect(readFileSync(join(tree, "body/main.tex"), "utf8")).toBe("hello");
  await expect(
    extractSource(Buffer.from("%PDF-1.7"), join(dir.path, "pdf")),
  ).rejects.toThrow("仅提供官方 PDF");
});

test("reject path escapes, agent configuration and links before extraction", async () => {
  using dir = tempDirectory();
  const dest = () => join(dir.path, crypto.randomUUID());
  for (const name of [
    "../bad.tex",
    "/bad.tex",
    "a/.codex/config.toml",
    "a/AGENTS.md",
    "a/Agents.Override.MD",
    "a/BUNFIG.toml",
    "a/GROK.md",
    "a/.grok/settings.json",
    "a/CLAUDE.md",
    "a/CLAUDE.local.md",
    "a/.mcp.json",
    "a/.claude/settings.json",
    "a/.agent/rules.md",
    "a/.gemini/config.json",
  ])
    await expect(extractSource(await tar(name), dest())).rejects.toThrow(
      "非法路径",
    );
  for (const type of ["symlink", "link"] as const)
    await expect(
      extractSource(await tar("a.tex", type), dest()),
    ).rejects.toThrow("拒绝链接");
});

test("flag changed formulas, references and missing Chinese text", () => {
  using dir = tempDirectory();
  const en = join(dir.path, "en");
  const zh = join(dir.path, "zh");
  atomic(join(en, "main.tex"), `\\section{Test} $a=b$ \\ref{x}`);
  atomic(join(zh, "main.tex"), `\\section{测试} $a=c$ \\ref{y}`);
  const errors = audit(en, zh, "Too short", "", {}).errors.join("\n");
  for (const reason of [
    "公式发生变化",
    "引用、资源或标签发生变化",
    "中文文字过少",
  ])
    expect(errors).toContain(reason);
});

test("translated citation notes allow prose edits but preserve page numbers", () => {
  using dir = tempDirectory();
  const en = join(dir.path, "en");
  const zh = join(dir.path, "zh");
  const body = "本段有足够的中文内容用于验证引文页码是否正确。";
  atomic(join(en, "main.tex"), `\\cite[page 12]{a}`);
  atomic(join(zh, "main.tex"), `\\cite[第12页]{a}`);
  const report = audit(en, zh, body, "", {});
  expect(report.errors).toEqual([]);
  expect(report.warnings[0]).toContain("引文说明");
  atomic(join(zh, "main.tex"), `\\cite[第13页]{a}`);
  expect(audit(en, zh, body, "", {}).errors[0]).toContain(
    "引用、资源或标签发生变化",
  );
});
