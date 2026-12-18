import { readFileSync } from "node:fs";
import { join } from "node:path";
import { files, directory, regular } from "../files";
import { createHash } from "node:crypto";

// Working copies may include additional files created during translation.
const maxSourceFiles = 6200;
const maxSourceBytes = 300 * 1024 ** 2;
const minHanCharacters = 15;
const minHanPerSourceWord = 0.12;
const excerptChars = 100;
const maxExcerptsPerFile = 4;
const maxLogWarnings = 25;

export function fingerprint(root: string) {
  const hash = createHash("sha256");
  const paths = files(directory(root)).sort();
  let total = 0;
  if (paths.length > maxSourceFiles) throw Error("文件过多");
  for (const path of paths) {
    const full = join(root, path);
    const size = regular(full).size;
    total += size;
    if (total > maxSourceBytes) throw Error("源码过大");
    hash.update(JSON.stringify([path, size])).update(readFileSync(full));
  }
  return hash.digest("hex");
}
function clean(tex: string) {
  return tex.replace(/(?<!\\)%.*/g, "");
}
function tokens(tex: string, re: RegExp) {
  return (tex.match(re) ?? []).map((s) => s.replace(/\s+/g, "")).join("\n");
}
// Only compare literal text inside citation locators separately. Preserve keys,
// numbers and math elsewhere, and still require review of translated locators.
function locators(text: string) {
  return text.replace(
    /(\\(?:no)?cite\w*)\s*\[([^\]]*)\]/g,
    (_, cmd: string, caption: string) =>
      cmd +
      "[" +
      (caption.match(/\d+(?:\.\d+)*/g) ?? []).sort().join(",") +
      "]",
  );
}
const math =
  /\\begin\{(equation\*?|align\*?|gather\*?|multline\*?|eqnarray\*?|displaymath)\}[\s\S]*?\\end\{\1\}|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|(?<!\\)\$\$[\s\S]*?(?<!\\)\$\$|(?<!\\)\$[^\$]*?(?<!\\)\$/g;
const refs =
  /\\(?:label|(?:auto|eq|c|C|page)?ref|(?:nocite|cite\w*)|bibliography(?:style)?|includegraphics\*?|input|include)(?:\s*\[[^\]]*\])*\s*\{[^}]*\}/g;
const structure =
  /\\(?:(?:sub)*section|chapter|part|caption|footnote|appendix)\b|\\begin\{(?:table|figure|tabular|abstract)\*?\}/g;

const texChecks = [
  [refs, "引用、资源或标签"],
  [structure, "章节或图表结构"],
  [math, "公式"],
] as const;

function describeDifference(before: string, after: string) {
  const source = before.split("\n");
  const target = after.split("\n");
  const first = source.findIndex((item, index) => item !== target[index]);
  const index = first < 0 ? source.length : first;
  const original = source[index]?.slice(0, excerptChars) || "无";
  const translated = target[index]?.slice(0, excerptChars) || "无";
  return `第 ${index + 1} 项，原文 ${original}，译文 ${translated}`;
}

function prose(text: string) {
  return text
    .split("\\begin{document}")
    .at(-1)!
    .split("\\begin{thebibliography}", 1)[0]!
    .replace(math, " ");
}

export function audit(
  original: string,
  translated: string,
  body: string,
  log: string,
  glossary: Record<string, string>,
) {
  const errors: string[] = [],
    warnings: string[] = [];
  const paths = new Set(files(translated));
  let words = 0;
  for (const path of files(original)) {
    if (!paths.has(path)) {
      errors.push("文件缺失 " + path);
      continue;
    }
    if (!path.endsWith(".tex")) continue;
    const source = clean(readFileSync(join(original, path), "utf8"));
    const target = clean(readFileSync(join(translated, path), "utf8"));
    for (const [expr, label] of texChecks) {
      const before = tokens(source, expr);
      const after = tokens(target, expr);
      if (before === after) continue;
      if (expr === refs && locators(before) === locators(after)) {
        warnings.push(path + " 译文修改了引文说明，请逐项复核");
        continue;
      }
      errors.push(
        `${path} 的${label}发生变化，${describeDifference(before, after)}`,
      );
    }
    words += prose(source).match(/\b[a-zA-Z]{3,}\b/g)?.length ?? 0;
    const blocks = prose(target).match(/(?:\b[a-zA-Z]{2,}[\s.,;:()'-]+){24,}/g);
    for (const block of blocks?.slice(0, maxExcerptsPerFile) ?? [])
      warnings.push(path + " 疑似未译段落 " + block.slice(0, excerptChars));
  }
  const han = body.match(/\p{Script=Han}/gu)?.length ?? 0;
  if (han < Math.max(minHanCharacters, words * minHanPerSourceWord))
    errors.push("PDF 中文文字过少，请核对译文覆盖率与字体编码");
  if (
    body.includes("\ufffd") ||
    /Missing character:|There were undefined (?:references|citations)|(?:Citation|Reference).*undefined/i.test(
      log,
    )
  )
    errors.push("检测到缺字、乱码或未解析引用，请检查编译日志");
  const compact = body.replace(/\s/g, "");
  for (const [term, zh] of Object.entries(glossary)) {
    if (typeof zh !== "string" || !zh.trim())
      errors.push("术语译法无效 " + term);
    else if (!compact.includes(zh.replace(/\s/g, "")))
      warnings.push("核对术语 " + term + " → " + zh);
  }
  warnings.push(
    ...(log.match(/^.*(?:Overfull \\[hv]box|Font Warning).*$/gm) ?? []).slice(
      -maxLogWarnings,
    ),
  );
  return { errors, warnings, han, words };
}
