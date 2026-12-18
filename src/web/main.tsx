import { lazy, Suspense, useEffect, useState } from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  useLocation,
  useNavigate,
  useParams,
  Link,
} from "react-router";
import { createRoot } from "react-dom/client";
import { X } from "lucide-react";
import { LibraryPage } from "./library";
import { GrokTrustDialog, type TrustPrompt } from "./ui/grok-trust";
import type { Actions } from "./ui/common";
import { useLibrary } from "./use-library";
import {
  parseID,
  agentName,
  type Agent,
  type LaunchMode,
  type Paper,
} from "../model";
const Task = lazy(() => import("./task"));
const Reader = lazy(() => import("./reader"));
document.documentElement.classList.toggle(
  "dark",
  localStorage.theme
    ? localStorage.theme === "dark"
    : matchMedia("(prefers-color-scheme:dark)").matches,
);

class RequestError extends Error {
  constructor(
    message: string,
    readonly trustFolder?: string,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch("/api/papers" + url, init);
  const data = await res.json();
  if (!res.ok)
    throw new RequestError(data.error || "请求失败", data.trustFolder);
  return data;
}

function startPaper(input: string, mode: LaunchMode, agent?: Agent) {
  return request<{ id: string; duplicate: boolean }>("", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      input,
      mode,
      agent,
      confirm: mode === "restart" || mode === "switch" ? input : undefined,
    }),
  });
}

// Reserve the tab during the click, before the API resolves the paper version.
function openTaskTab() {
  const tab = window.open("about:blank", "_blank");
  if (!tab) throw Error("浏览器阻止了新标签页，请允许本站打开弹出窗口后重试");
  tab.opener = null;
  const doc = tab.document;
  doc.title = "正在准备论文 · Arxiv Translate";
  doc.documentElement.lang = "zh-CN";
  doc.documentElement.className = document.documentElement.className;
  const style = doc.createElement("link");
  style.rel = "stylesheet";
  style.href = "/app.css";
  doc.head.append(style);
  doc.body.className = "empty";
  doc.body.textContent = "正在准备论文…";
  return tab;
}

function Detail({ actions, task }: { actions: Actions; task?: boolean }) {
  const { id } = useParams();
  let p: Paper | undefined;
  for (const paper of actions.library.papers) {
    if (paper.id === id) {
      p = paper;
      break;
    }
    if (paper.id.startsWith(id + "v") && (!p || paper.version > p.version))
      p = paper;
  }
  const showTask = task || !p?.official;
  const title = p && `${showTask ? "任务" : "阅读"} · ${p.id} · ${p.title}`;
  useEffect(() => {
    if (!title) return;
    document.title = title;
    return () => {
      document.title = "Arxiv Translate";
    };
  }, [title]);
  if (!p)
    return (
      <div className="empty">
        本地未找到该论文　<Link to="/">返回论文库</Link>
      </div>
    );
  return showTask ? (
    <Task key={p.id + ":" + p.state.agent} paper={p} {...actions} />
  ) : (
    <Reader key={p.id} paper={p} />
  );
}
function App() {
  const { library: lib, refresh, offline } = useLibrary();
  const connectionError = "无法连接本地服务，请检查 Bun 进程";
  const [preferred, prefer] = useState(() => localStorage.getItem("agent"));
  const [error, notify] = useState("");
  const [busy, setBusy] = useState(false);
  const [trust, setTrust] = useState<TrustPrompt>();
  const home = useLocation().pathname === "/";
  const navigate = useNavigate();
  async function execute(fn: () => Promise<void>) {
    notify("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      notify(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }
  if (!lib)
    return <p className="empty">{offline ? connectionError : "正在载入…"}</p>;
  const agent =
    lib.available.find((id) => id === preferred) ?? lib.available[0];
  const actions: Actions = {
    library: lib,
    busy,
    agent,
    selectAgent(next) {
      localStorage.setItem("agent", next);
      prefer(next);
    },
    async launch(input, mode = "create", selected = agent) {
      if (
        mode === "restart" &&
        !confirm("重新翻译将重置当前进度，并在通过质检后覆盖已有译文。继续吗？")
      )
        return;
      if (
        mode === "switch" &&
        selected &&
        !confirm(
          `停止 ${input} 的当前 CLI 并切换到 ` +
            agentName(selected) +
            "？已写入工作区的内容会保留，新工具会读取论文和进度。",
        )
      )
        return;
      await execute(async () => {
        const paperID = parseID(input);
        const tab = home ? openTaskTab() : undefined;
        try {
          const { id, duplicate } = await startPaper(paperID, mode, selected);
          const data = await refresh();
          const done =
            duplicate &&
            data.papers.find((p) => p.id === id)?.state.status === "Completed";
          const path = "/" + id + (done ? "" : "/task");
          if (!tab) navigate(path);
          else if (!tab.closed) tab.location.replace(path);
        } catch (e) {
          tab?.close();
          if (!(e instanceof RequestError && e.trustFolder)) throw e;
          setTrust({
            folder: e.trustFolder,
            retry: () => actions.launch(paperID, mode, selected),
          });
        }
      });
    },
    async action(id, act) {
      const remove = act === "delete";
      if (
        !confirm(
          remove
            ? "永久删除 " + id + " 的源码、PDF、会话记录和翻译进度？"
            : `停止 ${id} 的翻译进程？已保存的工作可稍后继续。`,
        )
      )
        return;
      await execute(async () => {
        await request(
          "/" + id + (remove ? "" : "/cancel"),
          remove
            ? { method: "DELETE", headers: { "X-Confirm": id } }
            : { method: "POST" },
        );
        await refresh();
      });
    },
  };
  return (
    <>
      {trust && (
        <GrokTrustDialog {...trust} dismiss={() => setTrust(undefined)} />
      )}
      {(error || offline) && (
        <div role="alert" className="alert">
          {error || connectionError}
          {error && (
            <button aria-label="关闭提示" onClick={() => notify("")}>
              <X size={16} />
            </button>
          )}
        </div>
      )}
      <Suspense fallback={<p className="empty">正在载入…</p>}>
        <Routes>
          <Route path="/" element={<LibraryPage {...actions} />} />
          <Route path="/:id/task" element={<Detail task actions={actions} />} />
          <Route path="/:id" element={<Detail actions={actions} />} />
        </Routes>
      </Suspense>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
