# 开发与测试

[快速开始](../README.md#快速开始) · [使用指南](usage.md)

## 本地开发

安装依赖并构建编译镜像后，在项目根目录运行 `bun run start`。
服务默认监听 <http://127.0.0.1:4317/>。

使用 `bun run start --port 4320` 或 `bun run start 4320` 指定端口。
命令行参数优先于环境变量 `PORT`，端口范围为 1 到 65535。

启动脚本会检查前端源码、共享模型、图标、依赖锁文件、构建配置和 Bun 版本。
输入未变且产物齐全时跳过构建。运行 `bun run build` 可强制重建。

## 项目结构

| 目录                            | 职责                                     |
| ------------------------------- | ---------------------------------------- |
| [src/web](../src/web)           | 论文库、任务终端与 PDF 阅读器            |
| [src/server](../src/server)     | HTTP、WebSocket、任务调度与 CLI 进程管理 |
| [src/engine](../src/engine)     | 下载、解包、工作区通信、译稿检查与发布   |
| [src/compiler](../src/compiler) | Docker 隔离、TeX 编译与 PDF 分析         |
| [src/cli](../src/cli)           | `arxiv` 和 `latex` 命令入口              |
| [scripts](../scripts)           | 构建与诊断脚本                           |
| [assets](../assets)             | CLI 图标与文档截图                       |

## 命令行工具

### `arxiv` 任务控制

在项目根目录运行 `bun run arxiv --help` 查看命令。
任务运行期间，进入该论文的 `workspace/`，执行 `bun run arxiv status` 查询进度。

服务为每个翻译进程创建指向 [arxiv.ts](../src/cli/arxiv.ts) 的临时链接，
将其目录加入该进程的 `PATH`，退出时清理。翻译工具可直接调用 `arxiv`。

`arxiv` 通过工作区内的文件与后端通信，无需网络连接。
后端逐条[校验请求参数与会话](../src/engine/requests.ts)，
由[翻译流程](../src/engine/workflow.ts)负责编译、更新状态和发布译稿。

### `latex` 独立编译

[latex.ts](../src/cli/latex.ts) 直接调用编译器，无需启动服务。
以下示例编译 `paper/main.tex`，提取 PDF 信息和正文，并生成首页预览。

```sh
bun run latex compile paper main.tex --engine pdflatex --out data/build
bun run latex inspect data/build/main.pdf
bun run latex preview data/build/main.pdf 1 --out data/build/page.png
```

入口路径相对于源码目录，编译工作目录为入口文件所在目录。
`--engine` 支持 `pdflatex`（默认）、`xelatex` 和 `lualatex`。

## 编译环境

`bun run image` 拉取 [Dockerfile](../docker/Dockerfile) 指定的
`texlive/texlive:latest` 并构建本地镜像。构建与运行共用
[镜像名和目标平台](../src/compiler/container.ts)。以下命令应输出 `linux/arm64`。

```sh
docker image inspect arxiv-tex:local --format '{{.Os}}/{{.Architecture}}'
```

编译和 PDF 分析均以非 root 用户身份在独立容器中执行，容器退出后自动删除。
输入只读挂载，临时文件写入 `tmpfs`。容器禁用网络和提权。
编译器禁用 shell escape 和项目级 `latexmkrc`。
单个容器限用 2 核 CPU、3 GiB 内存和 128 个进程，超时时间为 240 秒。

## 任务管理

### 并行与隔离

[任务管理器](../src/server/manager.ts)为每个论文版本分配独立的进程和终端。
未指定版本时，先查询最新版本。同一版本只允许一个翻译进程写入工作区。
所有任务共享 arXiv 下载间隔。停止服务时，后端取消待处理请求并等待各进程退出。

- `GET /api/papers` 的 `active` 字段列出运行中的论文 ID，空闲时为 `[]`。
- `/ws/<id>` 只收发对应任务的终端输入、ANSI 输出和窗口尺寸。
  重连时最多回放内存中的 1 MiB 输出。`task/terminal.log` 只记录进程启停。

### 进程与会话

前端只能指定预定义的工具标识。后端在 `PATH` 的绝对路径中
[查找可执行文件](../src/server/agents.ts)，通过伪终端（PTY）启动交互进程。
每次启动前，后端将[翻译规范](../.agents/skills/arxiv-translate/SKILL.md)
复制到 `workspace/arxiv-translate.md`。

启动 Grok Build 前，服务通过 `grok --sandbox workspace inspect --json`
检查目录信任。若项目尚未受信任，`POST /api/papers` 返回 HTTP 409 和
`trustFolder`，供用户在本机终端确认。检查通过后才会停止原进程或备份工作副本。

后端收到首个有效的 `arxiv` 请求后，按论文版本和工具保存会话 ID。
Codex 使用 `CODEX_THREAD_ID` 和 `resume <id>`，Claude Code 和 Grok Build
使用启动时分配的 UUID 和 `--resume <id>`。没有会话 ID 时从工作副本恢复进度。
Antigravity 始终启动新会话。

### 数据与发布

服务启动时从 `data/` 加载论文索引。手动迁移目录前请停止服务。
每个版本单独存储，例如 `data/1302.2254v1/`。

| 路径            | 内容                                          |
| --------------- | --------------------------------------------- |
| `metadata.json` | 版本、题名、作者和日期                        |
| `reading.json`  | 阅读位置、显示模式和同步选项                  |
| `original/`     | 原始 LaTeX 源码                               |
| `workspace/`    | 英文和中文工作副本、进度、术语、日志和预览    |
| `task/`         | 状态、会话、检查点、报告、编译记录和重译备份  |
| `zh-CN/`        | 已发布的中文源码                              |
| `artifacts/`    | `official.pdf`、`original.pdf` 和 `zh-CN.pdf` |

后端通过临时文件和原子重命名保存状态。
`arxiv validate` 检查公式、引用、结构、资源、中文文字和编译日志，
并生成首页、中间页和末页预览。
`arxiv finish` 核对源码与 PDF 的文件摘要、翻译进度和六项复核记录。
修改译稿后需重新编译和校验。

## 验证改动

使用 `bun fmt` 和 `uvx rumdl fmt .` 格式化代码和 Markdown。
提交前在项目根目录运行以下命令。

```sh
bun fmt --check
uvx rumdl check .
bun check
bun test
bun run build
```

常规测试使用临时目录和模拟 CLI，不调用模型服务。
修改编译流程后，另运行 `TEST_DOCKER=1 bun test`，验证中英文编译和译稿发布。

### 诊断脚本

- `bun scripts/probe.ts 1302.2254 1706.03762v7` 联网下载、解压并编译原文，
  完成后清理临时目录。
- `bun scripts/terminal.ts 1302.2254v1` 检查 WebSocket 连接、终端尺寸和回放字节数。
  将示例 ID 替换为运行中任务的完整 ID。自定义端口通过环境变量 `PORT` 指定。

## 第三方资源

CLI 图标来自 [Lobe Icons][icons]，随前端打包，保留原项目的
[MIT 许可证](../assets/agents/LICENSE)。

[icons]: https://github.com/lobehub/lobe-icons/tree/c71762f85b4eb965f369de91a1063cd5cebbd623/packages/static-svg/icons
