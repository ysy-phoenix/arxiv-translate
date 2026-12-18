import { memo, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  Ellipsis,
  Languages,
  ArrowDownWideNarrow,
  Play,
  RefreshCcw,
  Search,
  Trash2,
  SquareTerminal,
  BookOpen,
  FileText,
  Link2,
  LoaderCircle,
  LibraryBig,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Check,
  HardDrive,
  ArrowUpRight,
} from "lucide-react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { type Paper } from "../model";
import { type Actions, Header, Status, date, AgentPicker } from "./ui/common";
import { Button } from "./ui/button";

const Mesh = memo(function Mesh() {
  function point(i: number, j: number) {
    const u = i / 65,
      v = j / 32;
    const x = 450 * u + 130 * v - 40;
    const y =
      175 +
      100 * v -
      87 * u -
      100 *
        Math.sin(2 * Math.PI * (u - 0.24 * v - 0.13)) *
        Math.sin(Math.PI * (u * 0.88 + 0.1)) +
      38 * Math.sin(6 * v + 3 * u);
    return x.toFixed(2) + "," + y.toFixed(2);
  }
  const rows = Array.from({ length: 33 }, (_, y) =>
    Array.from({ length: 66 }, (_, x) => point(x, y)),
  );
  const columns = rows[0]!.map((_, x) => rows.map((row) => row[x]!));
  const line = (points: string[], index: number) => (
    <polyline key={index} points={points.join(" ")} />
  );
  return (
    <svg
      aria-hidden="true"
      className="mesh"
      viewBox="0 0 480 260"
      fill="none"
      stroke="currentColor"
      strokeWidth=".8"
    >
      <g>{rows.map(line)}</g>
      <g opacity=".62">{columns.map(line)}</g>
    </svg>
  );
});
const newTab = { target: "_blank", rel: "noopener noreferrer" };
const pageSize = 5;
const sorts = {
  updated: {
    label: "最近更新",
    compare: (a, b) => b.state.updatedAt.localeCompare(a.state.updatedAt),
  },
  published: {
    label: "发表时间",
    compare: (a, b) => b.published.localeCompare(a.published),
  },
  title: {
    label: "论文标题",
    compare: (a, b) => a.title.localeCompare(b.title),
  },
  translated: {
    label: "翻译时间",
    compare: (a, b) =>
      (b.translatedAt ?? "").localeCompare(a.translatedAt ?? ""),
  },
} satisfies Record<
  string,
  {
    label: string;
    compare: (a: Paper, b: Paper) => number;
  }
>;
type SortOrder = keyof typeof sorts;
const sortOrders = Object.keys(sorts) as SortOrder[];

function Row({ p, actions }: { p: Paper; actions: Actions }) {
  const {
    library: { active },
    launch,
    action,
    busy,
  } = actions;
  const working = active.includes(p.id);
  const done = p.state.status === "Completed";
  const href = "/" + p.id;
  const task = href + "/task";
  const authors = p.authors.join(" · ");
  return (
    <article className="paper">
      <span className="doc-icon" aria-hidden>
        <FileText size={26} strokeWidth={1.55} />
      </span>
      <div className="min-w-0 flex-1">
        <Link
          {...newTab}
          to={p.official ? href : task}
          className="paper-link block group"
        >
          <h3 className="text-[17px] leading-snug font-semibold group-hover:text-brand">
            {p.title}
          </h3>
          {p.zhTitle && <p className="text-[15px] mt-1">{p.zhTitle}</p>}
        </Link>
        <p className="text-dim text-[13px] truncate mt-2" title={authors}>
          {authors}
        </p>
        <div className="meta">
          <a
            href={"https://arxiv.org/abs/" + p.id}
            {...newTab}
            className="inline-flex gap-0.5 items-center hover:underline"
          >
            arXiv:{p.id}
            <ArrowUpRight size={12} />
          </a>
          <span>发表于 {date(p.published)}</span>
          {p.translatedAt && <span>翻译于 {date(p.translatedAt)}</span>}
        </div>
      </div>
      <div className="row-actions">
        <Link {...newTab} to={task}>
          <Status state={p.state} />
        </Link>
        {done ? (
          <Link {...newTab} to={href} className="open">
            <BookOpen size={16} />
            阅读
          </Link>
        ) : working ? (
          <Link {...newTab} to={task} className="open">
            <SquareTerminal size={16} />
            任务
          </Link>
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={working || busy || !actions.agent}
            onClick={() => launch(p.id, "resume")}
          >
            <Play size={14} />
            继续
          </Button>
        )}
        <Menu.Root>
          <Menu.Trigger asChild>
            <Button size="icon" variant="ghost" title="更多操作">
              <Ellipsis size={20} />
            </Button>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content className="menu" align="end" sideOffset={6}>
              {p.official && (
                <Menu.Item asChild>
                  <Link {...newTab} to={href}>
                    <BookOpen />
                    打开阅读器
                  </Link>
                </Menu.Item>
              )}
              <Menu.Item asChild>
                <Link {...newTab} to={task}>
                  <SquareTerminal />
                  任务详情
                </Link>
              </Menu.Item>
              <Menu.Item
                disabled={working || busy || !actions.agent}
                onSelect={() => launch(p.id, "restart")}
              >
                <RefreshCcw />
                重新翻译
              </Menu.Item>
              <Menu.Item
                disabled={working || busy}
                className="text-danger"
                onSelect={() => action(p.id, "delete")}
              >
                <Trash2 />
                删除论文
              </Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </article>
  );
}
export function paperPage(
  papers: Paper[],
  query: string,
  order: SortOrder,
  requestedPage: number,
) {
  const term = query.toLowerCase().trim();
  const rows = term
    ? papers.filter((p) =>
        [p.title, p.zhTitle, p.id, ...p.authors]
          .join(" ")
          .toLowerCase()
          .includes(term),
      )
    : [...papers];
  rows.sort(sorts[order].compare);
  const pages = Math.ceil(rows.length / pageSize);
  const page = Math.max(1, Math.min(requestedPage, pages));
  const start = (page - 1) * pageSize;
  const visible = rows.slice(start, start + pageSize);
  return { visible, page, pages, start, total: rows.length };
}

function ActiveTasks({ ids }: { ids: string[] }) {
  if (!ids.length) return null;
  const icon = <LoaderCircle size={14} className="animate-spin" />;
  if (ids.length === 1)
    return (
      <Link {...newTab} to={`/${ids[0]}/task`} className="active-task">
        {icon} {ids[0]} 正在处理，查看任务 <ArrowUpRight size={13} />
      </Link>
    );
  return (
    <Menu.Root>
      <Menu.Trigger className="active-task">
        {icon} {ids.length} 篇正在翻译，查看任务 <ChevronDown size={14} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          className="menu max-h-[50vh] overflow-y-auto"
          align="start"
        >
          {ids.map((id) => (
            <Menu.Item asChild key={id}>
              <Link {...newTab} to={`/${id}/task`}>
                <SquareTerminal />
                {id}
              </Link>
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function LibraryPage(actions: Actions) {
  const {
    library: { active, papers },
    launch,
    busy,
  } = actions;

  const [query, search] = useState("");
  const [order, setOrder] = useState<SortOrder>("updated");
  const [requestedPage, setPage] = useState(1);
  const toolbar = useRef<HTMLDivElement>(null);
  const { visible, page, pages, start, total } = useMemo(
    () => paperPage(papers, query, order, requestedPage),
    [papers, query, order, requestedPage],
  );
  function changePage(next: number) {
    setPage(next);
    const element = toolbar.current;
    if (element && element.getBoundingClientRect().top < 0)
      element.scrollIntoView({ block: "start" });
  }
  return (
    <>
      <Header />
      <main className="wrap library">
        <section className="hero">
          <Mesh />
          <div className="relative z-1">
            <h1>翻译 arXiv 论文</h1>
            <p className="mt-2 mb-6 text-[14px] text-subtle">
              输入论文编号（如 1706.03762）或链接，生成保留原文排版的中文 PDF。
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const input = new FormData(e.currentTarget).get("paper");
                if (
                  typeof input === "string" &&
                  input.trim() &&
                  !busy &&
                  actions.agent
                )
                  void launch(input);
              }}
            >
              <Link2 size={21} className="ml-3 text-dim shrink-0" />
              <input
                required
                aria-label="arXiv ID 或链接"
                name="paper"
                autoCapitalize="none"
                autoComplete="off"
                placeholder="arXiv ID 或链接"
                spellCheck={false}
              />
              <Button
                disabled={busy || !actions.agent}
                className="h-11 px-5 text-[15px]"
              >
                {busy ? (
                  <LoaderCircle className="animate-spin" size={18} />
                ) : (
                  <Languages size={19} />
                )}
                {busy ? "处理中" : "开始翻译"}
              </Button>
            </form>
            <div className="hero-options">
              <AgentPicker
                value={actions.agent}
                available={actions.library.available}
                disabled={busy}
                onChange={actions.selectAgent}
              />
              {!actions.agent && (
                <span className="text-sm text-subtle">
                  请先安装并登录翻译 CLI，然后重启服务。
                </span>
              )}
              <ActiveTasks ids={active} />
            </div>
          </div>
        </section>
        <div className="library-tools" ref={toolbar}>
          <h2>
            论文库 <span>{papers.length}</span>
          </h2>
          <label className="search">
            <Search size={16} />
            <input
              type="search"
              aria-label="搜索论文、作者或 ID"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                setPage(1);
              }}
              placeholder="搜索论文、作者或 ID"
            />
          </label>
          <Menu.Root>
            <Menu.Trigger asChild>
              <Button variant="outline" size="sm" className="font-normal">
                <ArrowDownWideNarrow size={16} />
                {sorts[order].label}
                <ChevronDown size={14} />
              </Button>
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content className="menu" align="end" sideOffset={6}>
                {sortOrders.map((key) => (
                  <Menu.Item
                    onSelect={() => {
                      setOrder(key);
                      setPage(1);
                    }}
                    key={key}
                  >
                    {sorts[key].label}
                    {key === order && <Check className="ml-auto" />}
                  </Menu.Item>
                ))}
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
        </div>
        {visible.length ? (
          visible.map((p) => <Row key={p.id} p={p} actions={actions} />)
        ) : (
          <div className="empty" role="status">
            <LibraryBig size={36} strokeWidth={1.4} />
            <h3>{query ? "未找到匹配的论文" : "论文库还是空的"}</h3>
            <p>
              {query
                ? "试试其他关键词"
                : "在上方输入 arXiv ID，开始第一篇论文的翻译"}
            </p>
          </div>
        )}
        {pages > 1 && (
          <nav className="pagination" aria-label="论文库分页">
            <span>
              {start + 1}
              {visible.length > 1 && `–${start + visible.length}`} / {total} 篇
            </span>
            <Button
              variant="outline"
              size="icon"
              disabled={page === 1}
              aria-label="上一页"
              onClick={() => changePage(page - 1)}
            >
              <ChevronLeft size={17} />
            </Button>
            <span aria-live="polite">
              第 {page} / {pages} 页
            </span>
            <Button
              variant="outline"
              size="icon"
              disabled={page === pages}
              aria-label="下一页"
              onClick={() => changePage(page + 1)}
            >
              <ChevronRight size={17} />
            </Button>
          </nav>
        )}
        <footer>
          <HardDrive size={14} />
          论文和译文保存在本机
        </footer>
      </main>
    </>
  );
}
