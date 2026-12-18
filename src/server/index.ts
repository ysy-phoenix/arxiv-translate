import { join, resolve, extname } from "node:path";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { serverAddress } from "./address";
import { Manager } from "./manager";
import { findAgents, GrokTrustRequired } from "./agents";
import { isAgent, isLaunchMode, terminalLimits } from "../model";
import { directory, message, regular } from "../files";

const { hostname, port, host, origin } = serverAddress(Bun.argv.slice(2));
const dist = resolve("dist");
// Recovery must never rewrite the state of another running server.
const data = resolve("data");
mkdirSync(data, { recursive: true, mode: 0o700 });
const lock = join(directory(data), ".server.pid");
if (existsSync(lock)) {
  const pid = Number(readFileSync(lock, "utf8"));
  if (!Number.isSafeInteger(pid) || pid <= 0)
    throw Error("无效的服务锁文件 " + lock);
  try {
    process.kill(pid, 0);
    throw Error("本项目已有服务进程 " + pid);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
    unlinkSync(lock);
  }
}
writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
process.once("exit", () => {
  if (existsSync(lock) && readFileSync(lock, "utf8") === String(process.pid))
    unlinkSync(lock);
});
const manager = new Manager(data);
const fail = (error: string, status = 400) =>
  Response.json({ error }, { status });
const contentPolicy = [
  "default-src 'self'",
  `connect-src 'self' ws://${host}`,
  "img-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join("; ");

function asset(file: string) {
  const asset = Bun.file(file);
  if (!existsSync(file)) return fail("未找到资源", 404);
  return new Response(asset, {
    headers: {
      "Content-Type": extname(file) === ".mjs" ? "text/javascript" : asset.type,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": contentPolicy,
    },
  });
}
function allowedRequest(req: Request, path: string, page: boolean) {
  const from = req.headers.get("origin");
  if (req.headers.get("host") !== host || (from !== null && from !== origin))
    return false;
  if ((req.method !== "GET" || path.startsWith("/ws/")) && from !== origin)
    return false;
  // Direct navigation from an external link is permitted only for SPA pages.
  return (
    req.headers.get("sec-fetch-site") !== "cross-site" ||
    (page &&
      req.headers.get("sec-fetch-mode") === "navigate" &&
      req.headers.get("sec-fetch-dest") === "document")
  );
}

async function startPaper(req: Request) {
  const { input, mode, confirm, agent } = (await req.json()) as Record<
    string,
    unknown
  >;
  if (
    typeof input !== "string" ||
    (agent !== undefined && !isAgent(agent)) ||
    !isLaunchMode(mode)
  )
    return fail("参数无效");
  if ((mode === "restart" || mode === "switch") && confirm !== input)
    return fail("请先确认操作");
  return Response.json(await manager.start(input, mode, agent));
}

async function paperRequest(req: Request, id: string, action?: string) {
  const root = manager.path(id);
  if (action === "reading") {
    if (req.method !== "POST") return fail("请求方法不支持", 405);
    manager.savePosition(id, await req.json());
    return Response.json({ ok: true });
  }
  if (
    req.method === "DELETE" &&
    !action &&
    req.headers.get("x-confirm") === id
  ) {
    manager.remove(id);
    return Response.json({ ok: true });
  }
  if (action === "cancel" && req.method === "POST") {
    await manager.cancel(id);
    return Response.json({ ok: true });
  }
  if (action && action !== "cancel" && req.method === "GET") {
    const file = join(directory(join(root, "artifacts")), action + ".pdf");
    regular(file);
    return new Response(Bun.file(file), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition":
          'inline; filename="' + id + "-" + action + '.pdf"',
        "Cache-Control": "private, no-cache",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    });
  }
  return fail("未找到", 404);
}

const server = Bun.serve<{ id: string }>({
  hostname,
  port,
  maxRequestBodySize: 8 * 1024,
  idleTimeout: 120,
  async fetch(req, server) {
    const { pathname: path } = new URL(req.url);
    const page =
      req.method === "GET" && /^\/(?:[\d.v]+(?:\/task)?)?$/.test(path);
    if (!allowedRequest(req, path, page)) return fail("拒绝跨站请求", 403);
    try {
      if (path === "/api/papers" && req.method === "GET")
        return Response.json(
          {
            papers: manager.list(),
            active: [...manager.jobs.keys()],
            available: [...findAgents().keys()],
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      if (path === "/api/papers" && req.method === "POST")
        return await startPaper(req);
      const match = path.match(
        /^\/api\/papers\/([\dv.]+)(?:\/(reading|cancel|official|original|zh-CN))?$/,
      );
      if (match) return await paperRequest(req, match[1]!, match[2]);
      if (path.startsWith("/ws/") && req.method === "GET") {
        const id = path.slice(4);
        if (manager.jobs.has(id) && server.upgrade(req, { data: { id } }))
          return;
        return fail("会话未运行", 409);
      }
      if (
        req.method === "GET" &&
        /^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:css|js|mjs|bcmap|ttf|woff2?|wasm|pfb|svg|icc|gif)$/.test(
          path,
        )
      )
        return asset(join(dist, path));
      if (page) return asset(join(dist, "index.html"));
      return fail("未找到", 404);
    } catch (e) {
      if (e instanceof GrokTrustRequired)
        return Response.json(
          { error: e.message, trustFolder: e.folder },
          { status: 409 },
        );
      return fail(message(e));
    }
  },
  websocket: {
    idleTimeout: 0,
    maxPayloadLength: 256 * 1024,
    backpressureLimit: 4 * 1024 ** 2,
    closeOnBackpressureLimit: true,
    open(ws) {
      const job = manager.jobs.get(ws.data.id);
      if (job) job.connect(ws);
      else ws.close();
    },
    message(ws, data) {
      const job = manager.jobs.get(ws.data.id);
      const term = job?.proc?.terminal;
      if (!job?.clients.has(ws)) return;
      if (typeof data !== "string") {
        if (term && !term.closed) term.write(data);
        return;
      }
      try {
        const { cols, rows } = JSON.parse(data);
        if (
          Number.isInteger(cols) &&
          Number.isInteger(rows) &&
          cols >= terminalLimits.minCols &&
          cols <= terminalLimits.maxCols &&
          rows >= terminalLimits.minRows &&
          rows <= terminalLimits.maxRows
        )
          job.resize(ws, { cols, rows });
      } catch {
        ws.close(1003);
      }
    },
    close(ws) {
      manager.jobs.get(ws.data.id)?.disconnect(ws);
    },
  },
});
console.log(origin);
for (const name of ["SIGTERM", "SIGINT"] as const)
  process.once(name, async () => {
    await manager.shutdown();
    await server.stop(true);
    process.exit(0);
  });
