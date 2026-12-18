import { appendFileSync, mkdtempDisposableSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ServerWebSocket } from "bun";
import { prepare } from "../engine/download";
import { clearRequests, processNextRequest } from "../engine/requests";
import { Workflow } from "../engine/workflow";
import { atomic, message } from "../files";
import { type Metadata, type State, agentName } from "../model";
import { agentEnv, invocation } from "./agents";

const replayBytes = 1024 ** 2;
const stopGraceMs = 2000;
const finishGraceMs = 1500;
const requestPollMs = 240;

type Socket = ServerWebSocket<{ id: string }>;
const now = () => new Date().toISOString();
export const idle = (s: State) =>
  ["Failed", "Completed", "Interrupted"].includes(s.status);

type Size = { cols: number; rows: number };
export function terminalSize(sizes: Iterable<Size | undefined>): Size {
  let cols = Infinity,
    rows = Infinity;
  for (const size of sizes) {
    if (!size) continue;
    cols = Math.min(cols, size.cols);
    rows = Math.min(rows, size.rows);
  }
  return cols === Infinity ? { cols: 80, rows: 24 } : { cols, rows };
}

// Store the most recent output without shifting an array for each PTY write.
export class ReplayBuffer {
  private readonly bytes: Buffer;
  private offset = 0;
  private length = 0;

  constructor(capacity = replayBytes) {
    this.bytes = Buffer.alloc(capacity);
  }

  append(data: Uint8Array) {
    const capacity = this.bytes.length;
    const chunk = data.length > capacity ? data.subarray(-capacity) : data;
    const first = Math.min(chunk.length, capacity - this.offset);
    this.bytes.set(chunk.subarray(0, first), this.offset);
    if (first < chunk.length) this.bytes.set(chunk.subarray(first));
    this.offset = (this.offset + chunk.length) % capacity;
    this.length = Math.min(capacity, this.length + chunk.length);
  }

  snapshot() {
    if (this.length < this.bytes.length)
      return this.bytes.subarray(0, this.length);
    return Buffer.concat([
      this.bytes.subarray(this.offset),
      this.bytes.subarray(0, this.offset),
    ]);
  }
}

export class Job extends Workflow {
  clients = new Map<Socket, Size | undefined>();
  private readonly history = new ReplayBuffer();
  proc?: Bun.Subprocess;
  private stopping = false;
  done?: Promise<void>;
  constructor(
    root: string,
    meta: Metadata,
    state: State,
    private controller: AbortController,
    private executable: string,
  ) {
    super(root, meta, state, controller.signal);
  }
  private event(text: string) {
    appendFileSync(
      join(this.root, "task/terminal.log"),
      now() + " " + text + "\n",
      { mode: 0o600 },
    );
  }
  connect(ws: Socket) {
    this.clients.set(ws, undefined);
    const replay = this.history.snapshot();
    if (replay.length) ws.sendBinary(replay);
    ws.send(JSON.stringify({ ready: !!this.proc }));
  }
  resize(ws: Socket, size: Size) {
    if (!this.clients.has(ws)) return;
    this.clients.set(ws, size);
    this.fit();
  }
  disconnect(ws: Socket) {
    if (this.clients.delete(ws)) this.fit();
  }
  private fit() {
    const term = this.proc?.terminal;
    if (!term || term.closed || !this.clients.size) return;
    const { cols, rows } = terminalSize(this.clients.values());
    term.resize(cols, rows);
  }
  private output(data: Uint8Array) {
    this.history.append(data);
    for (const client of this.clients.keys()) client.sendBinary(data);
  }
  private stopProcess() {
    if (this.stopping) return;
    const proc = this.proc;
    if (!proc || proc.exitCode !== null) return;
    this.stopping = true;
    proc.kill("SIGTERM");
    setTimeout(() => {
      if (proc.exitCode === null) proc.kill("SIGKILL");
    }, stopGraceMs).unref();
  }
  async cancel() {
    this.controller.abort();
    this.stopProcess();
    await this.done;
  }
  private markStopped(status: "Interrupted" | "Failed", detail: string) {
    if (idle(this.state)) return;
    if (this.signal.aborted) {
      status = "Interrupted";
      detail = "任务已中断，可从已保存的进度继续";
    }
    this.persist({ previous: this.state.status, status, detail });
  }
  private prepareWorkspace() {
    clearRequests(this.work);
    atomic(
      join(this.work, "arxiv-translate.md"),
      readFileSync(
        resolve(
          import.meta.dir,
          "../../.agents/skills/arxiv-translate/SKILL.md",
        ),
      ),
    );
  }
  private launch(bin: string) {
    const agent = this.state.agent;

    this.update({
      status: "Inspecting",
      detail: agentName(agent) + " 正在检查源码和翻译进度",
    });
    this.prepareWorkspace();
    const prompt = `请先阅读当前目录的 arxiv-translate.md，执行 arxiv status，核对磁盘上的进度与源码，再完成 ${this.meta.id} 的翻译和复核。`;
    const { args, session } = invocation(
      agent,
      prompt,
      this.state.sessions?.[agent],
    );
    const proc = Bun.spawn([this.executable, ...args], {
      cwd: this.work,
      env: agentEnv(agent, bin),
      terminal: {
        ...terminalSize(this.clients.values()),
        name: "xterm-256color",
        data: (_, data) => this.output(data),
      },
    });
    this.proc = proc;
    this.event("PTY started " + proc.pid);
    for (const ws of this.clients.keys())
      ws.send(JSON.stringify({ ready: true }));
    return { proc, session };
  }
  async run() {
    try {
      await prepare(this.root, this.meta, this.signal, (detail) =>
        this.update({ detail }),
      );
      this.signal.throwIfAborted();
      using bin = mkdtempDisposableSync(join(this.root, "task/cli-"));
      const { proc, session } = this.launch(bin.path);
      while (
        proc.exitCode === null &&
        !proc.signalCode &&
        !this.signal.aborted
      ) {
        await processNextRequest(this, session);
        if (this.state.status === "Completed") {
          await Bun.sleep(finishGraceMs);
          this.stopProcess();
          break;
        }
        await Bun.sleep(requestPollMs);
      }
      const code = await proc.exited;
      this.event("PTY exited " + code);
      this.markStopped(
        code === 0 ? "Interrupted" : "Failed",
        `${agentName(this.state.agent)} 已退出 (${code})，可继续上次进度`,
      );
    } catch (e) {
      this.markStopped("Failed", message(e));
    } finally {
      this.stopProcess();
      await this.proc?.exited;
      this.proc?.terminal?.close();
      for (const ws of this.clients.keys()) ws.close(1000, "ended");
      this.clients.clear();
    }
  }
}
