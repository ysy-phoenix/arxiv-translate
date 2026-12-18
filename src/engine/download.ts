import {
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  renameSync,
  rmSync,
} from "node:fs";
import { cp } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { decodeHTMLAttribute } from "entities";
import { type Metadata, idPattern, parseID } from "../model";
import { atomic, save } from "../files";
import { extractSource } from "./archive";

const maxAbstractBytes = 3 * 1024 ** 2;
const maxPdfBytes = 128 * 1024 ** 2;
const maxArchiveBytes = 100 * 1024 ** 2;
const requestIntervalMs = 3100;
const requestTimeoutMs = 90_000;
let nextRequest = 0;
async function download(path: string, max: number, signal: AbortSignal) {
  // Multiple papers can wake up together. Recheck the shared arXiv interval
  // before claiming a slot, including after another download was cancelled.
  while (nextRequest > Date.now())
    await delay(nextRequest - Date.now(), undefined, { signal });
  signal.throwIfAborted();
  nextRequest = Date.now() + requestIntervalMs;
  const response = await fetch("https://arxiv.org/" + path, {
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(requestTimeoutMs)]),
    headers: {
      "User-Agent": "ArxivTranslate/1.0 (personal research reader)",
    },
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw Error("arXiv " + path + " 返回 HTTP " + response.status);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > max) throw Error("arXiv 响应超出限制");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}
export function readMetadata(html: string, input: string): Metadata {
  const base = idPattern.exec(input)?.[1];
  const fields = new Map<string, string[]>();
  new HTMLRewriter()
    .on("meta[name]", {
      element(el) {
        const name = el.getAttribute("name")!;
        if (!name.startsWith("citation_")) return;
        const value = decodeHTMLAttribute(
          el.getAttribute("content") ?? "",
        ).trim();
        if (!value) return;
        const values = fields.get(name);
        if (values) values.push(value);
        else fields.set(name, [value]);
      },
    })
    .transform(html);
  const version = Number(html.match(/<strong>\[v(\d+)\]<\/strong>/i)?.[1]);
  const title = fields.get("citation_title")?.[0];
  const published = fields.get("citation_date")?.[0]?.replaceAll("/", "-");
  const id = base + "v" + version;
  const citation = fields.get("citation_arxiv_id")?.[0];
  if (
    !title ||
    !published ||
    !base ||
    !version ||
    !idPattern.test(id) ||
    (citation !== base && citation !== id) ||
    (input !== base && input !== id)
  )
    throw Error("无法核实 arXiv 论文或指定版本");
  return {
    id,
    version,
    title,
    published,
    authors: fields.get("citation_author") ?? [],
  };
}
export async function metadata(input: string, signal: AbortSignal) {
  const id = parseID(input);
  return readMetadata(
    (await download("abs/" + id, maxAbstractBytes, signal)).toString(),
    id,
  );
}
export async function prepare(
  root: string,
  meta: Metadata,
  signal: AbortSignal,
  detail: (s: string) => void,
) {
  const official = join(root, "artifacts/official.pdf");
  const original = join(root, "original");
  const work = join(root, "workspace");
  mkdirSync(join(root, "task"), { recursive: true, mode: 0o700 });
  save(join(root, "metadata.json"), meta);
  if (!existsSync(official)) {
    detail("正在下载官方 PDF");
    const pdf = await download("pdf/" + meta.id, maxPdfBytes, signal);
    if (!pdf.subarray(0, 5).equals(Buffer.from("%PDF-")))
      throw Error("arXiv 未返回 PDF");
    atomic(official, pdf);
  }
  if (!existsSync(original)) {
    detail("正在下载 LaTeX 源码");
    const source = await download("src/" + meta.id, maxArchiveBytes, signal);
    detail("正在检查并解压源码");
    const temp = join(root, ".extract-" + crypto.randomUUID());
    try {
      await extractSource(source, temp);
      signal.throwIfAborted();
      renameSync(temp, original);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
  if (!existsSync(work)) {
    using temp = mkdtempDisposableSync(join(root, ".work-"));
    await cp(original, join(temp.path, "en"), { recursive: true });
    signal.throwIfAborted();
    save(join(temp.path, "glossary.json"), {});
    save(join(temp.path, "progress.json"), {
      entry: null,
      done: [],
      remaining: [],
      issues: [],
    });
    renameSync(temp.path, work);
  }
}
