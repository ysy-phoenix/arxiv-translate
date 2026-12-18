import { symlinkSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { agents, type Agent, uuidPattern } from "../model";

const credentials: Record<Agent, string[]> = {
  codex: ["CODEX_HOME", "OPENAI_API_KEY", "OPENAI_BASE_URL"],
  claude: [
    "CLAUDE_CONFIG_DIR",
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "CLAUDE_CODE_OAUTH_TOKEN",
  ],
  antigravity: [
    "GOOGLE_APPLICATION_CREDENTIALS",
    "GOOGLE_CLOUD_PROJECT",
    "GOOGLE_CLOUD_LOCATION",
    "GEMINI_API_KEY",
  ],
  grok: ["GROK_HOME", "XAI_API_KEY", "GROK_API_KEY"],
};

function absolutePaths(path = process.env.PATH ?? "") {
  return path.split(delimiter).filter(isAbsolute);
}
export function findAgents(path?: string) {
  const search = absolutePaths(path).join(delimiter);
  const available = new Map<Agent, string>();
  if (!search) return available;
  for (const { id, command } of agents) {
    const file = Bun.which(command, { PATH: search });
    if (file) available.set(id, file);
  }
  return available;
}

function cliEnv(agent: Agent, source: NodeJS.ProcessEnv) {
  const env: Record<string, string> = {
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    PATH: [dirname(process.execPath), ...absolutePaths(source.PATH ?? "")].join(
      delimiter,
    ),
  };
  for (const key of [
    "HOME",
    "USER",
    "LANG",
    "LC_ALL",
    "TMPDIR",
    "SHELL",
    "HTTPS_PROXY",
    "HTTP_PROXY",
    "NO_PROXY",
    ...credentials[agent],
  ]) {
    const value = source[key];
    if (value) env[key] = value;
  }
  return env;
}

export function agentEnv(
  agent: Agent,
  bin: string,
  source: NodeJS.ProcessEnv = process.env,
) {
  symlinkSync(resolve(import.meta.dir, "../cli/arxiv.ts"), join(bin, "arxiv"));
  const env = cliEnv(agent, source);
  env.PATH = bin + delimiter + env.PATH;
  return env;
}

export class GrokTrustRequired extends Error {
  constructor(readonly folder: string) {
    super("请先在本机终端确认 Grok Build 的目录信任");
  }
}

const grokSandbox = ["--sandbox", "workspace"];
const inspectTimeoutMs = 5000;

// The workspace sandbox protects Grok's trust file. Only the user can grant
// trust outside the translation session. Never expose the full configuration.
export async function checkGrokTrust(
  executable: string,
  cwd: string,
  signal: AbortSignal,
) {
  const proc = Bun.spawn([executable, ...grokSandbox, "inspect", "--json"], {
    cwd,
    env: cliEnv("grok", process.env),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: inspectTimeoutMs,
    signal,
  });
  const [code, config] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).json().catch(() => null),
  ]);
  signal.throwIfAborted();
  const failure =
    "无法检查 Grok Build 的目录信任，请在本机终端运行 grok inspect 检查配置";
  if (
    code !== 0 ||
    !config ||
    typeof config !== "object" ||
    !("projectTrusted" in config)
  )
    throw Error(failure);
  if (config.projectTrusted === true) return;
  const root = "projectRoot" in config ? config.projectRoot : null;
  if (
    config.projectTrusted !== false ||
    typeof root !== "string" ||
    !isAbsolute(root)
  )
    throw Error(failure);
  const folder = resolve(root);
  if (cwd !== folder && !cwd.startsWith(folder + sep)) throw Error(failure);
  throw new GrokTrustRequired(folder);
}

export function invocation(agent: Agent, prompt: string, resume?: string) {
  if (resume && !uuidPattern.test(resume)) throw Error("无效的会话 ID");
  switch (agent) {
    case "codex":
      return {
        args: [
          "--no-daemon",
          "-s",
          "workspace-write",
          "-a",
          "never",
          ...(resume ? ["resume", resume] : []),
          prompt,
        ],
      };
    case "antigravity":
      // agy --continue may select a conversation belonging to a different paper.
      return {
        args: [
          "--sandbox",
          "--settings",
          JSON.stringify({
            agentMode: "accept-edits",
            toolPermission: "proceed-in-sandbox",
            allowNonWorkspaceAccess: false,
          }),
          "-i",
          prompt,
        ],
      };
    case "claude":
    case "grok": {
      const session = resume ?? crypto.randomUUID();
      const options =
        agent === "grok"
          ? [
              ...grokSandbox,
              "--always-approve",
              "--disable-web-search",
              "--no-subagents",
            ]
          : [
              "--settings",
              JSON.stringify({
                sandbox: {
                  enabled: true,
                  autoAllowBashIfSandboxed: true,
                  allowUnsandboxedCommands: false,
                  failIfUnavailable: true,
                },
              }),
              "--permission-mode",
              "acceptEdits",
            ];
      return {
        session,
        args: [
          ...options,
          resume ? "--resume" : "--session-id",
          session,
          prompt,
        ],
      };
    }
  }
}
