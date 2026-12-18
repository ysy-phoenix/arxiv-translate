import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import {
  ArrowLeft,
  Moon,
  Sun,
  Check,
  LoaderCircle,
  AlertCircle,
  Pause,
} from "lucide-react";
import {
  type Paper,
  type Stage,
  type Side,
  type LaunchMode,
  type Agent,
  agents,
} from "../../model";
import { Button } from "./button";

export const labels: Record<Stage, string> = {
  Downloading: "下载论文",
  Inspecting: "分析源码",
  "Compiling Original": "编译原文",
  Translating: "翻译中",
  "Compiling Translation": "编译译文",
  Validating: "质量检查",
  Completed: "已完成",
  Interrupted: "已中断",
  Failed: "失败",
};
export function Theme() {
  const [dark, set] = useState(
    document.documentElement.classList.contains("dark"),
  );
  return (
    <Button
      size="icon"
      variant="ghost"
      title={dark ? "浅色模式" : "深色模式"}
      onClick={() => {
        document.documentElement.classList.toggle("dark", !dark);
        localStorage.theme = dark ? "light" : "dark";
        set(!dark);
      }}
    >
      {dark ? <Sun size={19} /> : <Moon size={19} />}
    </Button>
  );
}
function Brand() {
  return (
    <Link
      to="/"
      className="flex items-center gap-2 whitespace-nowrap text-lg font-semibold tracking-tight"
    >
      <img src="/logo.svg" alt="" width="35" height="35" />
      Arxiv Translate
    </Link>
  );
}
export function Header({ children }: { children?: ReactNode }) {
  return (
    <header className="border-b border-line bg-surface">
      <div className="wrap h-17 flex items-center gap-5">
        <Brand />
        {children && (
          <Link
            className="hidden sm:flex gap-1.5 items-center text-sm text-dim hover:text-ink border-l border-line pl-5"
            to="/"
          >
            <ArrowLeft size={15} />
            论文库
          </Link>
        )}
        <div className="ml-auto flex items-center gap-4">
          {children}
          <Theme />
        </div>
      </div>
    </header>
  );
}
const icons: Partial<Record<Stage, typeof Check>> = {
  Completed: Check,
  Failed: AlertCircle,
  Interrupted: Pause,
};
export function Status({ state }: { state: Paper["state"] }) {
  const s = state.status;
  const Icon = icons[s] ?? LoaderCircle;
  return (
    <span className={"status " + s.split(" ")[0]} title={state.detail}>
      <Icon size={14} className={Icon === LoaderCircle ? "animate-spin" : ""} />
      {labels[s]}
    </span>
  );
}
export type Library = {
  papers: Paper[];
  active: string[];
  available: Agent[];
};
export type Actions = {
  library: Library;
  agent?: Agent;
  selectAgent: (agent: Agent) => void;
  launch: (input: string, mode?: LaunchMode, agent?: Agent) => Promise<void>;
  action: (id: string, act: "cancel" | "delete") => Promise<void>;
  busy: boolean;
};
export function AgentPicker({
  available,
  value,
  disabled,
  onChange,
}: {
  available: Agent[];
  value?: Agent;
  disabled: boolean;
  onChange: (agent: Agent) => void;
}) {
  return (
    <div role="radiogroup" aria-label="翻译 CLI" className="agent-picker">
      {agents.map(({ id, name, command }) => {
        const installed = available.includes(id);
        const hint = installed ? name : `未在 PATH 中找到 ${command}`;
        return (
          <label key={id} title={hint}>
            <input
              type="radio"
              name="agent"
              value={id}
              className="sr-only"
              checked={value === id}
              disabled={disabled || !installed}
              aria-description={installed ? undefined : hint}
              onChange={() => onChange(id)}
            />
            <span>
              <img src={`/agents/${id}.svg`} alt="" width={19} height={19} />
              {name}
            </span>
          </label>
        );
      })}
    </div>
  );
}
export const pdfURL = (p: Paper, side: Side) =>
  "/api/papers/" + p.id + "/" + side;
export const date = (d: string) => d.substring(0, 10).replaceAll("-", ".");
