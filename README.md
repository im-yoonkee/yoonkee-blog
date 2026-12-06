# Yoonkee Blog

**线上站点**：<https://yoonkee.com> · **源码仓库**：<https://github.com/im-yoonkee/yoonkee-blog>

基于 **Astro 7 + React 19 + Glisse + Cloudflare Workers** 构建的中文个人技术博客。全站采用零数据库（Git-backed）架构，所有文章、项目、工具、歌单与站点配置均以纯文本与静态资源形式存储在仓库中，内置在线可视化管理工作区（`/admin`），推送 `main` 分支即可自动触发边缘构建上线。

---

## 核心特性

### 1. 全天候动态天空与 `4.6:1` 对比度闭环
- **实时天色引擎（`src/scripts/sky.js`）**：基于 OKLab 色彩空间的 10 组全天关键帧平滑插值出天顶、中天与地平线渐变，联动太阳、月亮、云层与随时间切换姿态（伸懒腰、敲代码、看夕阳、打呼噜）的陪伴小猫。
- **自动可读性校准**：每次计算天色时自动在画布多点采样并校验叠色对比度，确保全天 `1440` 分钟、任意视口下的文字对比度均不低于 WCAG AA（`≥ 4.6:1`）。
- **独立时钟与天色抽屉**：支持通过顶栏调光按钮或首页时钟唤起天色抽屉，在「自动 / 正午 / 午夜 / 自由拖动时刻」之间实时切换背景氛围，首页时钟始终独立显示访客真实本地时间。

### 2. 实底阅读纸面 × 液态玻璃交互控件
- **阅读层与控件层分离**：长文正文采用低眩光柔和道林纸面卡片（`.prose-card`），评论区与相邻文章导航采用与文章列表页一致的极简分割线排版，杜绝毛玻璃背景干扰长文阅读。
- **光学折射导航与抽屉**：基于 [Glisse](https://github.com/0kzh/glisse) 定制 SVG 位移折射贴图与弹簧凸透镜：
  - **桌面端（`≥ 768px`）**：顶部 `44px` 黄金比例三段式 `Toolbar`（左侧品牌 Logo 与标题、中部折射透镜分段导航、右侧全局搜索与天色按钮）；
  - **移动端（`< 768px`）**：底部可自动“卷铺盖”收拢/展开的图标 `TabBar` 与对称悬浮圆钮；
  - **全局抽屉**：支持 `⌘K` / `Ctrl+K` 唤起且自适应移动端软键盘抬升的搜索抽屉（`SearchSheet`）、全天色渐变放大滑条抽屉（`SkySheet`）与音乐播放器抽屉（`MusicSheet`）。

### 3. 双模跨页持久化播放器与飘烟歌词
- **切页不断连**：左下角音乐播放器通过 Astro `ClientRouter` 的 `transition:persist` 跨页持久化，在站内任意跳转不会中断播放。
- **本地音频 + Spotify 双引擎**：支持无缝切换仓库内置曲目（`public/audio/`）与 Spotify Web Playback SDK（纯前端 Web Crypto PKCE 授权拉取个人歌单），配左下角无遮挡飘烟歌词舞台（`pointer-events: none`）与 `/api/lyrics` 多源同步 LRC 歌词检索。

### 4. 单行链接自动展开与全站统一仓库卡片
- **构建期 + 运行时双端展开（`src/lib/unfurl.ts` / `src/scripts/unfurl.js`）**：在 Markdown 正文中单独成行放置 URL 即可自动渲染富媒体卡片，解析结果落盘缓存于 `src/data/unfurl-cache.json`：
  - **GitHub 仓库链接**：全站（文章内嵌、首页精选项目、作品页、后台预览）统一展示定制单层仓库卡片（圆形 Octocat 标志、`owner / repo`、简介、语言色点、Star/Fork 简写、开源协议与实时校准的相对更新时间）；
  - **X / Twitter 推文链接**：自动解析正文、多图网格、嵌套引用推文（Quote）并优选 `≤ 3.6Mbps` 720p MP4 视频流，线上通过同域 `/api/media` 支持 `Range` 流式代理播放；
  - **站内路径与任意网页**：站内 `/posts/*` 直接读取本地 Frontmatter 生成互引卡，外部网页自动提取 OpenGraph 元数据，全站站外链接默认新标签页安全打开。

### 5. 零数据库可视化管理后台（`/admin`）
- 通过同域 GitHub OAuth 网关完成授权后，由浏览器直接通过 GitHub API 读写仓库文件并生成 Commit：
  - **文章与关于页编辑**：支持并排实时预览（含单行链接卡片预览）、粘贴截图自动上传、草稿开关与分类标签管理；
  - **项目、工具箱与歌单管理**：支持一键输入 GitHub 仓库地址拉取元数据、上传演示视频自动测算时长、上传 WAV/FLAC 等无损音频并在浏览器内通过 `@breezystack/lamejs` 实时转码压缩为轻量 MP3；
  - **全局站点设置**：可视化修改站点品牌 Logo（同步生效于顶栏左侧与浏览器 Favicon）、增删排序全局导航菜单、自定义作品分类筛选栏、各栏目导语文案及 Giscus / Spotify / Umami 集成参数。

### 6. 开箱即用的静态工程化与内置工具
- **中文全文检索**：构建末尾通过 `pagefind --site dist --force-language zh` 生成纯静态中文分词索引（开发模式下自动回退 `/search-index.json`）。
- **动态分享封面与站点地图**：通过 **Satori + `@resvg/resvg-js`** 为每篇文章构建期生成专属 PNG OpenGraph 分享卡（`/og/posts/<slug>.png`），内置 `/sitemap-index.xml` 自动生成。
- **站内实用工具（`/tools/ip`）**：内置基于边缘 Worker 并发聚合多源 ASN、RIPEstat WHOIS、PeeringDB 与 AI 网关风险评估的实时 IP 纯净度检测工具。

---

## 技术栈与目录结构

| 层级 | 选型 |
| --- | --- |
| 框架与渲染 | Astro 7（SSG 静态输出 + `ClientRouter` 视图过渡） |
| 交互岛屿与光学 UI | React 19 + [Glisse](https://github.com/0kzh/glisse)（`patches/glisse@1.0.2.patch` 双端光学一致性补丁） |
| 内容与检索 | Markdown / MDX + Shiki 双主题高亮 + Pagefind 中文静态检索 |
| 媒体与封面管线 | Satori + `@resvg/resvg-js`（OG 图生成）、`@breezystack/lamejs`（前端音频 MP3 编码） |
| 边缘网关与托管 | Cloudflare Workers + Static Assets（`wrangler.jsonc` + `scripts/cms-oauth-worker.js`） |
| 评论系统 | Giscus（GitHub Discussions 存储 + `/giscus/light.css` & `dark.css` 同域定制主题） |

```text
yoonkee-blog/
├── public/                     # 静态资源（字体子集、艺术素材、音频、海报、Giscus 主题 CSS）
├── patches/                    # pnpm 依赖补丁（Glisse 跨系统透明度一致性）
├── scripts/
│   ├── cms-oauth-worker.js     # Cloudflare Worker 边缘路由（OAuth、媒体代理、IP 情报、LRC 歌词、Giscus CORS）
│   ├── local-worker-preview.mjs# 本地完整模拟 Worker + dist 静态资源的预览服务器
│   ├── check-sky.mjs           # 全天 1440 分钟双端视口文字对比度自动化扫描脚本
│   └── new-post.mjs            # 命令行快速创建文章草稿脚本
├── src/
│   ├── components/             # Astro 静态组件与 React 液态玻璃交互岛屿
│   ├── content/
│   │   ├── posts/              # 博客文章（.md / .mdx）
│   │   └── pages/              # 独立内容页（如 about.md）
│   ├── data/                   # 唯一结构化数据源（site.json / projects.json / tools.json / music.json / unfurl-cache.json）
│   ├── layouts/                # 全局基础布局 Base.astro（SEO、天色内联初始化、视图过渡零闪烁同步）
│   ├── lib/                    # Markdown 编译插件、单行链接展开器、项目实时元数据加载
│   ├── pages/                  # 页面路由（首页、文章、作品、工具箱、归档、标签、搜索、/admin 后台、OG 接口）
│   ├── scripts/                # 客户端脚本（天色引擎、天体小猫、Giscus 联动、后台工作区核心）
│   └── styles/                 # 全局设计令牌与样式（global.css / sheets.css / bgm.css / admin.css）
└── wrangler.jsonc              # Cloudflare Workers + Static Assets 部署配置
```

---

## 本地开发与构建

环境要求：**Node.js >= 22** 与 **pnpm**。

```bash
# 1. 安装依赖
pnpm install

# 2. 启动 Astro 开发服务器（默认 http://127.0.0.1:43123）
pnpm dev

# 3. 扫描校验全天时段与双端视口对比度（确保 ≥ 4.5:1）
pnpm check:sky

# 4. 执行生产构建（Astro 静态生成 + Pagefind 中文索引）
pnpm build

# 5. 本地完整预览生产产物与 Cloudflare Worker 边缘 API 路由
node scripts/local-worker-preview.mjs
```

### 写作与调试快捷方式
- **在线写作**：访问 `/admin`（本地开发时支持直连本地项目或沙盒演示，线上通过 GitHub 账号一键登录）。
- **命令行新建草稿**：执行 `pnpm new my-post-slug`，将在 `src/content/posts/` 下生成带标准 Frontmatter 的 Markdown 草稿；代码块语言后添加 `ln`（如 ```` ```ts ln ````）可开启行号。
- **天色时刻预览**：在任意页面 URL 后追加 `?t=06:47`、`?t=12:04` 或 `?t=00:00` 可在单次访问中锁定对应时刻的天色，便于视觉调试。

---

## 部署指南（Cloudflare Workers）

本项目通过 **Cloudflare Workers Builds** 部署，配置文件位于根目录 [`wrangler.jsonc`](wrangler.jsonc)：
- 绝大多数静态页面与资源（`./dist`）由 Cloudflare Static Assets 在边缘节点直接返回；
- 仅 `/api/*`（GitHub OAuth 握手、推文媒体流代理、IP 纯净度聚合、同步歌词检索）与 `/giscus/*`（评论区主题样式跨域头注入）进入 [`scripts/cms-oauth-worker.js`](scripts/cms-oauth-worker.js)。

### 1. 构建配置
- **构建命令**：`pnpm run build`
- **部署命令**：`npx wrangler deploy`
- **构建环境变量**：`NODE_VERSION=22`

### 2. 运行时密钥（Variables and Secrets）
若需在线使用 `/admin` 管理后台的 GitHub 登录能力，请在 GitHub `Settings -> Developer settings -> OAuth Apps` 创建应用（Authorization callback URL 设为 `https://<你的域名>/api/callback`），并在 Cloudflare Worker 的 **Settings -> Variables and Secrets** 中添加：
- **GITHUB_CLIENT_ID** / **GITHUB_CLIENT_SECRET**：用于 `/admin` 后台 GitHub OAuth 登录授权；
- **可选全站自动互译升级密钥**（默认无需配置任何密钥即可通过 `/api/translate` 双源神经翻译引擎开箱即用）：
  - 若需升级为大模型翻译：配置 `TRANSLATE_LLM_API_KEY`（可选配 `TRANSLATE_LLM_BASE_URL` 与 `TRANSLATE_LLM_MODEL`）；
  - 若需升级为 DeepL 翻译：配置 `DEEPL_API_KEY`（自动识别 `:fx` 免费版与 Pro 端点）。

`wrangler.jsonc` 已默认开启 `"keep_vars": true`，后续代码推送部署不会覆盖控制台已配置的环境变量。其余站点信息（域名、Logo、导航栏、Giscus 评论参数、Spotify Client ID、Umami 统计等）均可直接在 [`src/data/site.json`](src/data/site.json) 或线上 `/admin`「站点设置」页面中维护。

---

## 致谢

- 液态玻璃折射材质与交互组件基于 [Glisse](https://github.com/0kzh/glisse)（MIT License, Copyright © Kelvin Zhang）。
