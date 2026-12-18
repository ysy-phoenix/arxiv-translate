export const agents = [
  { id: "codex", name: "Codex CLI", command: "codex" },
  { id: "claude", name: "Claude Code", command: "claude" },
  { id: "antigravity", name: "Antigravity", command: "agy" },
  { id: "grok", name: "Grok Build", command: "grok" },
] as const;
export type Agent = (typeof agents)[number]["id"];
const launchModes = ["create", "resume", "restart", "switch"] as const;
export type LaunchMode = (typeof launchModes)[number];
export function isLaunchMode(value: unknown): value is LaunchMode {
  return launchModes.some((mode) => mode === value);
}
export function isAgent(value: unknown): value is Agent {
  return agents.some(({ id }) => id === value);
}
export function agentName(id: Agent) {
  return agents.find((agent) => agent.id === id)!.name;
}

export const uuidPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export const terminalLimits = {
  minCols: 10,
  maxCols: 500,
  minRows: 4,
  maxRows: 250,
} as const;

export const stages = [
  "Downloading",
  "Inspecting",
  "Compiling Original",
  "Translating",
  "Compiling Translation",
  "Validating",
  "Completed",
] as const;
export type Stage = (typeof stages)[number] | "Interrupted" | "Failed";
export type Metadata = {
  id: string;
  version: number;
  title: string;
  authors: string[];
  published: string;
  zhTitle?: string;
  translatedAt?: string;
};
export type State = {
  status: Stage;
  detail: string;
  updatedAt: string;
  agent: Agent;
  sessions?: Partial<Record<Agent, string>>;
  previous?: Stage;
  original?: { entry: string; engine: string; ok: boolean };
  translation?: {
    entry: string;
    engine: string;
    digest: string;
    ok: boolean;
    pdfDigest?: string;
  };
  validated?: string;
};
export const sides = ["official", "original", "zh-CN"] as const;
export type Side = (typeof sides)[number];
export type Reading = {
  mode?: "original" | "translation" | "both";
  sync?: boolean;
} & Partial<Record<Side, number>>;
export type Paper = Metadata & {
  state: State;
  official: boolean;
  local: boolean;
  translation: boolean;
  reading: Reading;
};
// Convert common TeX accents only for display. Keep arXiv metadata untouched.
export function displayTitle(title: string) {
  const marks: Record<string, string> = {
    '"': "\u0308",
    "'": "\u0301",
    "^": "\u0302",
    "~": "\u0303",
    "\x60": "\u0300",
  };
  return title.replace(
    /\{?\\(["'^~\x60])\{?([a-zA-Z])\}?\}?/g,
    (_, mark: string, letter: string) =>
      (letter + marks[mark]).normalize("NFC"),
  );
}
export const idPattern =
  /^(\d{2}(?:0[1-9]|1[0-2])\.\d{4,5})(?:v([1-9]\d{0,3}))?$/;
export function parseID(input: string) {
  let id = input.trim();
  const match = id.match(
    /^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/([^/?#]+)\/?(?:[?#].*)?$/i,
  );
  if (match) id = match[1]!.replace(/\.pdf$/i, "");
  if (!idPattern.test(id))
    throw Error("请输入有效的 arXiv ID 或 arxiv.org 的摘要、PDF 链接");
  return id;
}
