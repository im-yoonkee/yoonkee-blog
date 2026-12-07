<a id="zh-cn"></a>

# Yoonkee Blog

**简体中文** · **[English](#english)**

[![Live Site](https://img.shields.io/badge/Live-yoonkee.com-3b82f6?style=flat-square)](https://yoonkee.com)
[![Code License: MIT](https://img.shields.io/badge/Code_License-MIT-10b981?style=flat-square)](./LICENSE)
[![Content License: CC BY-NC-SA 4.0](https://img.shields.io/badge/Content-CC_BY--NC--SA_4.0-f59e0b?style=flat-square)](https://creativecommons.org/licenses/by-nc-sa/4.0/)
[![Astro 7](https://img.shields.io/badge/Astro-7.x-ff5d01?style=flat-square)](https://astro.build)
[![Cloudflare Workers](https://img.shields.io/badge/Edge-Cloudflare_Workers-f38020?style=flat-square)](https://workers.cloudflare.com)

**线上站点**：<https://yoonkee.com> · **源码仓库**：<https://github.com/im-yoonkee/yoonkee-blog>

基于 **Astro 7 + React 19 + Glisse + Cloudflare Workers** 构建的个人技术博客。全站采用**零数据库（Git-backed）**架构，所有文章、项目、工具、歌单与站点配置均以纯文本与静态资源形式存储在仓库中，内置在线可视化管理工作区（`/admin`），推送 `main` 分支即可自动触发边缘构建上线。

![Yoonkee Blog 昼夜天光与液态玻璃界面预览](./public/images/blog-sky-contrast.webp)

---

## 核心特性

### 1. 24 小时日月轮班光源天空与三级字色对比度闭环
- **日月左升右落轮班照明（`src/scripts/sky.js` + `src/scripts/celestial.js`）**：太阳（`05:30 → 18:30`）与月亮（`18:30 → 05:30`）在全站视口范围内从左侧升起、右侧落下轮班当值。太阳随仰角经历「丹砂绯红 → 赤橙朝霞 → 琥珀暖金 → 晴昼耀白 → 蜂蜜斜阳 → 熔金落日 → 玫瑰绯紫」的连续色温演变，配合莫奈油彩笔触遮罩叠染、同心大气散射光场与受光流云实时渲染全天 35 组 OKLab 光谱关键帧；移动端首页顶部专门留出开阔的天空舞台。
- **连续二分法三级字色校准**：通过 14 步连续二分法分别校准正文（`≥ 7.6:1`）、次级（`≥ 5.7:1`）与辅助字色（`≥ 4.58:1`）并保护最小明度间距，兼顾全天 `1440` 分钟 WCAG AA 可读性（`pnpm check:sky` 零失败）与清晰的排版灰阶层次。
- **时间刻度天光预演抽屉（`SkySheet`）**：支持通过顶栏调光按钮、手机右上角菜单或首页天光状态栏唤起带 `00:00 — 24:00` 时间刻度尺的折射滑块抽屉，自由拖动预演任意时刻的日月轮班与霞光变化，首页时钟始终独立显示访客真实本地时间。

### 2. 实底阅读纸面 × iOS 26 Clear 液态玻璃交互层
- **阅读层与控件层严格分离**：文章正文铺在低眩光实底纸面卡片（`.prose-card`）上，带目录长文收敛至 `1040px` 黄金行宽，无目录随笔居中收敛至 `820px`；视口上下边缘设有与实时天色在 OKLab 空间无缝混合的渐进模糊保护带（`.yk-edge-guard`），杜绝滚动正文与悬浮导航栏互相干扰。
- **Clear 光学折射导航与水滴色散**：基于 [Glisse](https://github.com/0kzh/glisse) 深度定制超低中心模糊（`~1.1px`）与 `3x` 视网膜位移折射贴图（`patches/glisse@1.0.2.patch`）：
  - **桌面端（`≥ 768px`）**：顶部 `44px` 三段式 `Toolbar`（品牌胶囊、分段折射透镜导航、搜索 / 中英互译 / 天光按钮组）及昼夜自适应定制光标；
  - **移动端（`< 768px`）**：右上角三合一液态玻璃收纳圆钮（音乐声波律动指示、语言切换、天光抽屉），底部为可随滚动自动“卷铺盖”收拢/展开的 `60px` 五栏 `TabBar` 与严格等高对称的 `60px` 搜索圆钮，按住拖动水滴滑块时边缘对图标与文字产生真实的**液态弯曲与 RGB 彩虹色散折射**；
  - **全局抽屉**：支持 `⌘K` / `Ctrl+K` 唤起且自适应移动端软键盘抬升的全文搜索抽屉（`SearchSheet`）、天光刻度抽屉（`SkySheet`）与双模播放器抽屉（`MusicSheet`）。

### 3. 双模跨页持久化播放器与全站双向中英互译
- **切页不断连双模音乐（`BgmPlayer.astro` + `MusicSheet.tsx`）**：通过 Astro `ClientRouter` 的 `transition:persist` 跨页持久化，支持无缝切换仓库内置曲目（`public/audio/`）与 Spotify Web Playback SDK（纯前端 Web Crypto PKCE 授权拉取个人歌单），配左下角无遮挡飘烟歌词舞台（`pointer-events: none`）与 `/api/lyrics` 多源同步 LRC 歌词检索。
- **全站双向神经自动互译（`src/lib/auto-translate.ts`）**：一键无刷新切换中英文界面、文章长文、展开推文与工具面板，自动保护代码块与专有名词，配合 Cloudflare Edge Cache 与本地双层缓存毫秒级响应，并通过 `postMessage` 同步热切换 Giscus 评论区语言与高对比亮暗主题。

### 4. 单行链接富媒体展开、GitHub 定时同步与原位图片灯箱
- **构建期 + 运行时双端展开（`src/lib/unfurl.ts` / `src/scripts/unfurl.js`）**：在 Markdown 正文单独成行放置 URL 即可自动渲染富媒体卡片（缓存于 `src/data/unfurl-cache.json`）：
  - **GitHub 仓库卡片**：全站统一单层仓库卡片，线上通过 `/api/gh-repo`（30 分钟边缘缓存 + 前端 TTL）自动定时拉取最新 Star、Fork、主语言、开源协议与按本地自然日历计算的相对更新时间；
  - **X / Twitter 推文卡片**：自动解析正文、多图网格、嵌套引用推文（Quote）与 720p MP4 视频流（通过同域 `/api/media` 支持 `Range` 流式播放）；
  - **站内路径与通用网页**：站内 `/posts/*` 自动生成互引卡，外部链接提取 OpenGraph 元数据并默认新标签页安全打开。
- **文章图片原位 FLIP 放大灯箱（`src/scripts/lightbox.js`）**：点击正文插图、SVG 架构图或推文网格配图即可从原图位置丝滑飞入暗场无损放大，支持同篇多图键盘/滑动切换、双击/滚轮/双指 `1x ~ 3.6x` 细节缩放拖拽漫游以及移动端下滑阻尼关闭。

### 5. 零数据库可视化管理后台（`/admin`）与分享卡片定制
- 通过同域 GitHub OAuth 网关授权后，由浏览器直接调用 GitHub API 读写仓库文件并提交 Commit：
  - **文章与关于页工作台**：并排实时预览（支持单行链接卡片与点击图片灯箱预览）、粘贴截图自动上传、草稿开关与分类标签管理；
  - **全动态首页、项目、工具箱与歌单管理**：首页精选项目、工具与收藏链接 100% 由后台数据驱动；支持输入 GitHub 地址一键拉取元数据、上传演示视频自动测算时长、上传 WAV/FLAC 无损音频在浏览器内经 `@breezystack/lamejs` 实时转码压缩为 MP3；
  - **社交分享卡片可视化编辑器**：独立定制外部引用分享标题、简介与 4 种配图模式（纯净首页实景海报 / 无海报极简徽章文字 / 莫奈晴空画幅 / 自定义上传海报），内置深色论坛引用卡片实时预览，并自动基于品牌 Logo 生成带莫奈晴空衬底的高对比 Favicon 与 Apple Touch Icon。

### 6. 静态工程化与内置边缘工具
- **中文全文检索**：构建末尾执行 `pagefind --site dist --force-language zh` 生成纯静态中文分词索引（开发模式自动回退 `/search-index.json`）。
- **动态文章 OG 封面与站点地图**：基于 **Satori + `@resvg/resvg-js`** 在构建期为每篇文章生成极简高对比 OpenGraph 分享图（`/og/posts/<slug>.png`），自动生成 `/sitemap-index.xml`。
- **实时 IP 纯净度检测工具（`/tools/ip`）**：基于边缘 Worker 并发聚合多源 ASN、RIPEstat WHOIS、PeeringDB 与 AI 网关风险评估。

---

## 技术栈与目录结构

| 层级 | 选型 |
| --- | --- |
| 框架与渲染 | Astro 7（SSG 静态输出 + `ClientRouter` 视图过渡） |
| 交互岛屿与光学 UI | React 19 + [Glisse](https://github.com/0kzh/glisse)（`patches/glisse@1.0.2.patch` Clear 液态玻璃与 3x 水滴色散折射补丁） |
| 内容与检索 | Markdown / MDX + Shiki 双主题高亮 + Pagefind 中文静态检索 |
| 媒体与封面管线 | Satori + `@resvg/resvg-js`（动态 OG 与自适应图标）、`@breezystack/lamejs`（前端音频 MP3 编码） |
| 边缘网关与托管 | Cloudflare Workers + Static Assets（`wrangler.jsonc` + `scripts/cms-oauth-worker.js`） |
| 评论系统 | Giscus（GitHub Discussions 存储 + `/giscus/light.css` & `dark.css` 高对比同域定制主题） |

```text
yoonkee-blog/
├── public/                     # 静态资源（字体子集、莫奈天体油彩素材、音频、分享预览图、Giscus 主题 CSS）
├── patches/                    # pnpm 依赖补丁（Glisse WebKit/Chromium 水滴色散折射与透明度一致性）
├── scripts/
│   ├── cms-oauth-worker.js     # Cloudflare Worker 边缘网关（OAuth、神经翻译、GitHub 缓存、媒体代理、IP 情报、LRC 歌词）
│   ├── translate-engine.js     # 双向神经翻译核心（HTML 标签/代码块占位保护、边缘缓存与滑动窗口限流）
│   ├── local-worker-preview.mjs# 本地完整模拟 Worker + dist 静态资源的预览服务器
│   ├── check-sky.mjs           # 全天 1440 分钟双端视口三级文字对比度自动化扫描脚本
│   └── new-post.mjs            # 命令行快速创建文章草稿脚本
├── src/
│   ├── components/             # Astro 静态组件与 React Clear 液态玻璃交互岛屿
│   ├── content/
│   │   ├── posts/              # 博客文章（.md / .mdx）
│   │   └── pages/              # 独立内容页（如 about.md）
│   ├── data/                   # 唯一结构化数据源（site.json / projects.json / tools.json / music.json / unfurl-cache.json）
│   ├── layouts/                # 全局基础布局 Base.astro（SEO/OG 分发、天光内联零闪烁初始化、视图过渡滤镜迁移）
│   ├── lib/                    # Markdown 编译插件、单行链接展开器、动态 OG 渲染、双向互译引擎
│   ├── pages/                  # 页面路由（首页、文章、作品、工具箱、归档、标签、搜索、/admin 后台、OG 与图标端点）
│   ├── scripts/                # 客户端脚本（24h 光源天色、莫奈天体轨道、FLIP 图片灯箱、双模播放器、Giscus 联动、后台核心）
│   └── styles/                 # 全局设计令牌与样式（global.css / sheets.css / bgm.css / admin.css）
├── LICENSE                     # MIT 开源许可证（源代码）
└── wrangler.jsonc              # Cloudflare Workers + Static Assets 部署配置
```

---

## 本地开发与构建

环境要求：**Node.js >= 22** 与 **pnpm**。

```bash
# 1. 安装依赖（自动应用 patches/glisse@1.0.2.patch）
pnpm install

# 2. 启动 Astro 开发服务器（默认 http://127.0.0.1:43123）
pnpm dev

# 3. 扫描校验全天 1440 分钟与双端视口对比度（确保 ≥ 4.5:1 且三级字色层次分明）
pnpm check:sky

# 4. 执行生产构建（Astro 静态生成 + 动态 OG/图标渲染 + Pagefind 中文分词索引）
pnpm build

# 5. 本地完整预览生产产物与 Cloudflare Worker 边缘 API 路由
node scripts/local-worker-preview.mjs
```

### 写作与调试快捷方式
- **在线写作与管理**：访问 `/admin`（本地开发支持直连本地仓库文件或沙盒预演，线上通过 GitHub 账号一键登录）。
- **命令行新建草稿**：执行 `pnpm new my-post-slug`，在 `src/content/posts/` 下生成带标准 Frontmatter 的 Markdown 草稿；代码块语言后添加 `ln`（如 ```` ```js ln ````）可开启行号；正文插图默认自动接入原位点击放大灯箱（如需对特定装饰图禁用放大可添加 `data-no-zoom` 属性）。
- **天光时刻锁定预演**：在任意页面 URL 后追加 `?t=05:45`、`?t=12:00`、`?t=17:50` 或 `?t=22:00` 可锁定对应时刻的光源与天色，便于视觉调试。

---

## 部署指南（Cloudflare Workers）

本项目通过 **Cloudflare Workers Builds** 部署，配置文件位于根目录 [`wrangler.jsonc`](wrangler.jsonc)：
- 绝大多数静态页面与资源（`./dist`）由 Cloudflare Static Assets 在边缘节点直接返回；
- 仅 `/api/*`（GitHub OAuth 握手、双向神经翻译、GitHub 仓库元数据缓存、推文媒体流代理、IP 纯净度聚合、同步歌词检索）与 `/giscus/*`（评论区主题样式跨域头注入）进入 [`scripts/cms-oauth-worker.js`](scripts/cms-oauth-worker.js)。

### 1. 构建配置
- **构建命令**：`pnpm run build`
- **部署命令**：`npx wrangler deploy`
- **构建环境变量**：`NODE_VERSION=22`

### 2. 运行时密钥（Variables and Secrets）
若需在线使用 `/admin` 管理后台的 GitHub 登录能力，请在 GitHub `Settings -> Developer settings -> OAuth Apps` 创建应用（Authorization callback URL 设为 `https://<你的域名>/api/callback`），并在 Cloudflare Worker 的 **Settings -> Variables and Secrets** 中添加：
- **`GITHUB_CLIENT_ID`** / **`GITHUB_CLIENT_SECRET`**：用于 `/admin` 后台 GitHub OAuth 登录授权；
- **可选全站自动互译升级密钥**（默认无需配置任何密钥即可通过 `/api/translate` 双源神经翻译引擎开箱即用）：
  - 若需升级为大模型翻译：配置 `TRANSLATE_LLM_API_KEY`（可选配 `TRANSLATE_LLM_BASE_URL` 与 `TRANSLATE_LLM_MODEL`）；
  - 若需升级为 DeepL 翻译：配置 `DEEPL_API_KEY`（自动识别 `:fx` 免费版与 Pro 端点）。

`wrangler.jsonc` 已默认开启 `"keep_vars": true`，后续代码推送部署不会覆盖控制台已配置的环境变量。其余站点信息（域名、Logo、社交分享卡片、导航栏、Giscus 评论参数、Spotify Client ID、Umami 统计等）均可直接在 [`src/data/site.json`](src/data/site.json) 或线上 `/admin`「站点设置」页面中维护。

---

## 开源协议与版权说明

本仓库采用**代码与原创内容分层授权**：

- **源代码（Source Code）**：仓库内的框架、组件、脚本与样式代码采用 [**MIT License**](./LICENSE) 开源，你可以自由使用、修改和分发（请保留版权声明）。
- **原创文章与个人素材（Articles & Brand Assets）**：位于 `src/content/` 下的原创文章/随笔，以及个人头像、专属署名海报等品牌素材，版权归 **Yoonkee** 所有，采用 [**CC BY-NC-SA 4.0（署名-非商业性使用-相同方式共享 4.0 国际）**](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans) 许可协议——非商业转载请注明出处与原文链接，禁止未经授权的商业使用或洗稿搬运。如果你 Fork 本仓库搭建自己的博客，请先清理替换 `src/content/posts/` 下的个人文章及 `src/data/site.json` 中的个人信息。

## 致谢

- 液态玻璃折射材质与交互组件基于 [Glisse](https://github.com/0kzh/glisse)（MIT License, Copyright © Kelvin Zhang）。

---
---

<a id="english"></a>

# Yoonkee Blog (English)

**[简体中文](#zh-cn)** · **English**

**Live Site**: <https://yoonkee.com> · **Repository**: <https://github.com/im-yoonkee/yoonkee-blog>

A zero-database (**Git-backed**) personal engineering blog built with **Astro 7 + React 19 + Glisse + Cloudflare Workers**. Every post, project, utility, playlist, and site setting lives directly inside this repository as plain text and static assets, paired with a built-in browser-based studio (`/admin`) where saving commits straight to `main` and triggers automatic edge deployment.

---

## Key Highlights

### 1. 24-Hour Sun & Moon Shift-Driven Sky Engine with 3-Tier Contrast Guard
- **Full-Viewport Celestial Light Sources (`src/scripts/sky.js` + `src/scripts/celestial.js`)**: The sun (`05:30 → 18:30`) and moon (`18:30 → 05:30`) work in shifts, rising from the left edge of the site and setting on the right. Rather than staying a static yellow, the sun evolves across a continuous atmospheric color-temperature spectrum (*cinnabar crimson → fiery dawn orange → warm amber → crisp noon white → honeyed afternoon gold → molten sunset → rose twilight*), driving concentric Rayleigh/Mie light scattering, Monet impasto brush-tint masks, and lit drifting clouds across **35 fine-grained OKLab keyframes**. On mobile, the homepage reserves a generous upper sky stage so typography never crowds the sun, moon, or clouds.
- **14-Step Binary-Search Contrast Calibration**: Automatically tunes primary (`≥ 7.6:1`), secondary (`≥ 5.7:1`), and muted (`≥ 4.58:1`) ink tokens via continuous binary search while preserving minimum lightness separation — guaranteeing **WCAG AA** legibility across all `1,440` minutes of the day (`pnpm check:sky` passes with zero failures) without collapsing typographic hierarchy.
- **Time-Scale Sky Preview Sheet (`SkySheet`)**: Click the sky status bar or toolbar dimmer button to open a refractive gradient slider equipped with a `00:00 — 24:00` time-tick ruler and scrub through the entire day-night cycle while the homepage clock continues tracking the visitor's real local time.

### 2. Solid Reading Paper × iOS 26 Clear Liquid Glass Controls
- **Strict Layer Separation**: Long-form articles sit on low-glare, high-opacity solid paper cards (`.prose-card`, tuned to an ergonomic `1040px` layout / ~40 CJK characters per line with TOC, or `820px` centered single-column without TOC), shielded at the top and bottom viewport edges by OKLab sky-blended progressive blur guards (`.yk-edge-guard`).
- **Clear Optical Refraction & Chromatic Dispersion**: Built upon [Glisse](https://github.com/0kzh/glisse) with custom ultra-low center blur (`~1.1px`), soft specular bezels, and `3x` Retina displacement maps (`patches/glisse@1.0.2.patch`):
  - **Desktop (`≥ 768px`)**: A `44px` three-zone top `Toolbar` (brand capsule, refractive segmented navigation, and search / bilingual / sky controls) paired with adaptive day/night custom cursors;
  - **Mobile (`< 768px`)**: A compact top-right 3-in-1 glass menu button (with live equalizer bars when music plays) and a bottom `60px` auto-rolling 5-tab `TabBar` aligned symmetrically with an equal-height `60px` circular search button — dragging the lifted droplet lens bends underlying icons and labels with vivid **liquid curvature and RGB prismatic dispersion**;
  - **Global Sheets**: `⌘K` / `Ctrl+K` full-text `SearchSheet` (auto-lifting above mobile virtual keyboards via `visualViewport`), `SkySheet`, and dual-engine `MusicSheet`.

### 3. Persistent Dual-Engine Audio Player & Instant Bilingual Neural Translation
- **Cross-Page Music Player (`BgmPlayer.astro` + `MusicSheet.tsx`)**: Persists seamlessly across route transitions via Astro's `transition:persist`, switching between repository-hosted local tracks (`public/audio/`) and the **Spotify Web Playback SDK** (pure frontend Web Crypto PKCE auth), complete with a click-through rising-smoke LRC lyric stage (`.bgm-lyric-stage`).
- **Two-Way Neural Auto-Translation (`src/lib/auto-translate.ts`)**: Instantly toggles the entire UI, long-form articles, unfurled tweets, and tool panels between Chinese and English without page reloads — protecting `<code>` / `<pre>` blocks and technical terms, backed by Cloudflare Edge Cache + browser caching, and hot-switching Giscus comment themes and locales via `postMessage`.

### 4. Rich Single-Line Link Unfurling, 30-Min GitHub Sync & FLIP Image Lightbox
- **Build-Time + Runtime Unfurling (`src/lib/unfurl.ts` / `src/scripts/unfurl.js`)**: Paste any standalone URL on its own line in Markdown to render rich interactive cards (cached in `src/data/unfurl-cache.json`):
  - **Unified GitHub Repo Cards**: Pre-populated at build time and refreshed every 30 minutes via `/api/gh-repo` (Cloudflare Edge Cache + client TTL) for live stars, forks, primary language, license, and local-calendar relative update dates;
  - **X / Twitter Post Cards**: Parses full text, multi-image grids, nested Quote Posts, and `≤ 3.6Mbps` 720p MP4 streams proxied with `Range` support via `/api/media`;
  - **Internal & OpenGraph Cards**: Local `/posts/*` cross-reference cards and external OpenGraph previews.
- **In-Place FLIP Image Lightbox (`src/scripts/lightbox.js`)**: Click any article illustration, SVG architecture diagram, or unfurled tweet grid photo to animate smoothly from its layout bounding box into a dark-glass stage, supporting multi-image keyboard/swipe navigation, double-tap / wheel / pinch `1x ~ 3.6x` detail zoom & pan, and iOS-style swipe-down dismissal.

### 5. Zero-Database Visual Studio (`/admin`) & Social Card Customizer
- Authenticates via a same-origin GitHub OAuth Worker gateway and commits directly through the GitHub REST API:
  - **Side-by-Side Editor**: Live Markdown/MDX preview (including unfurled cards and lightbox zoom), clipboard image upload, draft toggles, and taxonomy management;
  - **Fully Data-Driven Homepage, Projects, Tools & Playlist**: One-click GitHub metadata import, automatic demo video duration probing, and in-browser lossless WAV/FLAC to MP3 transcoding powered by `@breezystack/lamejs`;
  - **Social Share Card Editor**: Independently customize external link-preview titles, descriptions, and 4 cover modes (*clean live homepage preview / minimal icon-only card / Monet sky canvas / custom upload*) with an embedded dark-forum live preview and high-contrast Monet-badged Favicon generation.

### 6. Static Engineering & Edge Utilities
- **Static CJK Full-Text Search**: Powered by `pagefind --site dist --force-language zh`.
- **Dynamic Article OG Cards & Sitemap**: Generated at build time with **Satori + `@resvg/resvg-js`** (`/og/posts/<slug>.png`), alongside `/sitemap-index.xml`.
- **Live IP Purity Inspector (`/tools/ip`)**: Aggregates multi-source ASN, RIPEstat WHOIS, PeeringDB, and AI-gateway risk signals at the edge.

---

## Tech Stack & Project Structure

| Layer | Choice |
| --- | --- |
| Framework & Routing | Astro 7 (SSG static output + `ClientRouter` View Transitions) |
| Interactive Islands & Optical UI | React 19 + [Glisse](https://github.com/0kzh/glisse) (`patches/glisse@1.0.2.patch` for Clear Liquid Glass & 3x chromatic droplet refraction) |
| Content & Search | Markdown / MDX + Shiki dual-theme highlighting + Pagefind static CJK search |
| Media & OG Pipeline | Satori + `@resvg/resvg-js` (dynamic OG & adaptive icons), `@breezystack/lamejs` (client-side MP3 encoding) |
| Edge Gateway & Hosting | Cloudflare Workers + Static Assets (`wrangler.jsonc` + `scripts/cms-oauth-worker.js`) |
| Comments | Giscus (GitHub Discussions + high-contrast same-origin `/giscus/light.css` & `dark.css`) |

---

## Local Development

Requires **Node.js >= 22** and **pnpm**.

```bash
# 1. Install dependencies (automatically applies patches/glisse@1.0.2.patch)
pnpm install

# 2. Start Astro dev server (http://127.0.0.1:43123)
pnpm dev

# 3. Audit 24-hour contrast across desktop & mobile viewports (ensures ≥ 4.5:1)
pnpm check:sky

# 4. Build production static site + OG assets + Pagefind index
pnpm build

# 5. Preview production build locally with full Cloudflare Worker API emulation
node scripts/local-worker-preview.mjs
```

---

## Deployment (Cloudflare Workers)

Configured via [`wrangler.jsonc`](wrangler.jsonc) using **Cloudflare Workers + Static Assets**:
- **Build command**: `pnpm run build`
- **Deploy command**: `npx wrangler deploy`
- **Build environment**: `NODE_VERSION=22`
- **Runtime Secrets** (configured under Worker *Settings -> Variables and Secrets*):
  - `GITHUB_CLIENT_ID` & `GITHUB_CLIENT_SECRET`: For `/admin` GitHub OAuth login (callback URL: `https://<your-domain>/api/callback`).
  - Optional translation provider upgrades (works out of the box with zero keys via dual neural endpoints): `TRANSLATE_LLM_API_KEY` (with optional `TRANSLATE_LLM_BASE_URL` / `TRANSLATE_LLM_MODEL`) or `DEEPL_API_KEY`.

---

## License & Copyright

This repository uses **split licensing** for source code and original content:

- **Source Code**: Licensed under the [**MIT License**](./LICENSE). You are free to use, modify, and distribute the codebase with attribution.
- **Original Articles & Personal Brand Assets**: All written posts and essays under `src/content/`, as well as personal avatars and custom signature graphics, are **Copyright © Yoonkee** and licensed under [**CC BY-NC-SA 4.0 (Attribution-NonCommercial-ShareAlike 4.0 International)**](https://creativecommons.org/licenses/by-nc-sa/4.0/). Non-commercial sharing requires clear attribution and a link back to the original post; unauthorized commercial use or uncredited reposting is prohibited. If you fork this repository to build your own site, please remove the personal posts under `src/content/posts/` and replace the profile details in `src/data/site.json`.

## Acknowledgements

- Liquid Glass optical refraction primitives and UI controls powered by [Glisse](https://github.com/0kzh/glisse) (MIT License, Copyright © Kelvin Zhang).
