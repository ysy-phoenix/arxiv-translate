import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { analyze, checkEntry } from "../src/compiler";
import { Workflow } from "../src/engine/workflow";
import { atomic, save } from "../src/files";
import { metadata, taskState, tempDirectory } from "./fixtures";

test("TeX entry must be a relative file and use an allowed engine", () => {
  expect(checkEntry("src/paper-1.tex", "xelatex")).toBe("-xelatex");
  for (const name of [
    "../x.tex",
    "/main.tex",
    "-shell-escape.tex",
    "a;ls.tex",
    "paper.tex\n",
  ])
    expect(() => checkEntry(name, "pdflatex")).toThrow("非法 TeX 入口");
  expect(() => checkEntry("a.tex", "constructor")).toThrow("不支持的编译引擎");
});

const dockerTest = test.skipIf(!process.env.TEST_DOCKER);
const original = `\\documentclass{article}
\\begin{document}Energy $E=mc^2$\\end{document}`;

function workflow(root: string) {
  const job = new Workflow(
    root,
    metadata(),
    taskState(),
    new AbortController().signal,
  );
  atomic(join(root, "original/main.tex"), original);
  atomic(join(job.work, "en/main.tex"), original);
  return job;
}

dockerTest(
  "English build failure preserves the pristine source and existing edits",
  async () => {
    using dir = tempDirectory();
    const job = workflow(dir.path);
    atomic(
      join(job.work, "en/main.tex"),
      `\\documentclass{nonexistent-template}`,
    );
    await expect(
      job.command(["compile", "en", "main.tex", "pdflatex"]),
    ).rejects.toThrow("编译失败");

    const draft = join(job.work, "zh-CN/main.tex");
    await job.command(["translate"]);
    expect(readFileSync(draft, "utf8")).toBe(original);
    atomic(draft, "已翻译");
    await job.command(["translate"]);
    expect(readFileSync(draft, "utf8")).toBe("已翻译");
  },
  60_000,
);

dockerTest(
  "publish only the reviewed source and PDF that passed validation",
  async () => {
    using dir = tempDirectory();
    const job = workflow(dir.path);
    const finish = () => job.command(["finish", "能量"]);
    const draft = join(job.work, "zh-CN/main.tex");
    const review = join(job.work, "review.json");
    const candidate = join(dir.path, "task/candidate.pdf");
    const published = join(dir.path, "artifacts/zh-CN.pdf");

    atomic(join(job.work, "en/.latexmkrc"), 'die "untrusted";');
    await job.command(["compile", "en", "main.tex", "pdflatex"]);
    const english = join(dir.path, "artifacts/original.pdf");
    expect((await analyze(english)).body).toContain("Energy");
    atomic(join(dir.path, "artifacts/official.pdf"), readFileSync(english));

    await job.command(["translate"]);
    const translated = `\\documentclass{article}
\\usepackage{xeCJK}\\setCJKmainfont{Noto Serif CJK SC}
\\begin{document}能量守恒与质能方程。这是一份中文排版验证文档。 $E=mc^2$\\end{document}`;
    atomic(draft, translated);
    save(join(job.work, "glossary.json"), { Energy: "能量" });
    save(join(job.work, "progress.json"), {
      done: ["main"],
      remaining: [],
      issues: [],
    });
    await job.command(["compile", "zh-CN", "main.tex", "xelatex"]);
    await expect(finish()).rejects.toThrow("arxiv validate");
    await job.command(["validate"]);
    expect(readFileSync(join(job.work, "pdf.txt"), "utf8")).toContain(
      "能量守恒",
    );
    expect(
      readFileSync(join(job.work, "page-1.png")).toString("ascii", 1, 4),
    ).toBe("PNG");

    save(review, { coverage: "标题及全文" });
    await expect(finish()).rejects.toThrow("六项复核");
    save(review, {
      coverage: "标题及全文",
      math: "质能公式",
      figures: "无图表",
      references: "无引用",
      terminology: "能量一致",
      layout: "一页预览",
    });
    atomic(draft, translated + "%");
    await expect(finish()).rejects.toThrow("当前 zh-CN 副本");
    atomic(draft, translated);
    const bytes = readFileSync(candidate);
    atomic(candidate, Buffer.from("%PDF-1.7"));
    await expect(finish()).rejects.toThrow("候选 PDF");
    expect(await Bun.file(published).exists()).toBe(false);

    atomic(candidate, bytes);
    await finish();
    expect(job.state.status).toBe("Completed");
    expect(readFileSync(published)).toEqual(bytes);
    expect(readFileSync(join(dir.path, "zh-CN/main.tex"), "utf8")).toBe(
      translated,
    );
    expect(readFileSync(join(dir.path, "original/main.tex"), "utf8")).toBe(
      original,
    );
  },
  90_000,
);
