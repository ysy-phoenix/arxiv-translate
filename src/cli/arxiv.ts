#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { join } from "node:path";
import { sendCommand } from "../engine/requests";
import { message } from "../files";

const help = `在运行中的论文 workspace 内执行

  arxiv status
  arxiv checkpoint <进度说明>
  arxiv compile <en|zh-CN> <入口.tex> <pdflatex|xelatex|lualatex>
  arxiv translate
  arxiv validate
  arxiv finish <中文标题>`;

function workspace() {
  // Bun runs package scripts from the project root.
  const candidates = [
    process.cwd(),
    process.env.npm_config_local_prefix,
    process.env.INIT_CWD,
  ];
  const cwd = candidates.find(
    (dir) => dir && existsSync(join(dir, "progress.json")),
  );
  if (!cwd) throw Error("请在运行中的论文 workspace 内执行 arxiv");
  return cwd;
}

const args = Bun.argv.slice(2);
if (!args.length || ["-h", "--help", "help"].includes(args[0]!)) {
  console.log(help);
} else {
  try {
    const result = await sendCommand(workspace(), {
      args,
      session: process.env.CODEX_THREAD_ID,
    });
    console.log(result);
  } catch (error) {
    console.error(message(error));
    process.exitCode = 1;
  }
}
