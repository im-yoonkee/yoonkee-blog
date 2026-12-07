<a id="zh-cn"></a>

# Yoonkee Blog

**简体中文** · **[English](#english)**

[![Live Site](https://img.shields.io/badge/Live-yoonkee.com-3b82f6?style=flat-square)](https://yoonkee.com)
[![Code License: MIT](https://img.shields.io/badge/Code_License-MIT-10b981?style=flat-square)](./LICENSE)
[![Content License: CC BY-NC-SA 4.0](https://img.shields.io/badge/Content-CC_BY--NC--SA_4.0-f59e0b?style=flat-square)](https://creativecommons.org/licenses/by-nc-sa/4.0/)
[![Astro 7](https://img.shields.io/badge/Astro-7.x-ff5d01?style=flat-square)](https://astro.build)
[![Cloudflare Workers](https://img.shields.io/badge/Edge-Cloudflare_Workers-f38020?style=flat-square)](https://workers.cloudflare.com)

**线上站点**：<https://yoonkee.com> · **源码仓库**：<https://github.com/im-yoonkee/yoonkee-blog>

基于 **Astro 7 + React 19 + Glisse + Cloudflare Workers** 构建的零数据库（Git-backed）个人博客。所有文章、作品、工具、歌单与站点配置均直接存储在仓库中，推送 `main` 分支即自动构建上线。

![Yoonkee Blog 预览](./public/images/blog-sky-contrast.webp)

## 功能概览

- **24 小时实时天色**：背景随本地时间呈现日月交替与昼夜天光变化，支持随时手动拖动预演任意时刻。
- **液态玻璃交互界面**：双端统一的图文胶囊导航栏与搜索、天色、音乐抽屉，兼顾正文实底纸面的专注阅读体验。
- **跨页持久化音乐播放器**：切页不断连，支持仓库本地曲目与 Spotify 个人歌单双模播放及同步歌词显示。
- **中英双语与全文检索**：支持一键无刷新中英切换（同步适配 Giscus 评论区）及 `⌘K` / `Ctrl+K` Pagefind 静态全文搜索。
- **富媒体链接卡片与图片灯箱**：Markdown 单行 URL 自动展开为 GitHub 仓库、X 推文或网页预览卡；正文配图支持原位放大与缩放浏览。
- **在线管理后台与实用工具**：内置 `/admin` 可视化工作台（通过 GitHub OAuth 直接读写仓库发版）与 `/tools/ip` 纯净度检测等边缘小工具。

## 目录结构

```text
yoonkee-blog/
├── public/           # 静态资源（字体、天体插画、音频、Giscus 主题等）
├── patches/          # pnpm 依赖补丁（Glisse 液态玻璃定制）
├── scripts/          # Cloudflare Worker 边缘网关、本地预览与辅助脚本
├── src/
│   ├── components/   # Astro 组件与 React 交互岛屿
│   ├── content/      # 博客文章（posts/）与独立页面（pages/）
│   ├── data/         # 站点配置、作品、工具、歌单与链接展开缓存（JSON）
│   ├── layouts/      # 全局基础布局 Base.astro
│   ├── lib/          # 内容解析、链接展开、动态 OG 封面与双语工具
│   ├── pages/        # 页面路由与 /admin 后台入口
│   ├── scripts/      # 客户端交互脚本
│   └── styles/       # 全局与模块样式
└── wrangler.jsonc    # Cloudflare Workers 部署配置
```

## 本地开发

环境要求：**Node.js >= 22** 与 **pnpm**。

```bash
pnpm install                          # 安装依赖
pnpm dev                              # 启动开发服务器 (http://127.0.0.1:43123)
pnpm new my-post-slug                 # 新建文章草稿
pnpm build                            # 生产构建（静态页面 + OG 封面 + Pagefind 索引）
node scripts/local-worker-preview.mjs # 本地模拟生产环境与 Worker API 预览
```

## 部署（Cloudflare Workers）

通过 `wrangler.jsonc` 部署至 **Cloudflare Workers + Static Assets**：

- **构建命令**：`pnpm run build`（环境变量 `NODE_VERSION=22`）
- **部署命令**：`npx wrangler deploy`
- **可选 Worker 密钥**（在 Cloudflare 控制台 *Variables and Secrets* 配置）：
  - `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`：启用线上 `/admin` 后台 GitHub OAuth 登录（回调地址 `https://<域名>/api/callback`）；
  - `TRANSLATE_LLM_API_KEY`（可选配 `TRANSLATE_LLM_BASE_URL`、`TRANSLATE_LLM_MODEL`）或 `DEEPL_API_KEY`：自定义翻译接口（不配置亦可开箱即用）。

## 许可与致谢

- **源代码**：采用 [MIT License](./LICENSE) 开源。
- **原创内容**：`src/content/` 下的文章与个人品牌素材版权归 **Yoonkee** 所有，采用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans) 许可（Fork 自用请先清理替换个人文章与 `src/data/site.json` 信息）。
- **致谢**：液态玻璃基础组件基于 [Glisse](https://github.com/0kzh/glisse)（MIT License, Copyright © Kelvin Zhang）。

---

<a id="english"></a>

# Yoonkee Blog (English)

**[简体中文](#zh-cn)** · **English**

**Live Site**: <https://yoonkee.com> · **Repository**: <https://github.com/im-yoonkee/yoonkee-blog>

A zero-database (**Git-backed**) personal blog built with **Astro 7 + React 19 + Glisse + Cloudflare Workers**. Posts, projects, utilities, playlists, and settings live directly in the repository; pushing to `main` triggers automatic edge deployment.

## Features

- **24-Hour Live Sky**: Dynamic sun and moon sky backdrop synced to local time, with an interactive scrubber to preview any time of day.
- **Liquid Glass UI**: Unified icon-and-label glass navigation and sheets paired with distraction-free solid reading cards for articles.
- **Persistent Dual-Mode Player**: Seamless audio playback across page transitions, supporting both repo-hosted tracks and Spotify playlists with synced lyrics.
- **Bilingual & Full-Text Search**: Instant Chinese/English toggle (synced with Giscus comments) and `⌘K` / `Ctrl+K` static search powered by Pagefind.
- **Rich Link Cards & Lightbox**: Standalone URLs in Markdown unfurl into GitHub, X/Twitter, or OpenGraph cards; article images open in a zoomable lightbox.
- **Built-in Admin & Edge Tools**: Browser-based `/admin` studio backed by GitHub OAuth & REST API, plus edge utilities like `/tools/ip`.

## Quick Start

Requires **Node.js >= 22** and **pnpm**.

```bash
pnpm install                          # Install dependencies
pnpm dev                              # Start dev server (http://127.0.0.1:43123)
pnpm new my-post-slug                 # Scaffold a new post
pnpm build                            # Build static site, OG images & Pagefind index
node scripts/local-worker-preview.mjs # Preview production build + Worker APIs locally
```

## Deployment

Deployed on **Cloudflare Workers + Static Assets** via [`wrangler.jsonc`](wrangler.jsonc) (`pnpm run build` -> `npx wrangler deploy`, `NODE_VERSION=22`). Configure `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in Worker Secrets to enable `/admin` OAuth login (`https://<your-domain>/api/callback`).

## License & Credits

- **Source Code**: [MIT License](./LICENSE).
- **Articles & Personal Assets**: `src/content/` posts and personal brand assets are © **Yoonkee** under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Please remove personal posts and profile data if forking.
- **Credits**: Liquid Glass UI primitives built on [Glisse](https://github.com/0kzh/glisse) (MIT License, Copyright © Kelvin Zhang).
