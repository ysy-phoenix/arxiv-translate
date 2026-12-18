import { expect, test } from "bun:test";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { processNextRequest, sendCommand } from "../src/engine/requests";
import { Workflow } from "../src/engine/workflow";
import { isAgent, uuidPattern } from "../src/model";
import { agentEnv, findAgents, invocation } from "../src/server/agents";
import { ReplayBuffer, terminalSize } from "../src/server/job";
import { metadata, taskState, tempDirectory } from "./fixtures";

test("isolate CLI executables and credentials by tool", () => {
  using dir = tempDirectory();
  const root = dir.path;
  for (const name of ["codex", "agy", "claude", "grok", "arbitrary"])
    writeFileSync(join(root, name), "", { mode: 0o755 });
  chmodSync(join(root, "claude"), 0o644);
  expect([...findAgents(".:" + root)]).toEqual([
    ["codex", join(root, "codex")],
    ["antigravity", join(root, "agy")],
    ["grok", join(root, "grok")],
  ]);
  expect(findAgents(".::bin").size).toBe(0);
  for (const id of [null, "agy", "/tmp/claude", "grok --trust", "__proto__"])
    expect(isAgent(id)).toBe(false);
  const env = agentEnv("grok", root, {
    GROK_API_KEY: "for-grok",
    OPENAI_API_KEY: "for-codex",
    ANTHROPIC_API_KEY: "for-claude",
    CODEX_THREAD_ID: crypto.randomUUID(),
  });
  expect(env.GROK_API_KEY).toBe("for-grok");
  for (const key of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "CODEX_THREAD_ID"])
    expect(env[key]).toBeUndefined();
});

test("new and resumed sessions keep workspace restrictions", () => {
  const prompt = "阅读 arxiv-translate.md";
  for (const id of [undefined, crypto.randomUUID()]) {
    const codex = invocation("codex", prompt, id).args;
    expect(codex).toEqual([
      ..."--no-daemon -s workspace-write -a never".split(" "),
      ...(id ? ["resume", id] : []),
      prompt,
    ]);

    const agy = invocation("antigravity", prompt, id).args;
    expect(agy.slice(0, 2)).toEqual(["--sandbox", "--settings"]);
    expect(JSON.parse(agy[2]!)).toEqual({
      agentMode: "accept-edits",
      toolPermission: "proceed-in-sandbox",
      allowNonWorkspaceAccess: false,
    });
    expect(agy.slice(3)).toEqual(["-i", prompt]);

    const claude = invocation("claude", prompt, id);
    const grok = invocation("grok", prompt, id);
    for (const { args, session } of [claude, grok]) {
      expect(session).toMatch(uuidPattern);
      expect(args.slice(-3)).toEqual([
        id ? "--resume" : "--session-id",
        id ?? session!,
        prompt,
      ]);
    }
    expect(claude.args[0]).toBe("--settings");
    expect(JSON.parse(claude.args[1]!).sandbox).toEqual({
      enabled: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      failIfUnavailable: true,
    });
    expect(claude.args.slice(2, -3)).toEqual([
      "--permission-mode",
      "acceptEdits",
    ]);
    expect(grok.args.slice(0, -3)).toEqual([
      "--sandbox",
      "workspace",
      "--always-approve",
      "--disable-web-search",
      "--no-subagents",
    ]);
  }
  expect(() => invocation("grok", prompt, "--help")).toThrow("无效的会话 ID");
});

test("terminal fits the narrowest connected client, ignoring pending clients", () => {
  expect(terminalSize([])).toEqual({ cols: 80, rows: 24 });
  const large = { cols: 150, rows: 30 };
  const small = { cols: 97, rows: 45 };
  expect(terminalSize([large, undefined, small])).toEqual({
    cols: 97,
    rows: 30,
  });
});

test("workspace requests preserve per-agent sessions and reject mismatches", async () => {
  using dir = tempDirectory();
  const codex = crypto.randomUUID();
  const grok = crypto.randomUUID();
  const job = new Workflow(
    dir.path,
    metadata(),
    {
      ...taskState(),
      agent: "grok",
      sessions: { codex },
    },
    new AbortController().signal,
  );
  async function status(session: string) {
    const result = sendCommand(job.work, { args: ["status"], session: codex });
    await processNextRequest(job, session);
    return result;
  }
  expect(JSON.parse(await status(grok)).sessions).toEqual({ codex, grok });
  await expect(status(crypto.randomUUID())).rejects.toThrow("任务会话不匹配");
  expect(job.state.sessions).toEqual({ codex, grok });
});

test("terminal replay retains the latest bytes across wrap and oversized writes", () => {
  const history = new ReplayBuffer(5);
  for (const [chunk, expected] of [
    ["abcde", "abcde"],
    ["fg", "cdefg"],
    ["hijklmn", "jklmn"],
  ] as const) {
    history.append(Buffer.from(chunk));
    expect(history.snapshot().toString()).toBe(expected);
  }
});
