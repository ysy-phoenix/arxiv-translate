import { resolve } from "node:path";
import { directory, files, regular } from "../files";
import { container } from "./container";

const finalLogMarker = "===FINAL LOG===";
const textMarker = "===TEXT===";
const previewSizePx = 1400;
const failureLogLines = 150;
const popplerErrorChars = 800;

const engines = {
  pdflatex: "-pdf",
  xelatex: "-xelatex",
  lualatex: "-lualatex",
};
export function checkEntry(entry: string, engine: string) {
  if (!Object.hasOwn(engines, engine)) throw Error("不支持的编译引擎");
  if (!/^(?:[\w][\w .-]*\/)*[\w][\w .-]*\.tex$/i.test(entry))
    throw Error("非法 TeX 入口");
  return engines[engine as keyof typeof engines];
}

// Only the final byte stream crosses back from the disposable filesystem.
const build = String.raw`
mkdir /tmp/work
cp -R /input/. /tmp/work/
cd /tmp/work
chmod -R u+rwX .
cd "$(dirname "$2")"
entry=$(basename "$2")
stem=$(basename "$entry" .tex)
pdf="$stem.pdf"
rm -f -- "$pdf"
latexmk -norc "$1" -g -latexoption=-no-shell-escape \
  -file-line-error -interaction=nonstopmode -halt-on-error "$entry" >&2 || {
  tail -n ${failureLogLines} "$stem.log" >&2 || true
  exit 1
}
test -f "$pdf"
echo "${finalLogMarker}" >&2
cat "$stem.log" >&2
cat -- "$pdf"
`;
export function finalLog(log: string) {
  return log.split(finalLogMarker).at(-1)!;
}

export async function compile(
  source: string,
  entry: string,
  engine: string,
  signal?: AbortSignal,
) {
  const option = checkEntry(entry, engine);
  const root = directory(resolve(source));
  if (!files(root).includes(entry)) throw Error("入口文件不存在");
  const result = await container(root, build, [option, entry], signal);
  if (!result.code && !result.out.subarray(0, 5).equals(Buffer.from("%PDF-")))
    throw Error("未生成有效 PDF");
  return result;
}

export async function analyze(pdf: string, signal?: AbortSignal) {
  regular(pdf);
  const data = await container(
    resolve(pdf),
    `
pdfinfo /input
echo '===FONTS==='
pdffonts /input
echo '${textMarker}'
pdftotext -layout /input -
`,
    [],
    signal,
  );
  if (data.code)
    throw Error(data.log.slice(-popplerErrorChars) || "Poppler 读取失败");
  const [info = "", body = ""] = data.out.toString().split(textMarker + "\n");
  const pages = Number(info.match(/^Pages:\s+(\d+)/m)?.[1]);
  if (!pages) throw Error("PDF 没有页面");
  return { pages, info, body };
}

export async function preview(pdf: string, page: number, signal?: AbortSignal) {
  regular(pdf);
  if (!Number.isSafeInteger(page) || page < 1) throw Error("页码无效");
  const data = await container(
    resolve(pdf),
    `pdftoppm -png -scale-to ${previewSizePx} -f "$1" -l "$1" -singlefile /input`,
    [String(page)],
    signal,
  );
  if (data.code || !data.out.length) throw Error("无法生成页面预览");
  return data.out;
}
