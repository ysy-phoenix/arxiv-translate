import { basename, join, resolve } from "node:path";
import { analyze, compile, preview } from "../compiler";
import { atomic, message } from "../files";

const logTailChars = 2400;
const [command, source, entry, ...flags] = Bun.argv.slice(2);
function value(key: string, fallback: string) {
  const index = flags.indexOf(key);
  return index < 0 ? fallback : (flags[index + 1] ?? fallback);
}
const abort = new AbortController();
for (const event of ["SIGINT", "SIGTERM"] as const)
  process.on(event, () => abort.abort());
try {
  if (command === "compile" && source && entry) {
    const dest = resolve(value("--out", "data/build"));
    const prefix = join(dest, basename(entry, ".tex"));
    const result = await compile(
      source,
      entry,
      value("--engine", "pdflatex"),
      abort.signal,
    );
    atomic(prefix + ".log", result.log);
    process.exitCode = result.code;
    if (result.code) console.error(result.log.slice(-logTailChars));
    else {
      atomic(prefix + ".pdf", result.out);
      console.log(prefix + ".pdf");
    }
  } else if (command === "inspect" && source) {
    const { info, body } = await analyze(source, abort.signal);
    console.log(info, body);
  } else if (command === "preview" && source && entry) {
    atomic(
      value("--out", "data/build/page.png"),
      await preview(source, Number(entry), abort.signal),
    );
  } else
    throw Error(
      "bun run latex compile <目录> <入口.tex> [--engine pdflatex|xelatex|lualatex] [--out 目录] | inspect <PDF> | preview <PDF> <页码> [--out file.png]",
    );
} catch (e) {
  console.error(message(e));
  process.exitCode = 1;
}
