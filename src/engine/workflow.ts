import {
  existsSync,
  mkdtempDisposableSync,
  renameSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import type { State, Metadata } from "../model";
import { atomic, regular, save, workspaceJson } from "../files";
import { compile, analyze, finalLog, preview } from "../compiler";
import { audit, fingerprint } from "./checks";
import { createHash } from "node:crypto";

function sha256(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

const checkpointChars = 160;
const compileErrorChars = 1600;
const maxReportedErrors = 8;
const minReviewChars = 3;
const reviewFields = [
  "coverage",
  "math",
  "figures",
  "references",
  "terminology",
  "layout",
];

export class Workflow {
  readonly work: string;
  private readonly zh: string;
  private readonly original: string;
  private readonly candidate: string;
  constructor(
    public root: string,
    public meta: Metadata,
    public state: State,
    public signal: AbortSignal,
  ) {
    this.work = join(root, "workspace");
    this.zh = join(this.work, "zh-CN");
    this.original = join(root, "original");
    this.candidate = join(root, "task/candidate.pdf");
  }
  update(change: Partial<State>) {
    this.signal.throwIfAborted();
    this.persist(change);
  }
  protected persist(change: Partial<State>) {
    Object.assign(this.state, change, { updatedAt: new Date().toISOString() });
    save(join(this.root, "task/state.json"), this.state);
  }

  async command([action, arg, entry, engine]: string[]) {
    this.signal.throwIfAborted();
    const { root, state, zh, original } = this;
    if (state.status === "Completed") throw Error("已完成");
    if (action === "status") return JSON.stringify(state);
    if (action === "checkpoint") {
      this.checkpoint();
      this.update({ detail: arg?.slice(0, checkpointChars) || "已保存进度" });
      return "进度已保存";
    }
    if (action === "translate") {
      if (!state.original) throw Error("请先尝试原文编译");
      if (!existsSync(zh)) {
        using temp = mkdtempDisposableSync(join(root, ".zh-"));
        await cp(original, temp.path, { recursive: true });
        this.signal.throwIfAborted();
        renameSync(temp.path, zh);
      }
      this.update({ status: "Translating", detail: "正在翻译 LaTeX 源码" });
      return "请编辑 zh-CN/ 副本，已有进度已保留";
    }

    if (
      action === "compile" &&
      (arg === "en" || arg === "zh-CN") &&
      entry &&
      engine
    )
      return this.build(arg, entry, engine);
    if (action === "validate") return this.validate();
    if (action === "finish" && arg && /\p{Script=Han}/u.test(arg))
      return this.finish(arg);
    throw Error("命令或参数无效，运行 arxiv --help 查看用法");
  }

  private checkpoint() {
    const { work, root } = this;
    const glossary = workspaceJson<Record<string, string>>(
      join(work, "glossary.json"),
    );
    const progress = workspaceJson<{
      done: string[];
      remaining: string[];
      issues: string[];
    }>(join(work, "progress.json"));
    if (
      !glossary ||
      Array.isArray(glossary) ||
      typeof glossary !== "object" ||
      ![progress.done, progress.remaining, progress.issues].every(
        (list) =>
          Array.isArray(list) &&
          list.every((item) => typeof item === "string" && item.trim()),
      )
    )
      throw Error("glossary.json 或 progress.json 格式无效");
    save(join(root, "task/glossary.json"), glossary);
    save(join(root, "task/progress.json"), progress);
    return { glossary, progress };
  }

  private async build(side: "en" | "zh-CN", entry: string, engine: string) {
    const { work, root, signal, candidate } = this;
    const english = side === "en";
    const src = join(work, side);
    const digest = fingerprint(src);
    this.update({
      status: english ? "Compiling Original" : "Compiling Translation",
      detail: engine + " · " + entry,
      ...(english
        ? { original: { entry, engine, ok: false } }
        : {
            translation: { entry, engine, digest, ok: false },
            validated: undefined,
          }),
    });
    const result = await compile(src, entry, engine, signal);
    signal.throwIfAborted();
    atomic(join(work, side + ".log"), result.log);
    atomic(join(root, "task", side + ".log"), result.log);
    if (result.code)
      throw Error(
        "编译失败，请检查 " +
          side +
          ".log" +
          (english ? "，可继续执行 arxiv translate" : "") +
          "\n" +
          result.log.slice(-compileErrorChars),
      );
    if (fingerprint(src) !== digest)
      throw Error("编译中源码发生变化，请重新编译");
    atomic(
      english ? join(root, "artifacts/original.pdf") : candidate,
      result.out,
    );
    this.update(
      english
        ? { original: { entry, engine, ok: true }, detail: "原文已编译" }
        : {
            translation: {
              entry,
              engine,
              digest,
              pdfDigest: sha256(result.out),
              ok: true,
            },
            detail: "译文已编译，等待质量检查",
          },
    );
    return "编译成功，日志 " + side + ".log";
  }

  private compiledTranslation() {
    const { state, candidate, zh } = this;
    const compiled = state.translation;
    if (
      !compiled?.ok ||
      !existsSync(candidate) ||
      compiled.digest !== fingerprint(zh)
    )
      throw Error("请先成功编译当前 zh-CN 副本");
    regular(candidate);
    if (compiled.pdfDigest !== sha256(readFileSync(candidate)))
      throw Error("候选 PDF 已被更改，请重新编译");

    return compiled;
  }

  private async validate() {
    const { work, root, original, zh, candidate, signal } = this;
    const compiled = this.compiledTranslation();
    this.update({
      status: "Validating",
      detail: "正在检查公式、引用、文字与 PDF 页面",
      validated: undefined,
    });
    const { glossary } = this.checkpoint();
    const pdf = await analyze(candidate, signal);
    const auditResult = audit(
      original,
      zh,
      pdf.body,
      finalLog(readFileSync(join(root, "task/zh-CN.log"), "utf8")),
      glossary,
    );
    const pages = [...new Set([1, Math.ceil(pdf.pages / 2), pdf.pages])];
    for (const page of pages)
      atomic(
        join(work, "page-" + page + ".png"),
        await preview(candidate, page, signal),
      );
    const report = { ...auditResult, pages: pdf.pages, previews: pages };
    atomic(join(work, "pdf.txt"), pdf.info + pdf.body);
    save(join(root, "task/validation.json"), report);
    save(join(work, "validation.json"), report);
    if (report.errors.length)
      throw Error(
        "检查未通过，详见 validation.json\n" +
          report.errors.slice(0, maxReportedErrors).join("\n"),
      );
    this.update({
      validated: compiled.digest,
      detail: "自动检查通过，等待版面和术语复核",
    });
    return JSON.stringify(report);
  }

  private async finish(title: string) {
    const { work, root, state, zh, candidate, signal } = this;
    const compiled = this.compiledTranslation();
    if (state.validated !== compiled.digest || !state.original)
      throw Error("需要先执行 arxiv validate");
    const { progress } = this.checkpoint();
    const review = workspaceJson<Record<string, string>>(
      join(work, "review.json"),
    );
    if (
      !progress.done.length ||
      progress.remaining.length !== 0 ||
      progress.issues.length !== 0 ||
      !reviewFields.every(
        (k) =>
          typeof review[k] === "string" &&
          review[k]!.trim().length >= minReviewChars,
      )
    )
      throw Error("请完成 progress.json 及 review.json 的六项复核");
    const official = join(root, "artifacts/official.pdf");
    regular(official);
    if ((await Bun.file(official).slice(0, 5).text()) !== "%PDF-")
      throw Error("官方 PDF 不完整");
    await analyze(candidate, signal);
    signal.throwIfAborted();
    using temp = mkdtempDisposableSync(join(root, ".publish-"));
    await cp(zh, temp.path, { recursive: true });
    signal.throwIfAborted();
    if (fingerprint(zh) !== compiled.digest) throw Error("最终源码已变化");
    if (fingerprint(temp.path) !== compiled.digest) throw Error("副本不一致");
    const output = readFileSync(candidate);
    if (sha256(output) !== compiled.pdfDigest) throw Error("最终 PDF 已变化");
    save(join(root, "task/review.json"), review);
    const dest = join(root, "zh-CN");
    if (existsSync(dest)) rmSync(dest, { recursive: true });
    renameSync(temp.path, dest);
    atomic(join(root, "artifacts/zh-CN.pdf"), output);
    this.meta.zhTitle = title;
    this.meta.translatedAt = new Date().toISOString();
    save(join(root, "metadata.json"), this.meta);
    this.update({ status: "Completed", detail: "译文与质量报告已保存" });
    return "已完成";
  }
}
