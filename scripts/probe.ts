import { metadata, prepare } from "../src/engine/download";
import { compile, analyze } from "../src/compiler";
import { files, atomic } from "../src/files";
import { mkdtempDisposableSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sampleFiles = 10;
const logTailChars = 1100;

for (const input of Bun.argv.slice(2)) {
  using temp = mkdtempDisposableSync(
    join(realpathSync(tmpdir()), "arxiv-probe-"),
  );
  const signal = new AbortController().signal;
  try {
    const meta = await metadata(input, signal);
    console.log(temp.path, meta.id, meta.title);
    await prepare(temp.path, meta, signal, console.log);
    const src = join(temp.path, "workspace/en");
    const tex = files(src).filter((f) => f.endsWith(".tex"));
    console.log(tex.length, tex.slice(0, sampleFiles));
    const entry = tex.find((path) =>
      readFileSync(join(src, path), "utf8").includes("\\documentclass"),
    );
    if (!entry) throw Error("未找到可自动测试的 TeX 入口");
    const result = await compile(src, entry, "pdflatex");
    if (result.code) throw Error(result.log.slice(-logTailChars));
    const file = join(temp.path, "artifacts/original.pdf");
    atomic(file, result.out);
    console.log(entry, (await analyze(file)).pages, "pages");
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  }
}
