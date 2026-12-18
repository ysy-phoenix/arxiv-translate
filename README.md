# Arxiv Translate

<p align="center">
  <a href="#快速开始">🚀 快速开始</a> &nbsp;·&nbsp;
  <a href="docs/usage.md">📖 使用指南</a> &nbsp;·&nbsp;
  <a href="docs/development.md">🛠️ 开发与测试</a>
</p>

Arxiv Translate 是[幻觉翻译](https://hjfy.top/)的轻量本地替代方案。
输入 arXiv 编号，即可生成简体中文 PDF，在浏览器里对照阅读原文与译文。
Coding Agent 直接编辑 LaTeX 源码副本，保留公式、引用和图表结构。

![论文库中有两篇论文正在并行翻译，一篇已完成](assets/screenshots/library.png)

## 快速开始

在 Apple Silicon Mac 上安装 [Bun][bun] 和 [Docker Desktop][docker]，
启动 Docker，再安装并登录以下任一 Coding Agent CLI。

- [<img src="assets/agents/codex.svg" width="18" align="absmiddle" alt="">
  Codex CLI][codex]
- [<img src="assets/agents/claude.svg" width="18" align="absmiddle" alt="">
  Claude Code][claude]
- [<img src="assets/agents/antigravity.svg" width="18" align="absmiddle" alt="">
  Antigravity][agy]
- [<img src="assets/agents/grok.svg" width="18" align="absmiddle" alt="">
  Grok Build][grok]

> [!NOTE]
> 作者仅验证过 **Codex CLI** 和 **Grok Build**，
> 不保证 Claude Code 和 Antigravity 的兼容性。

在项目根目录运行以下命令。首次构建会下载完整的 TeX Live 镜像
（作者考虑使用 Docker 以保持宿主机环境干净），
请预留数 GB 磁盘空间。

```bash
bun install --frozen-lockfile
bun run image
bun run start
```

打开 <http://127.0.0.1:4317/>。按 Ctrl+C 停止服务，之后只需运行 `bun run start`。
如需更换端口，运行 `bun run start --port <PORT>`。

> [!NOTE]
> 论文、译稿和阅读记录保存在项目的 `data/` 目录。
> Coding Agent 会按你的配置向模型服务发送论文内容，并消耗账户额度。
> 使用前请了解[权限与数据范围](docs/usage.md#权限与数据范围)。

## 翻译论文

1. 选择工具，输入 `1706.03762v7` 或 arXiv 摘要、PDF 链接，点击「开始翻译」。
2. 任务页会在新标签页打开，可以查看进度，或在终端补充术语和排版要求。
3. 在原标签页提交下一篇即可**并行翻译**，关闭任务页不会中断翻译。

![Codex CLI 已编译原文，正在翻译 LaTeX 源码](assets/screenshots/terminal.png)

## 双栏对照阅读

官方 PDF 下载后即可阅读。译稿通过检查后，点击「阅读」，选择「双栏对照」。
两栏可以独立搜索、缩放和下载，也可以开启同步滚动，对照公式和段落。

![并排阅读英文原文和中文译文，保留公式及编号](assets/screenshots/reader.png)

[bun]: https://bun.com/
[docker]: https://docs.docker.com/desktop/setup/install/mac-install/
[codex]: https://developers.openai.com/codex/cli/reference/
[claude]: https://code.claude.com/docs/en/cli-reference
[agy]: https://antigravity.google/docs/cli/reference/
[grok]: https://docs.grok.com/build/cli/reference

<!-- rumdl-configure-file {"MD033":{"allowed-elements":["a","img","p"]}} -->
