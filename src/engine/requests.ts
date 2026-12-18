import { existsSync, readdirSync, rmSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { directory, json, message, save, workspaceJson } from "../files";
import { uuidPattern } from "../model";
import type { Workflow } from "./workflow";

type CommandRequest = { args: string[]; session?: string };
type CommandResponse = { ok: boolean; text: string };

const requestPrefix = ".request-";
const responsePrefix = ".response-";
const timeoutMs = 300_000;
const responsePollMs = 180;
const argumentLengthLimit = 1200;
const errorDetailChars = 220;

function matches(file: string, prefix: string) {
  return file.startsWith(prefix) && uuidPattern.test(file.slice(prefix.length));
}

// Both sides can access the sandbox workspace, even when networking is disabled.
export async function sendCommand(work: string, command: CommandRequest) {
  const id = crypto.randomUUID();
  const request = join(work, requestPrefix + id);
  const response = join(work, responsePrefix + id);
  const deadline = Date.now() + timeoutMs;
  save(request, command);
  try {
    while (!existsSync(response)) {
      if (Date.now() > deadline) throw Error("任务服务未响应");
      await Bun.sleep(responsePollMs);
    }
    const { ok, text } = json<CommandResponse>(response);
    if (!ok) throw Error(text);
    return text;
  } finally {
    rmSync(request, { force: true });
    rmSync(response, { force: true });
  }
}

export function clearRequests(work: string) {
  for (const file of readdirSync(directory(work))) {
    if (matches(file, requestPrefix) || matches(file, responsePrefix))
      rmSync(join(work, file), { force: true });
  }
}

function recordSession(workflow: Workflow, id?: string) {
  const { agent, sessions } = workflow.state;
  if (!id || sessions?.[agent] === id) return;
  if (sessions?.[agent] || typeof id !== "string" || !uuidPattern.test(id))
    throw Error("任务会话不匹配");
  workflow.update({ sessions: { ...sessions, [agent]: id } });
}

// Process one command at a time. Only the backend owns task state and artifacts.
export async function processNextRequest(
  workflow: Workflow,
  assignedSession?: string,
) {
  const work = directory(workflow.work);
  const file = readdirSync(work).find((name) => matches(name, requestPrefix));
  if (!file) return;
  const request = join(work, file);
  const response = join(
    work,
    responsePrefix + file.slice(requestPrefix.length),
  );
  let reply: CommandResponse;
  try {
    const { args, session } = workspaceJson<CommandRequest>(request);
    unlinkSync(request);
    if (
      !Array.isArray(args) ||
      !args.every(
        (arg) => typeof arg === "string" && arg.length < argumentLengthLimit,
      )
    )
      throw Error("参数无效");

    recordSession(
      workflow,
      workflow.state.agent === "codex" ? session : assignedSession,
    );
    reply = { ok: true, text: await workflow.command(args) };
  } catch (error) {
    rmSync(request, { force: true });
    if (workflow.signal.aborted) return;
    const text = message(error);
    if (workflow.state.status !== "Completed")
      workflow.update({ detail: text.slice(0, errorDetailChars) });
    reply = { ok: false, text };
  }
  save(response, reply);
}
