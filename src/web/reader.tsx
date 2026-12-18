import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import {
  ArrowLeft,
  ChevronUp,
  ChevronDown,
  Download,
  Link2,
  Unlink2,
  List,
  Minus,
  Plus,
  Search,
  SquareTerminal,
  X,
  MoveHorizontal,
  Columns2,
} from "lucide-react";
import type { Paper, Reading, Side } from "../model";
import { Theme } from "./ui/common";

import { usePdf, type Outline, type Panel, type PaneProps } from "./use-pdf";

type Mode = NonNullable<Reading["mode"]>;
function Tool({
  title,
  children,
  onClick,
  active,
  disabled,
}: {
  title: string;
  children: ReactNode;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      className={"tool" + (active ? " chosen" : "")}
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
function Tree({
  items,
  go,
}: {
  items: Outline;
  go: (dest: NonNullable<Outline[number]["dest"]>) => void;
}) {
  return (
    <ol>
      {items.map((item, index) => (
        <li key={index}>
          <button onClick={() => item.dest && go(item.dest)}>
            {item.title}
          </button>
          {!!item.items?.length && <Tree items={item.items} go={go} />}
        </li>
      ))}
    </ol>
  );
}
function Pane(props: PaneProps & { choose?: (side: Side) => void }) {
  const { paper, side, choose } = props;
  const {
    root,
    pdf,
    page,
    total,
    zoom,
    outline,
    matches,
    problem,
    typed,
    setTyped,
    url,
  } = usePdf(props);
  const [drawer, setDrawer] = useState<"list" | "search" | "">("");
  const [value, setQuery] = useState("");
  function navigate(n: number) {
    if (pdf.current && n >= 1 && n <= total && Number.isInteger(n))
      pdf.current.viewer.currentPageNumber = n;
    setTyped(null);
  }
  function find(text: string, again = false, previous = false) {
    setQuery(text);
    pdf.current?.bus.dispatch("find", {
      source: root.current,
      type: again ? "again" : "",
      query: text,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: previous,
      matchDiacritics: false,
    });
  }
  function toggle(which: "list" | "search") {
    if (drawer === "search")
      pdf.current?.bus.dispatch("findbarclose", { source: root.current });
    setDrawer(drawer === which ? "" : which);
  }
  return (
    <div className="pane">
      <div className="tools">
        <Tool
          title="文档目录"
          disabled={!total}
          active={drawer === "list"}
          onClick={() => toggle("list")}
        >
          <List />
        </Tool>
        {side === "zh-CN" ? (
          <strong>中文译文</strong>
        ) : paper.local ? (
          <select
            aria-label="原文来源"
            value={side}
            onChange={(e) => choose?.(e.target.value as Side)}
          >
            <option value="official">官方原文</option>
            <option value="original">本地编译</option>
          </select>
        ) : (
          <strong>官方原文</strong>
        )}
        <div className="page-controls">
          <Tool
            title="上一页"
            disabled={page <= 1}
            onClick={() => navigate(page - 1)}
          >
            <ChevronUp />
          </Tool>
          <input
            className="page-number"
            inputMode="numeric"
            disabled={!total}
            aria-label="页码"
            value={typed ?? page}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setTyped(null);
            }}
            onBlur={() => {
              if (typed !== null) navigate(Number(typed));
            }}
          />
          <span className="px-1 text-dim">/ {total || "–"}</span>
          <Tool
            title="下一页"
            disabled={page >= total}
            onClick={() => navigate(page + 1)}
          >
            <ChevronDown />
          </Tool>
        </div>
        <div className="zoom-controls">
          <Tool
            title="缩小"
            disabled={!total}
            onClick={() => pdf.current?.viewer.decreaseScale()}
          >
            <Minus />
          </Tool>
          <span className="zoom">{zoom}%</span>
          <Tool
            title="放大"
            disabled={!total}
            onClick={() => pdf.current?.viewer.increaseScale()}
          >
            <Plus />
          </Tool>
        </div>
        <Tool
          title="适应宽度"
          disabled={!total}
          onClick={() => {
            if (pdf.current)
              pdf.current.viewer.currentScaleValue = "page-width";
          }}
        >
          <MoveHorizontal />
        </Tool>
        <Tool
          title="全文搜索"
          disabled={!total}
          active={drawer === "search"}
          onClick={() => toggle("search")}
        >
          <Search />
        </Tool>
        <a
          className="tool"
          title="下载 PDF"
          href={url}
          download={paper.id + "-" + side + ".pdf"}
        >
          <Download />
        </a>
      </div>
      {drawer === "search" && (
        <div className="find">
          <input
            placeholder="在文档中搜索"
            aria-label="在文档中搜索"
            autoFocus
            value={value}
            onChange={(e) => find(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") find(value, true, e.shiftKey);
              if (e.key === "Escape") toggle("search");
            }}
          />
          <span aria-live="polite">{value && matches}</span>
          <Tool
            title="上一个匹配"
            disabled={!value}
            onClick={() => find(value, true, true)}
          >
            <ChevronUp />
          </Tool>
          <Tool
            title="下一个匹配"
            disabled={!value}
            onClick={() => find(value, true)}
          >
            <ChevronDown />
          </Tool>
          <Tool title="关闭搜索" onClick={() => toggle("search")}>
            <X />
          </Tool>
        </div>
      )}
      <div className="pdf-area">
        {drawer === "list" && (
          <aside>
            {outline.length ? (
              <Tree
                items={outline}
                go={(dest) => {
                  void pdf.current?.links.goToDestination(dest);
                  setDrawer("");
                }}
              />
            ) : (
              <p>此 PDF 未提供目录</p>
            )}
          </aside>
        )}
        {problem ? (
          <p className="reader-message text-danger" role="alert">
            {problem}
          </p>
        ) : (
          !total && (
            <p role="status" className="reader-message">
              正在载入 PDF…
            </p>
          )
        )}
        <div className="viewer-container" ref={root}>
          <div className="pdfViewer" />
        </div>
      </div>
    </div>
  );
}
const saveDelayMs = 400;

function useReading(paper: Paper) {
  const reading = useRef<Reading>({ ...paper.reading });
  const pending = useRef<Reading>({});
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [saveError, setSaveError] = useState(false);
  function flush() {
    clearTimeout(timer.current);
    const changes = pending.current;
    if (!Object.keys(changes).length) return;
    pending.current = {};
    fetch("/api/papers/" + paper.id + "/reading", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(changes),
      keepalive: true,
    })
      .then((res) => {
        if (!res.ok) throw Error();
        setSaveError(false);
      })
      .catch(() => {
        pending.current = { ...changes, ...pending.current };
        setSaveError(true);
      });
  }
  function remember(change: Reading) {
    if (
      Object.entries(change).every(
        ([key, value]) => reading.current[key as keyof Reading] === value,
      )
    )
      return;
    Object.assign(reading.current, change);
    Object.assign(pending.current, change);
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, saveDelayMs);
  }
  useEffect(() => {
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [paper.id]);
  return { reading, remember, flush, saveError };
}

export default function Reader({ paper: p }: { paper: Paper }) {
  const saved =
    new URLSearchParams(location.search).get("mode") ?? p.reading.mode;
  const [mode, setMode] = useState<Mode>(
    p.translation && (saved === "both" || saved === "translation")
      ? saved
      : "original",
  );
  const [source, choose] = useState<Side>("official");
  const [sync, toggle] = useState(p.reading.sync ?? false);
  const linked = useRef(sync);
  const panels = useRef(new Map<Side, Panel>());
  const { reading, remember, flush, saveError } = useReading(p);
  useEffect(() => {
    remember({ mode, sync });
  }, [mode, sync]);
  function changeMode(next: Mode) {
    setMode(next);
    const url = new URL(location.href);
    url.searchParams.set("mode", next);
    history.replaceState(history.state, "", url);
  }
  function register(side: Side, panel?: Panel) {
    if (panel) panels.current.set(side, panel);
    else panels.current.delete(side);
  }
  function move(side: Side, ratio: number) {
    if (linked.current)
      for (const [id, panel] of panels.current) {
        if (id === side) continue;
        panel.el.scrollTop =
          ratio * (panel.el.scrollHeight - panel.el.clientHeight);
        panel.skip = panel.el.scrollTop;
      }
  }
  return (
    <div className="reader">
      <link rel="stylesheet" href="/pdf_viewer.css" precedence="vendor" />
      <div className="reader-head">
        <Link to="/" className="tool" title="返回论文库">
          <ArrowLeft />
        </Link>
        <span className="truncate flex-1 text-sm font-medium" title={p.title}>
          {p.title}
        </span>
        <div className="modes">
          {(["original", "translation", "both"] as const).map((m, i) => (
            <button
              disabled={m !== "original" && !p.translation}
              aria-pressed={mode === m}
              onClick={() => changeMode(m)}
              key={m}
            >
              {i === 2 && <Columns2 size={14} />}
              {["原文", "译文", "双栏对照"][i]}
            </button>
          ))}
        </div>
        <div className="flex flex-1 justify-end items-center">
          {saveError && (
            <button className="save-error" onClick={flush}>
              保存失败，重试
            </button>
          )}
          {mode === "both" && (
            <Tool
              title={sync ? "取消同步滚动" : "同步滚动"}
              active={sync}
              onClick={() => {
                linked.current = !sync;
                toggle(!sync);
              }}
            >
              {sync ? <Link2 /> : <Unlink2 />}
            </Tool>
          )}
          <Link to={"/" + p.id + "/task"} className="tool" title="任务详情">
            <SquareTerminal />
          </Link>
          <Theme />
        </div>
      </div>
      <main className="panes">
        {mode !== "translation" && (
          <Pane
            key={source}
            paper={p}
            side={source}
            register={register}
            move={move}
            choose={choose}
            remember={remember}
            position={reading.current[source] ?? 0}
          />
        )}
        {mode !== "original" && (
          <Pane
            key="zh-CN"
            paper={p}
            side="zh-CN"
            register={register}
            move={move}
            remember={remember}
            position={reading.current["zh-CN"] ?? 0}
          />
        )}
      </main>
    </div>
  );
}
