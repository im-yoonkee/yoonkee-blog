import fs from "node:fs";
import path from "node:path";
import { categoryLabel, site } from "../config";

export interface UnfurlMedia {
  kind: "photo" | "video" | "gif";
  url: string;
  poster?: string;
  width?: number;
  height?: number;
}

export interface UnfurlQuote {
  url: string;
  authorName?: string;
  authorHandle?: string;
  authorAvatar?: string;
  verified?: boolean;
  publishedAt?: string;
  description?: string;
  media?: UnfurlMedia[];
}

export interface UnfurlData {
  kind: "x" | "github" | "internal" | "web";
  url: string;
  title?: string;
  description?: string;
  siteName?: string;
  domain?: string;
  favicon?: string;
  image?: string;
  // X 推文专属字段
  authorName?: string;
  authorHandle?: string;
  authorAvatar?: string;
  verified?: boolean;
  publishedAt?: string;
  media?: UnfurlMedia[];
  quote?: UnfurlQuote;
  stats?: {
    replies?: number;
    retweets?: number;
    likes?: number;
    views?: number;
  };
  // GitHub 仓库专属字段
  repoFullName?: string;
  language?: string;
  stars?: number;
  forks?: number;
  license?: string;
  pushedAt?: string;
  // 站内内容专属字段
  badge?: string;
}

interface HastElement {
  type: "element";
  tagName: string;
  properties: Record<string, unknown>;
  children: Array<HastElement | { type: "text"; value: string }>;
}

const CACHE_FILE = path.join(process.cwd(), "src/data/unfurl-cache.json");

export const LANG_COLORS: Record<string, string> = {
  TypeScript: "#3178c6",
  JavaScript: "#f1e05a",
  Python: "#3572A5",
  Rust: "#dea584",
  Go: "#00ADD8",
  Astro: "#ff5a03",
  HTML: "#e34c26",
  CSS: "#563d7c",
  Shell: "#89e051",
  Vue: "#41b883",
  Svelte: "#ff3e00",
  Java: "#b07219",
  Kotlin: "#A97BFF",
  Swift: "#F05138",
  C: "#555555",
  "C++": "#f34b7d",
  "C#": "#178600",
  MDX: "#fcb32c",
  Dart: "#00B4AB",
  Ruby: "#701516",
  PHP: "#4F5D95",
};

let memCache: Record<string, UnfurlData> | null = null;
const inflight = new Map<string, Promise<UnfurlData | null>>();

function getCache(): Record<string, UnfurlData> {
  if (memCache) return memCache;
  try {
    memCache = fs.existsSync(CACHE_FILE)
      ? JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")) || {}
      : {};
  } catch {
    memCache = {};
  }
  return memCache!;
}

function saveCacheEntry(url: string, entry: UnfurlData) {
  const cache = getCache();
  cache[url] = entry;
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    fs.writeFileSync(CACHE_FILE, `${JSON.stringify(cache, null, 2)}\n`, "utf8");
  } catch {
    /* 只读构建环境忽略缓存写入失败 */
  }
}

function h(
  tagName: string,
  properties: Record<string, unknown> = {},
  children: Array<HastElement | { type: "text"; value: string } | string | null | undefined | false> = [],
): HastElement {
  const clean: Array<HastElement | { type: "text"; value: string }> = [];
  for (const child of children) {
    if (!child) continue;
    if (typeof child === "string") clean.push({ type: "text", value: child });
    else clean.push(child);
  }
  return { type: "element", tagName, properties, children: clean };
}

export function compactNum(n?: number): string {
  if (n == null || !Number.isFinite(n)) return "";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

// GitHub 仓库卡片专用小写数字简写（如 1.2k、38）
export function compactGhNum(n?: number): string {
  if (n == null || !Number.isFinite(n)) return "";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}m`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}

// 计算 GitHub 仓库相对更新时间文案（结合本地自然日跨日判断，避免昨晚推送今日仍显示“今天更新”）
export function formatUpdatedAgo(iso?: string): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const now = Date.now();
  const diffMs = Math.max(0, now - ts);
  const nowDay = new Date(now);
  const pushDay = new Date(ts);
  const startOfToday = new Date(nowDay.getFullYear(), nowDay.getMonth(), nowDay.getDate()).getTime();
  const startOfPush = new Date(pushDay.getFullYear(), pushDay.getMonth(), pushDay.getDate()).getTime();
  const calDays = Math.max(0, Math.round((startOfToday - startOfPush) / 86_400_000));

  if (diffMs < 3_600_000 && calDays === 0) return "刚刚更新";
  if (calDays === 0) return "今天更新";
  if (calDays === 1) return "昨天更新";
  if (calDays < 30) return `${calDays} 天前更新`;
  if (calDays < 365) return `${Math.floor(calDays / 30)} 个月前更新`;
  return `${Math.floor(calDays / 365)} 年前更新`;
}

// 拆分 owner/repo 仓库标识
export function splitRepoSlug(full?: string): { owner: string; repoName: string } {
  const clean = (full || "")
    .trim()
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, "")
    .replace(/\/$/, "");
  const idx = clean.indexOf("/");
  if (idx === -1) return { owner: "", repoName: clean };
  return { owner: clean.slice(0, idx), repoName: clean.slice(idx + 1) };
}

function shortDate(input?: string): string {
  if (!input) return "";
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return input;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function decodeEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

// 解析本地站内文章或短想法 Frontmatter
function resolveInternal(rawUrl: string): UnfurlData | null {
  let pathname = rawUrl;
  try {
    if (/^https?:\/\//i.test(rawUrl)) {
      const u = new URL(rawUrl);
      const siteHost = new URL(site.url).host;
      if (u.host !== siteHost && u.hostname !== "localhost" && u.hostname !== "127.0.0.1") return null;
      pathname = u.pathname;
    }
  } catch {
    return null;
  }

  const clean = pathname.replace(/\/$/, "");
  const postMatch = /^\/posts\/([a-z0-9-]+)$/i.exec(clean);
  if (!postMatch) return null;

  const slug = postMatch[1];
  const candidates = [
    path.join(process.cwd(), "src/content/posts", `${slug}.md`),
    path.join(process.cwd(), "src/content/posts", `${slug}.mdx`),
  ];

  const file = candidates.find((f) => fs.existsSync(f));
  if (!file) return null;

  const raw = fs.readFileSync(file, "utf8");
  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!fmMatch) return null;
  const [, fm, body] = fmMatch;

  const pick = (key: string) => {
    const m = new RegExp(`^${key}:\\s*(.+)$`, "m").exec(fm);
    return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
  };

  const title = pick("title");
  const desc = pick("description");
  const cat = pick("category");
  const dateStr = pick("date");
  const plainBody = body
    .replace(/```[\s\S]*?```/g, "")
    .replace(/[#>*_`[\]()]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  return {
    kind: "internal",
    url: clean,
    title: title || slug,
    description: desc || plainBody.slice(0, 110),
    badge: `${categoryLabel(cat || "notes")} · 站内文章`,
    siteName: site.title,
  };
}

async function fetchWithTimeout(url: string, headers: Record<string, string> = {}, ms = 12000): Promise<Response> {
  return fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; YoonkeeBlogUnfurl/1.0; +https://yoonkee.com)",
      Accept: "application/json, text/html;q=0.9, */*;q=0.8",
      ...headers,
    },
    signal: AbortSignal.timeout(ms),
  });
}

// 从推文多码率流中优先挑选 720p H.264 MP4，避免直接加载 25Mbps 4K 原片卡顿
function pickBestVideoUrl(v: any): string {
  const candidates: Array<{ url: string; bitrate: number }> = [];
  if (Array.isArray(v?.variants)) {
    for (const item of v.variants) {
      if (item?.content_type === "video/mp4" && typeof item.url === "string") {
        candidates.push({ url: item.url, bitrate: Number(item.bitrate) || 0 });
      }
    }
  } else if (Array.isArray(v?.formats)) {
    for (const item of v.formats) {
      if (item?.container === "mp4" && typeof item.url === "string") {
        candidates.push({ url: item.url, bitrate: Number(item.bitrate) || 0 });
      }
    }
  }
  if (candidates.length > 0) {
    const mid = candidates
      .filter((c) => c.bitrate > 0 && c.bitrate <= 3_600_000)
      .sort((a, b) => b.bitrate - a.bitrate);
    if (mid.length > 0) return mid[0].url;
    candidates.sort((a, b) => a.bitrate - b.bitrate);
    return candidates[0].url;
  }
  return v?.url || "";
}

function parseTweetMedia(rawMedia: any): UnfurlMedia[] {
  const media: UnfurlMedia[] = [];
  if (Array.isArray(rawMedia?.videos) && rawMedia.videos.length > 0) {
    const v = rawMedia.videos[0];
    media.push({
      kind: v.type === "gif" ? "gif" : "video",
      url: pickBestVideoUrl(v),
      poster: v.thumbnail_url,
      width: v.width,
      height: v.height,
    });
  } else if (Array.isArray(rawMedia?.photos)) {
    for (const p of rawMedia.photos.slice(0, 4)) {
      media.push({
        kind: "photo",
        url: p.url,
        width: p.width,
        height: p.height,
      });
    }
  }
  return media;
}

// 抓取 X / Twitter 推文公开数据（通过 FxTwitter 免密钥接口，含嵌套 Quote 引用推文）
async function fetchXCard(url: string, user: string, id: string): Promise<UnfurlData | null> {
  try {
    const res = await fetchWithTimeout(`https://api.fxtwitter.com/${user}/status/${id}`);
    if (!res.ok) return null;
    const json = await res.json();
    const t = json?.tweet;
    if (!t) return null;

    let quote: UnfurlQuote | undefined;
    if (t.quote) {
      const q = t.quote;
      const qHandle = q.author?.screen_name || "";
      quote = {
        url: q.url || (qHandle && q.id ? `https://x.com/${qHandle}/status/${q.id}` : url),
        authorName: q.author?.name || qHandle || "X",
        authorHandle: qHandle,
        authorAvatar: q.author?.avatar_url || "",
        verified: Boolean(q.author?.verification?.verified),
        publishedAt: shortDate(q.created_at),
        description: q.text || "",
        media: parseTweetMedia(q.media),
      };
    }

    return {
      kind: "x",
      url,
      authorName: t.author?.name || user,
      authorHandle: t.author?.screen_name || user,
      authorAvatar: t.author?.avatar_url || "",
      verified: Boolean(t.author?.verification?.verified),
      publishedAt: shortDate(t.created_at),
      description: t.text || "",
      media: parseTweetMedia(t.media),
      quote,
      stats: {
        replies: t.replies,
        retweets: t.retweets,
        likes: t.likes,
        views: t.views,
      },
    };
  } catch {
    return null;
  }
}

// 查找本地 projects.json 为未填 GitHub About 的自有仓库回退简介
function findLocalProjectDesc(fullName: string, repo: string): string {
  try {
    const pFile = path.join(process.cwd(), "src/data/projects.json");
    if (!fs.existsSync(pFile)) return "";
    const list = JSON.parse(fs.readFileSync(pFile, "utf8"));
    if (!Array.isArray(list)) return "";
    const hit = list.find((item: any) => {
      const r = String(item?.repo || "").trim().toLowerCase();
      return r === fullName.toLowerCase() || r === repo.toLowerCase() || r.endsWith(`/${repo.toLowerCase()}`);
    });
    return hit?.description ? String(hit.description) : "";
  } catch {
    return "";
  }
}

// 抓取 GitHub 仓库元数据
async function fetchGitHubCard(url: string, owner: string, repo: string): Promise<UnfurlData | null> {
  try {
    const res = await fetchWithTimeout(`https://api.github.com/repos/${owner}/${repo}`, {
      Accept: "application/vnd.github+json",
    });
    if (!res.ok) return null;
    const data = await res.json();
    const fullName = data.full_name || `${owner}/${repo}`;
    const spdx = data.license?.spdx_id;
    return {
      kind: "github",
      url,
      repoFullName: fullName,
      title: fullName,
      description: data.description || findLocalProjectDesc(fullName, repo) || "",
      authorAvatar: data.owner?.avatar_url || "",
      language: data.language || "",
      stars: data.stargazers_count,
      forks: data.forks_count,
      license: spdx && spdx !== "NOASSERTION" ? String(spdx) : undefined,
      pushedAt: data.pushed_at || data.updated_at || undefined,
      domain: "github.com",
    };
  } catch {
    return null;
  }
}

function matchMeta(html: string, keys: string[]): string {
  for (const key of keys) {
    const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=(["'])([\\s\\S]*?)\\1`, "i");
    const m1 = re1.exec(html);
    if (m1?.[2]) return decodeEntities(m1[2].trim());
    const re2 = new RegExp(`<meta[^>]+content=(["'])([\\s\\S]*?)\\1[^>]+(?:property|name)=["']${key}["']`, "i");
    const m2 = re2.exec(html);
    if (m2?.[2]) return decodeEntities(m2[2].trim());
  }
  return "";
}

// 抓取任意网页 OpenGraph 卡片信息
async function fetchWebCard(url: string): Promise<UnfurlData | null> {
  try {
    const parsed = new URL(url);
    const res = await fetchWithTimeout(url, { Accept: "text/html,application/xhtml+xml" });
    if (!res.ok) return null;
    const html = (await res.text()).slice(0, 90_000);
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    const title = matchMeta(html, ["og:title", "twitter:title"]) || (titleMatch ? decodeEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : parsed.hostname);
    const description = matchMeta(html, ["og:description", "twitter:description", "description"]);
    let image = matchMeta(html, ["og:image", "twitter:image"]);
    if (image && !/^https?:\/\//i.test(image)) {
      try {
        image = new URL(image, url).href;
      } catch {
        image = "";
      }
    }
    const siteName = matchMeta(html, ["og:site_name"]) || parsed.hostname.replace(/^www\./, "");
    return {
      kind: "web",
      url,
      title,
      description,
      image,
      siteName,
      domain: parsed.hostname.replace(/^www\./, ""),
      favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(parsed.hostname)}&sz=64`,
    };
  } catch {
    return null;
  }
}

export async function resolveUnfurl(url: string): Promise<UnfurlData | null> {
  const internal = resolveInternal(url);
  if (internal) return internal;

  const cache = getCache();
  if (cache[url]) return cache[url];

  if (inflight.has(url)) return inflight.get(url)!;

  const task = (async () => {
    let resolved: UnfurlData | null = null;
    const xMatch = /^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/([A-Za-z0-9_]+)\/status\/(\d+)/i.exec(url);
    const ghMatch = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/?$/i.exec(url);

    if (xMatch) {
      resolved = await fetchXCard(url, xMatch[1], xMatch[2]);
    } else if (ghMatch && !["settings", "orgs", "topics", "marketplace", "explore"].includes(ghMatch[1].toLowerCase())) {
      resolved = await fetchGitHubCard(url, ghMatch[1], ghMatch[2]);
    } else if (/^https?:\/\//i.test(url)) {
      resolved = await fetchWebCard(url);
    }

    if (resolved) {
      saveCacheEntry(url, resolved);
    }
    return resolved;
  })();

  inflight.set(url, task);
  try {
    return await task;
  } finally {
    inflight.delete(url);
  }
}

function svgIcon(pathD: string, size = 16, filled = false): HastElement {
  return h(
    "svg",
    {
      viewBox: "0 0 24 24",
      width: String(size),
      height: String(size),
      fill: filled ? "currentColor" : "none",
      stroke: filled ? "none" : "currentColor",
      "stroke-width": filled ? undefined : "1.8",
      "stroke-linecap": filled ? undefined : "round",
      "stroke-linejoin": filled ? undefined : "round",
      "aria-hidden": "true",
    },
    [h("path", { d: pathD })],
  );
}

function buildXMediaHast(media?: UnfurlMedia[]): HastElement | null {
  if (!media || media.length === 0) return null;
  const first = media[0];
  if (first.kind === "gif" || first.kind === "video") {
    return h(
      "div",
      {
        className: ["unfurl-x-media", "is-video"],
        "data-inline-video": first.url,
        "data-is-gif": first.kind === "gif" ? "1" : undefined,
      },
      [
        first.poster
          ? h("img", { src: first.poster, alt: "", loading: "lazy", decoding: "async" })
          : null,
        h(
          "button",
          {
            type: "button",
            className: ["unfurl-x-play"],
            "aria-label": first.kind === "gif" ? "播放 GIF" : "播放视频",
          },
          [svgIcon("M8 5.5v13l10.5-6.5L8 5.5z", 22, true)],
        ),
        first.kind === "gif" ? h("span", { className: ["unfurl-gif-tag"] }, ["GIF"]) : null,
      ],
    );
  }
  const count = media.length;
  return h(
    "div",
    { className: ["unfurl-x-media", "is-grid", `cols-${Math.min(count, 2)}`] },
    media.map((m) => h("img", { src: m.url, alt: "", loading: "lazy", decoding: "async" })),
  );
}

// 将解析后的元数据构建为语义化 HAST 节点（与前端 unfurl.js 结构完全一致）
export function buildUnfurlHast(url: string, data: UnfurlData | null): HastElement {
  // 若构建时离线未拿到外部元数据，输出带 data-unfurl 的骨架卡片交由浏览器实时补全
  if (!data) {
    let host = url;
    try {
      host = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      /* keep raw */
    }
    return h(
      "div",
      { className: ["unfurl-card", "unfurl-pending", "glass"], "data-unfurl": url },
      [
        h(
          "a",
          { className: ["unfurl-link-hit"], href: url, target: "_blank", rel: "noopener noreferrer" },
          [
            h("span", { className: ["unfurl-domain"] }, [host]),
            h("strong", { className: ["unfurl-title"] }, [url]),
          ],
        ),
      ],
    );
  }

  if (data.kind === "x") {
    const paragraphs = (data.description || "")
      .split(/\n+/)
      .filter(Boolean)
      .map((line) => h("p", { className: ["unfurl-x-line"] }, [line]));

    const mediaNode = buildXMediaHast(data.media);

    let quoteNode: HastElement | null = null;
    if (data.quote) {
      const q = data.quote;
      const qLines = (q.description || "")
        .split(/\n+/)
        .filter(Boolean)
        .map((line) => h("p", { className: ["unfurl-x-line"] }, [line]));
      quoteNode = h("div", { className: ["unfurl-x-quote"] }, [
        h(
          "a",
          { className: ["unfurl-x-quote-head"], href: q.url, target: "_blank", rel: "noopener noreferrer" },
          [
            q.authorAvatar
              ? h("img", { className: ["unfurl-x-quote-avatar"], src: q.authorAvatar, alt: "", width: "20", height: "20", loading: "lazy" })
              : h("span", { className: ["unfurl-x-quote-avatar", "is-fallback"] }, [(q.authorName || "X").slice(0, 1)]),
            h("strong", {}, [q.authorName || q.authorHandle || "X"]),
            q.verified !== false ? h("span", { className: ["unfurl-x-verified"], "aria-hidden": "true" }, ["✓"]) : null,
            h("span", { className: ["unfurl-x-handle"] }, [
              `@${q.authorHandle || ""}${q.publishedAt ? ` · ${q.publishedAt}` : ""}`,
            ]),
          ],
        ),
        qLines.length
          ? h(
              "a",
              { className: ["unfurl-x-quote-body"], href: q.url, target: "_blank", rel: "noopener noreferrer" },
              qLines,
            )
          : null,
        buildXMediaHast(q.media),
      ]);
    }

    const statsItems: HastElement[] = [];
    if (data.stats?.replies != null) {
      statsItems.push(
        h("span", { className: ["unfurl-stat"] }, [
          svgIcon("M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z", 15),
          compactNum(data.stats.replies),
        ]),
      );
    }
    if (data.stats?.retweets != null) {
      statsItems.push(
        h("span", { className: ["unfurl-stat"] }, [
          svgIcon("M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3", 15),
          compactNum(data.stats.retweets),
        ]),
      );
    }
    if (data.stats?.likes != null) {
      statsItems.push(
        h("span", { className: ["unfurl-stat"] }, [
          svgIcon("M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z", 15),
          compactNum(data.stats.likes),
        ]),
      );
    }
    if (data.stats?.views != null) {
      statsItems.push(
        h("span", { className: ["unfurl-stat"] }, [
          svgIcon("M18 20V10M12 20V4M6 20v-6", 15),
          compactNum(data.stats.views),
        ]),
      );
    }

    return h("div", { className: ["unfurl-card", "unfurl-x", "glass"] }, [
      h(
        "a",
        { className: ["unfurl-x-head"], href: data.url, target: "_blank", rel: "noopener noreferrer" },
        [
          data.authorAvatar
            ? h("img", { className: ["unfurl-x-avatar"], src: data.authorAvatar, alt: "", width: "40", height: "40", loading: "lazy" })
            : h("span", { className: ["unfurl-x-avatar", "is-fallback"] }, [(data.authorName || "X").slice(0, 1)]),
          h("div", { className: ["unfurl-x-author"] }, [
            h("div", { className: ["unfurl-x-name-row"] }, [
              h("strong", {}, [data.authorName || data.authorHandle || "X"]),
              data.verified !== false ? h("span", { className: ["unfurl-x-verified"], "aria-hidden": "true" }, ["✓"]) : null,
            ]),
            h("span", { className: ["unfurl-x-handle"] }, [
              `@${data.authorHandle || ""}${data.publishedAt ? ` · ${data.publishedAt}` : ""}`,
            ]),
          ]),
          h("span", { className: ["unfurl-x-logo"], "aria-label": "在 X 上查看" }, ["𝕏"]),
        ],
      ),
      paragraphs.length
        ? h(
            "a",
            { className: ["unfurl-x-body"], href: data.url, target: "_blank", rel: "noopener noreferrer" },
            paragraphs,
          )
        : null,
      mediaNode,
      quoteNode,
      statsItems.length
        ? h(
            "a",
            { className: ["unfurl-x-foot"], href: data.url, target: "_blank", rel: "noopener noreferrer" },
            statsItems,
          )
        : null,
    ]);
  }

  if (data.kind === "github") {
    const dotColor = (data.language && LANG_COLORS[data.language]) || "#8b949e";
    const { owner, repoName } = splitRepoSlug(data.repoFullName || data.title || data.url);
    const updatedText = formatUpdatedAgo(data.pushedAt);

    const octoIcon = h(
      "svg",
      {
        className: ["gh-repo-octo"],
        viewBox: "0 0 24 24",
        width: "24",
        height: "24",
        fill: "currentColor",
        "aria-hidden": "true",
      },
      [
        h("path", {
          d: "M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.1.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.7 5.39-5.27 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.67.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z",
        }),
      ],
    );

    const arrowIcon = h(
      "svg",
      {
        className: ["gh-repo-arrow"],
        viewBox: "0 0 16 16",
        width: "16",
        height: "16",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.65",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true",
      },
      [h("path", { d: "M4.5 11.5 11.5 4.5M5.75 4.5h5.75v5.75" })],
    );

    const starIcon = h(
      "svg",
      { viewBox: "0 0 16 16", width: "14", height: "14", fill: "currentColor", "aria-hidden": "true" },
      [h("path", { d: "M8 1.3l1.95 3.95 4.36.63-3.15 3.07.74 4.34L8 11.24l-3.9 2.05.74-4.34L1.69 5.88l4.36-.63L8 1.3z" })],
    );

    const forkIcon = h(
      "svg",
      { viewBox: "0 0 16 16", width: "14", height: "14", fill: "currentColor", "aria-hidden": "true" },
      [
        h("path", {
          d: "M5 5.372v.878c0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75v-.878a2.25 2.25 0 1 1 1.5 0v.878a2.25 2.25 0 0 1-2.25 2.25h-1.5v2.128a2.251 2.251 0 1 1-1.5 0V8.5h-1.5A2.25 2.25 0 0 1 3.5 6.25v-.878a2.25 2.25 0 1 1 1.5 0ZM5 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Zm6.75.75a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm-3 8.75a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Z",
        }),
      ],
    );

    const metaItems: HastElement[] = [];
    if (data.language) {
      metaItems.push(
        h("span", { className: ["gh-repo-meta-item", "gh-repo-lang"], "data-gh-lang": "" }, [
          h("i", { className: ["gh-repo-lang-dot"], style: `background:${dotColor}` }),
          h("span", { "data-gh-lang-name": "" }, [data.language]),
        ]),
      );
    }
    if (data.stars != null) {
      metaItems.push(
        h("span", { className: ["gh-repo-meta-item"] }, [
          starIcon,
          h("span", { "data-gh-stars": "" }, [compactGhNum(data.stars)]),
        ]),
      );
    }
    if (data.forks != null) {
      metaItems.push(
        h("span", { className: ["gh-repo-meta-item"] }, [
          forkIcon,
          h("span", { "data-gh-forks": "" }, [compactGhNum(data.forks)]),
        ]),
      );
    }
    if (data.license) {
      metaItems.push(h("span", { className: ["gh-repo-meta-item"] }, [data.license]));
    }
    if (updatedText) {
      metaItems.push(
        h("span", { className: ["gh-repo-meta-item"], "data-gh-pushed": data.pushedAt }, [updatedText]),
      );
    }

    const ghSlug = owner && repoName ? `${owner}/${repoName}` : undefined;
    return h(
      "a",
      {
        className: ["gh-repo-card", "unfurl-gh-card"],
        "data-gh-repo": ghSlug,
        href: data.url,
        target: "_blank",
        rel: "noopener noreferrer",
      },
      [
        h("div", { className: ["gh-repo-head"] }, [
          octoIcon,
          h(
            "span",
            { className: ["gh-repo-slug"] },
            owner
              ? [
                  h("span", { className: ["gh-repo-owner"] }, [`${owner} / `]),
                  h("strong", { className: ["gh-repo-name"] }, [repoName]),
                ]
              : [h("strong", { className: ["gh-repo-name"] }, [repoName || data.url])],
          ),
          arrowIcon,
        ]),
        data.description ? h("p", { className: ["gh-repo-desc"] }, [data.description]) : null,
        metaItems.length ? h("div", { className: ["gh-repo-meta"] }, metaItems) : null,
      ],
    );
  }

  if (data.kind === "internal") {
    return h("div", { className: ["unfurl-card", "unfurl-internal", "glass"] }, [
      h("a", { className: ["unfurl-internal-inner"], href: data.url }, [
        data.badge ? h("span", { className: ["unfurl-kicker"] }, [data.badge]) : null,
        h("strong", { className: ["unfurl-title"] }, [data.title || data.url]),
        data.description ? h("p", { className: ["unfurl-desc"] }, [data.description]) : null,
      ]),
    ]);
  }

  // 通用网页 OpenGraph 预览卡
  return h(
    "div",
    { className: ["unfurl-card", "unfurl-web", "glass", data.image ? "has-cover" : "is-compact"] },
    [
      h(
        "a",
        { className: ["unfurl-web-inner"], href: data.url, target: "_blank", rel: "noopener noreferrer" },
        [
          data.image
            ? h("div", { className: ["unfurl-web-cover"] }, [
                h("img", { src: data.image, alt: "", loading: "lazy", decoding: "async" }),
              ])
            : null,
          h("div", { className: ["unfurl-web-copy"] }, [
            h("div", { className: ["unfurl-web-source"] }, [
              data.favicon
                ? h("img", { className: ["unfurl-favicon"], src: data.favicon, alt: "", width: "16", height: "16", loading: "lazy" })
                : null,
              h("span", { className: ["unfurl-domain"] }, [data.siteName || data.domain || data.url]),
            ]),
            h("strong", { className: ["unfurl-title"] }, [data.title || data.url]),
            data.description ? h("p", { className: ["unfurl-desc"] }, [data.description]) : null,
          ]),
        ],
      ),
    ],
  );
}
