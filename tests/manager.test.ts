import { test, expect } from "bun:test";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { atomic, json, save } from "../src/files";
import type { Reading } from "../src/model";
import { serverAddress } from "../src/server/address";
import { GrokTrustRequired } from "../src/server/agents";
import type { Job } from "../src/server/job";
import { Manager } from "../src/server/manager";
import { metadata, taskState, tempDirectory } from "./fixtures";

function seedLibrary(data: string, id = metadata().id) {
  const paper = { ...metadata(), id };
  const root = join(data, paper.id);
  save(join(root, "metadata.json"), paper);
  save(join(root, "task/state.json"), taskState());
  return { id: paper.id, root };
}

test("recover interrupted work, preserve reading positions and scope deletes", async () => {
  using dir = tempDirectory();
  const { id } = seedLibrary(dir.path);
  const manager = new Manager(dir.path);
  expect(manager.list()[0]?.state).toMatchObject({
    status: "Interrupted",
    previous: "Inspecting",
  });
  expect(await manager.start(id, "create")).toEqual({ id, duplicate: true });
  expect(manager.jobs.size).toBe(0);

  const position: Reading = {
    official: 0.54,
    "zh-CN": 0.67,
    sync: false,
    mode: "both",
  };
  manager.savePosition(id, position);
  expect(() =>
    manager.savePosition(id, { official: 0.9, original: 2 }),
  ).toThrow("无效阅读位置");
  expect(manager.list()[0]?.reading).toEqual(position);
  expect(new Manager(dir.path).list()[0]?.reading).toEqual(position);

  expect(() => manager.remove("../")).toThrow("需要完整版本号");
  manager.remove(id);
  expect(new Manager(dir.path).list()).toHaveLength(0);
});

test("a local CLI checkpoints, resumes its own session and releases the job", async () => {
  using dir = tempDirectory();
  const { id, root } = seedLibrary(dir.path);
  const thread = crypto.randomUUID();
  atomic(join(root, "artifacts/official.pdf"), "%PDF-");
  atomic(join(root, "original/main.tex"), "test");
  // The second invocation must receive the session saved by the first.
  writeFileSync(
    join(dir.path, "codex"),
    `#!/bin/sh
if [ -e resumed ]; then
  case "$*" in *"resume ${thread}"*) ;; *) exit 1 ;; esac
fi
: > resumed
export CODEX_THREAD_ID=${thread}
echo '{"done":["Intro"],"remaining":["Results"],"issues":[]}' > progress.json
arxiv checkpoint "已保存"
`,
    { mode: 0o755 },
  );

  const manager = new Manager(dir.path);
  const previous = process.env.PATH;
  try {
    process.env.PATH = dir.path;
    for (let i = 0; i < 2; i++) {
      await manager.start(id, "resume", "codex");
      const job = manager.jobs.get(id)!;
      await expect(manager.start(id, "resume")).rejects.toThrow("已有任务");
      await job.done;
      expect(manager.jobs.size).toBe(0);
      expect(manager.list()[0]?.state).toMatchObject({
        status: "Interrupted",
        sessions: { codex: thread },
      });
    }
    expect(json(join(root, "task/progress.json"))).toMatchObject({
      done: ["Intro"],
      remaining: ["Results"],
    });
    expect(
      readdirSync(join(root, "task")).some((name) => name.startsWith("cli-")),
    ).toBe(false);
  } finally {
    process.env.PATH = previous;
    await manager.shutdown();
  }
}, 10_000);

test("port overrides apply to HTTP and WebSocket origins", () => {
  expect(serverAddress([], "4401").origin).toBe("http://127.0.0.1:4401");
  for (const args of [["4402"], ["--port", "4402"], ["--port=4402"]])
    expect(serverAddress(args, "4401").host).toBe("127.0.0.1:4402");
  for (const args of [["0"], ["65536"], ["1.5"], ["--port"], ["80", "81"]])
    expect(() => serverAddress(args)).toThrow();
});

function mockGrok(bin: string, config: unknown) {
  writeFileSync(
    join(bin, "grok"),
    `#!/bin/sh
if [ "$*" = "--sandbox workspace inspect --json" ]; then
  echo '${JSON.stringify(config)}'
  exit 0
fi
exec /bin/sleep 30
`,
    { mode: 0o755 },
  );
}

test("Grok checks trust before replacing a draft and fails closed on invalid output", async () => {
  using dir = tempDirectory();
  const { id, root } = seedLibrary(dir.path);
  const work = join(root, "workspace");
  save(join(work, "progress.json"), { done: ["Intro"] });
  const manager = new Manager(dir.path);
  const previous = process.env.PATH;
  try {
    process.env.PATH = dir.path;
    mockGrok(dir.path, { projectRoot: work + "/", projectTrusted: false });
    await expect(manager.start(id, "restart", "grok")).rejects.toMatchObject({
      folder: work,
    });
    mockGrok(dir.path, { projectTrusted: "false" });
    await expect(manager.start(id, "restart", "grok")).rejects.toThrow(
      "无法检查",
    );
    expect(manager.jobs.size).toBe(0);
    expect(json(join(work, "progress.json"))).toEqual({ done: ["Intro"] });
    expect(readdirSync(join(root, "task"))).toEqual(["state.json"]);
  } finally {
    process.env.PATH = previous;
    await manager.shutdown();
  }
});

test("parallel papers have independent terminals, cancellation and shutdown", async () => {
  using dir = tempDirectory();
  const a = seedLibrary(dir.path);
  const b = seedLibrary(dir.path, "2104.01235v3");
  for (const { root } of [a, b]) {
    atomic(join(root, "artifacts/official.pdf"), "%PDF-");
    atomic(join(root, "original/main.tex"), "test");
  }
  writeFileSync(join(dir.path, "codex"), "#!/bin/sh\nexec /bin/sleep 30\n", {
    mode: 0o755,
  });
  const manager = new Manager(dir.path);
  const previous = process.env.PATH;
  try {
    process.env.PATH = dir.path;
    await Promise.all([a, b].map(({ id }) => manager.start(id, "resume")));
    const first = manager.jobs.get(a.id)!;
    const second = manager.jobs.get(b.id)!;
    await waitForTerminal(first);
    await waitForTerminal(second);
    expect(first.proc!.pid).not.toBe(second.proc!.pid);
    expect(await manager.start(a.id, "create")).toEqual({
      id: a.id,
      duplicate: true,
    });
    await expect(manager.start(b.id, "restart")).rejects.toThrow("已有任务");
    expect(() => manager.remove(b.id)).toThrow("请先停止");
    mockGrok(dir.path, { projectRoot: dir.path, projectTrusted: false });
    await expect(manager.start(a.id, "switch", "grok")).rejects.toBeInstanceOf(
      GrokTrustRequired,
    );
    expect(manager.jobs.get(a.id)).toBe(first);
    expect(first.signal.aborted).toBe(false);
    mockGrok(dir.path, { projectRoot: dir.path, projectTrusted: true });
    await manager.start(a.id, "switch", "grok");
    expect(manager.jobs.get(a.id)?.state.agent).toBe("grok");
    expect(first.signal.aborted).toBe(true);
    await manager.cancel(a.id);
    manager.remove(a.id);
    expect(manager.jobs.get(b.id)).toBe(second);
    expect(second.proc!.terminal?.closed).toBe(false);
    expect(second.signal.aborted).toBe(false);
  } finally {
    process.env.PATH = previous;
    await manager.shutdown();
  }
  expect(manager.jobs.size).toBe(0);
  expect(manager.list()[0]?.state.status).toBe("Interrupted");
}, 10_000);

async function waitForTerminal(job: Job) {
  const deadline = Date.now() + 3000;
  while (!job.proc && Date.now() < deadline) await Bun.sleep(10);
  expect(job.proc?.terminal?.closed).toBe(false);
}
