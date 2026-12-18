import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import {
  BookOpen,
  Check,
  SquareTerminal,
  Square,
  Play,
  RefreshCcw,
  TriangleAlert,
} from "lucide-react";
import {
  terminalLimits,
  stages,
  type Paper,
  type Agent,
  agentName,
} from "../model";
import { type Actions, AgentPicker, Header, labels, Status } from "./ui/common";
import { Button } from "./ui/button";

const reconnectDelayMs = 1400;
const scrollbackLines = 6000;

function Console({ id, agent }: { id: string; agent: Agent }) {
  const ref = useRef<HTMLDivElement>(null);
  const [status, set] = useState("连接中");
  const socket = useRef<WebSocket | null>(null);
  useEffect(() => {
    const element = ref.current!;
    const terminal = new Terminal({
      fontSize: 13,
      lineHeight: 1.25,
      fontFamily: '"SF Mono",Menlo,monospace',
      theme: {
        background: "#111a20",
        foreground: "#e1ebe7",
        brightBlack: "#95adae",
        cursor: "#7ce3c1",
      },
      scrollback: scrollbackLines,
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(element);
    let stopped = false,
      timer: ReturnType<typeof setTimeout>,
      ready = false;
    function resize(force = false) {
      if (stopped || !element.clientWidth || !element.clientHeight) return;
      const size = fit.proposeDimensions();
      if (!size) return;
      // Allow for fractional cell widths and a scrollbar at the right edge.
      const cols = Math.min(
        terminalLimits.maxCols,
        Math.max(terminalLimits.minCols, size.cols - 1),
      );
      const rows = Math.min(
        terminalLimits.maxRows,
        Math.max(terminalLimits.minRows, size.rows),
      );
      if (!force && terminal.cols === cols && terminal.rows === rows) return;
      terminal.resize(cols, rows);
      const ws = socket.current;
      if (ws?.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({ cols, rows }));
    }
    const observer = new ResizeObserver(() => resize());
    observer.observe(element);
    document.fonts.ready.then(() => resize());
    const encoder = new TextEncoder();
    const send = (data: Uint8Array<ArrayBuffer>) => {
      if (ready && socket.current?.readyState === WebSocket.OPEN)
        socket.current.send(data);
    };
    terminal.onData((text) => send(encoder.encode(text)));
    terminal.onBinary((text) =>
      send(Uint8Array.from(text, (s) => s.charCodeAt(0))),
    );
    function connect() {
      const ws = new WebSocket("ws://" + location.host + "/ws/" + id);
      socket.current = ws;
      ws.binaryType = "arraybuffer";
      ws.onopen = () => {
        if (stopped) return;
        terminal.reset();
        resize(true);
      };
      ws.onmessage = (e) => {
        if (stopped) return;
        if (typeof e.data === "string") {
          ready = JSON.parse(e.data).ready;
          set(ready ? "已连接" : "等待启动");
          if (ready) terminal.focus();
        } else terminal.write(new Uint8Array(e.data));
      };
      ws.onclose = () => {
        ready = false;
        if (!stopped) {
          set("正在重连");
          timer = setTimeout(connect, reconnectDelayMs);
        }
      };
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      observer.disconnect();
      socket.current?.close();
      terminal.dispose();
    };
  }, [id]);
  return (
    <div className="console">
      <link rel="stylesheet" href="/xterm.css" precedence="vendor" />
      <div className="console-head">
        <SquareTerminal size={17} />
        {agentName(agent)}
        <span role="status" className="text-xs text-[#b5c9c1]">
          {status}
        </span>
        <button
          disabled={status !== "已连接"}
          className="ml-auto"
          onClick={() => {
            if (socket.current?.readyState === WebSocket.OPEN)
              socket.current.send(new Uint8Array([3]));
          }}
        >
          中断指令 <kbd>Ctrl C</kbd>
        </button>
      </div>
      <div ref={ref} className="terminal-body" />
    </div>
  );
}
function Progress({ state }: { state: Paper["state"] }) {
  const completed = state.status === "Completed";
  const current =
    state.status === "Failed" || state.status === "Interrupted"
      ? state.previous
      : state.status;
  const step = stages.findIndex((stage) => stage === current);
  return (
    <ol className="steps">
      {stages.map((st, i) => {
        const warning =
          st === "Compiling Original" &&
          state.original &&
          !state.original.ok &&
          step > i;
        return (
          <li
            className={warning ? "warning" : i <= step ? "reached" : ""}
            aria-current={step === i ? "step" : undefined}
            key={st}
          >
            <b>
              {warning ? (
                <TriangleAlert size={14} />
              ) : i < step || completed ? (
                <Check size={15} />
              ) : (
                i + 1
              )}
            </b>
            {st === "Translating" ? "翻译正文" : labels[st]}
          </li>
        );
      })}
    </ol>
  );
}

export default function Task({
  paper: p,
  library: { active, available },
  agent: preferred,
  action,
  launch,
  busy,
}: Actions & { paper: Paper }) {
  const working = active.includes(p.id);
  const s = p.state;
  const [choice, choose] = useState<Agent>();
  const current = s.agent;
  const completed = s.status === "Completed";
  const selected = working
    ? current
    : ([choice, current].find((id) => id && available.includes(id)) ??
      preferred);
  const chooseAgent = (next: Agent) => {
    if (working) void launch(p.id, "switch", next);
    else choose(next);
  };
  return (
    <>
      <Header>
        {p.official && (
          <Link to={"/" + p.id} className="open">
            <BookOpen size={16} />
            阅读论文
          </Link>
        )}
      </Header>
      <main className="wrap task">
        <div className="task-toolbar">
          <div className="task-status">
            arXiv:{p.id}
            <Status state={s} />
          </div>
          <AgentPicker
            value={selected}
            available={available}
            onChange={chooseAgent}
            disabled={busy || (working && completed)}
          />
          {working ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy || completed}
              onClick={() => action(p.id, "cancel")}
            >
              <Square size={13} />
              停止任务
            </Button>
          ) : (
            <Button
              variant={completed ? "outline" : "default"}
              size="sm"
              disabled={busy || !selected}
              onClick={() =>
                launch(p.id, completed ? "restart" : "resume", selected)
              }
            >
              {completed ? (
                <>
                  <RefreshCcw size={15} />
                  重新翻译
                </>
              ) : (
                <>
                  <Play size={15} />
                  继续翻译
                </>
              )}
            </Button>
          )}
        </div>
        <h1 className="text-xl font-semibold mt-5">{p.title}</h1>
        <Progress state={s} />
        <p className="task-detail" role="status">
          {s.detail}
        </p>
        {working ? (
          <Console id={p.id} agent={current} />
        ) : (
          <section className="result">
            <h2>{p.zhTitle || labels[s.status]}</h2>
            {s.original && !s.original.ok && (
              <p>原文编译未通过，已保留官方 PDF。</p>
            )}
            {p.official && (
              <Link className="open" to={"/" + p.id}>
                <BookOpen size={16} />
                {p.translation ? "打开双语阅读器" : "阅读官方原文"}
              </Link>
            )}
          </section>
        )}
      </main>
    </>
  );
}
