import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { basename, join } from "node:path";
import { metadata } from "../engine/download";
import { directory, json, save } from "../files";
import {
  type Metadata,
  type Agent,
  type LaunchMode,
  type State,
  type Paper,
  type Reading,
  agentName,
  sides,
  idPattern,
  parseID,
} from "../model";
import { checkGrokTrust, findAgents } from "./agents";
import { Job, idle } from "./job";

function paperMetadata({
  id,
  version,
  title,
  authors,
  published,
  zhTitle,
  translatedAt,
}: Metadata): Metadata {
  return { id, version, title, authors, published, zhTitle, translatedAt };
}

function backupDraft(root: string, state: State) {
  const backup = join(root, "task", "backup-" + Date.now());
  mkdirSync(backup);
  save(join(backup, "state.json"), state);
  for (const f of [
    "workspace",
    "task/glossary.json",
    "task/progress.json",
    "task/validation.json",
    "task/review.json",
    "task/candidate.pdf",
  ]) {
    if (existsSync(join(root, f)))
      renameSync(join(root, f), join(backup, basename(f)));
  }
}

export class Manager {
  readonly jobs = new Map<string, Job>();
  private readonly pending = new Map<string, AbortController>();
  private closing = false;
  private readonly papers = new Map<string, Paper>();

  constructor(public readonly data: string) {
    mkdirSync(data, { recursive: true, mode: 0o700 });
    directory(data);
    for (const id of readdirSync(data)) {
      if (!idPattern.test(id) || !id.includes("v")) continue;
      try {
        const root = this.path(id);
        const meta = json<Metadata>(join(root, "metadata.json"));
        if (meta.id !== id) continue;
        const stateFile = join(root, "task/state.json");
        const state = json<State>(stateFile);
        const record = join(root, "reading.json");
        const reading = existsSync(record) ? json<Reading>(record) : {};
        if (!idle(state)) {
          state.previous = state.status;
          state.status = "Interrupted";
          state.detail = "上次服务已退出，可继续翻译";
          state.updatedAt = new Date().toISOString();
          save(stateFile, state);
        }
        this.indexPaper(root, meta, state, reading);
      } catch {
        console.warn("无法读取论文目录", id);
      }
    }
  }
  private indexPaper(
    root: string,
    meta: Metadata,
    state: State,
    reading: Reading,
  ) {
    const has = (name: string) =>
      existsSync(join(root, "artifacts", name + ".pdf"));
    this.papers.set(meta.id, {
      ...meta,
      state,
      official: has("official"),
      translation: has("zh-CN"),
      local: has("original"),
      reading,
    });
  }
  private refreshJob(job: Job) {
    const reading = this.papers.get(job.meta.id)?.reading ?? {};
    this.indexPaper(job.root, job.meta, job.state, reading);
  }
  list(): Paper[] {
    for (const job of this.jobs.values()) this.refreshJob(job);
    return [...this.papers.values()];
  }
  path(id: string) {
    if (!idPattern.test(id) || !id.includes("v")) throw Error("需要完整版本号");
    const root = join(this.data, id);
    if (existsSync(root)) directory(root);
    return root;
  }
  savePosition(id: string, input: unknown) {
    const paper = this.papers.get(id);
    if (!paper || !input || typeof input !== "object" || Array.isArray(input))
      throw Error("无效阅读记录");
    const reading = { ...paper.reading };
    for (const [field, value] of Object.entries(input)) {
      const side = sides.find((s) => s === field);
      if (side && typeof value === "number" && value >= 0 && value <= 1)
        reading[side] = value;
      else if (field === "sync" && typeof value === "boolean")
        reading.sync = value;
      else if (
        field === "mode" &&
        ["original", "translation", "both"].includes(value)
      )
        reading.mode = value;
      else throw Error("无效阅读位置");
    }
    if (
      reading.mode === paper.reading.mode &&
      reading.sync === paper.reading.sync &&
      sides.every((side) => paper.reading[side] === reading[side])
    )
      return;
    save(join(this.path(id), "reading.json"), reading);
    paper.reading = reading;
  }
  async start(input: string, mode: LaunchMode, selected?: Agent) {
    if (this.closing) throw Error("服务正在关闭");
    const parsed = parseID(input);
    if (this.pending.has(parsed)) throw Error("该论文正在启动或切换工具");
    const controller = new AbortController();
    let claimed = parsed;
    this.pending.set(parsed, controller);
    try {
      const available = findAgents();
      const running = this.jobs.get(parsed);
      if (mode === "switch") {
        if (!running || idle(running.state)) throw Error("当前任务已结束");
        if (!selected || !available.has(selected))
          throw Error("目标 CLI 不可用，原任务保持运行");
        if (selected === running.state.agent)
          return { id: parsed, duplicate: true };
      }
      const meta =
        this.papers.get(parsed) ?? (await metadata(parsed, controller.signal));
      controller.signal.throwIfAborted();

      // A bare ID and a versioned ID can resolve to the same workspace.
      const { id } = meta;
      if (id !== parsed) {
        if (this.pending.has(id)) throw Error("该论文正在启动或切换工具");
        this.pending.set(id, controller);
        claimed = id;
      }
      let old = this.papers.get(id);
      if (
        old &&
        (mode === "create" ||
          (mode === "resume" && old.state.status === "Completed"))
      )
        return { id, duplicate: true };
      if (mode !== "switch" && this.jobs.has(id))
        throw Error("该版本已有任务正在运行");

      const agent =
        selected ?? old?.state.agent ?? available.keys().next().value;
      if (!agent) throw Error("未检测到可用的翻译 CLI");
      const executable = available.get(agent);
      if (!executable) throw Error("未在 PATH 中找到 " + agentName(agent));
      const root = this.path(id);
      // Resolve trust before stopping another CLI or moving an existing draft.
      if (agent === "grok") {
        const work = join(root, "workspace");
        const cwd = existsSync(work) ? directory(work) : this.data;
        await checkGrokTrust(executable, cwd, controller.signal);
        controller.signal.throwIfAborted();
      }
      if (mode === "switch" && running) {
        if (this.jobs.get(id) !== running || idle(running.state))
          throw Error("当前任务已结束");
        await running.cancel();
        controller.signal.throwIfAborted();
        old = this.papers.get(id);
      }
      if (old && mode === "restart") backupDraft(root, old.state);
      const job = new Job(
        root,
        paperMetadata(old ?? meta),
        {
          ...(mode === "resume" || mode === "switch" ? old?.state : {}),
          agent,
          status: "Downloading",
          detail: "正在准备论文",
          updatedAt: new Date().toISOString(),
        },
        controller,
        executable,
      );
      job.update({});
      this.jobs.set(id, job);
      job.done = job.run().finally(() => {
        this.jobs.delete(id);
        this.refreshJob(job);
      });
      this.refreshJob(job);
      return { id, duplicate: false };
    } finally {
      this.pending.delete(parsed);
      if (claimed !== parsed) this.pending.delete(claimed);
    }
  }
  async cancel(id: string) {
    const job = this.jobs.get(id);
    if (!job) throw Error("当前任务已结束");
    this.pending.get(id)?.abort();
    await job.cancel();
  }
  async shutdown() {
    this.closing = true;
    for (const controller of this.pending.values()) controller.abort();
    await Promise.all(Array.from(this.jobs.values(), (job) => job.cancel()));
  }
  remove(id: string) {
    if (this.jobs.has(id) || this.pending.has(id))
      throw Error("请先停止运行中的任务");
    const root = this.path(id);
    if (!existsSync(join(root, "metadata.json"))) throw Error("找不到论文");
    rmSync(root, { recursive: true });
    this.papers.delete(id);
  }
}
