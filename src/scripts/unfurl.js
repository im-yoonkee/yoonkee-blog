const LANG_COLORS = {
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

function esc(str) {
  return String(str ?? "").replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch],
  );
}

function compactNum(n) {
  if (n == null || !Number.isFinite(n)) return "";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

function compactGhNum(n) {
  if (n == null || !Number.isFinite(n)) return "";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}m`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}

function formatUpdatedAgo(iso, lang) {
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
  const isEn = lang === "en" || (typeof document !== "undefined" && document.documentElement.dataset.lang === "en");
  if (isEn) {
    if (diffMs < 3_600_000 && calDays === 0) return "Updated just now";
    if (calDays === 0) return "Updated today";
    if (calDays === 1) return "Updated yesterday";
    if (calDays < 30) return `Updated ${calDays}d ago`;
    if (calDays < 365) return `Updated ${Math.floor(calDays / 30)}mo ago`;
    return `Updated ${Math.floor(calDays / 365)}y ago`;
  }
  if (diffMs < 3_600_000 && calDays === 0) return "刚刚更新";
  if (calDays === 0) return "今天更新";
  if (calDays === 1) return "昨天更新";
  if (calDays < 30) return `${calDays} 天前更新`;
  if (calDays < 365) return `${Math.floor(calDays / 30)} 个月前更新`;
  return `${Math.floor(calDays / 365)} 年前更新`;
}

function splitRepoSlug(full) {
  const clean = String(full || "")
    .trim()
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, "")
    .replace(/\/$/, "");
  const idx = clean.indexOf("/");
  if (idx === -1) return { owner: "", repoName: clean };
  return { owner: clean.slice(0, idx), repoName: clean.slice(idx + 1) };
}

function shortDate(input) {
  if (!input) return "";
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return String(input);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isLocalDev() {
  return location.hostname === "localhost" || location.hostname === "127.0.0.1";
}

// 线上环境自动通过同域 Cloudflare Worker /api/media 代理 twimg 媒体，解决防追踪拦截与跨境连接问题
function proxyMediaUrl(rawUrl) {
  if (!rawUrl || isLocalDev()) return rawUrl;
  try {
    const u = new URL(rawUrl);
    if (["video.twimg.com", "pbs.twimg.com", "abs.twimg.com"].includes(u.hostname)) {
      return `/api/media?u=${encodeURIComponent(rawUrl)}`;
    }
  } catch {
    /* ignore */
  }
  return rawUrl;
}

// 优选 720p H.264 MP4 流，避免 25Mbps 4K 原片缓冲卡顿
function pickBestVideoUrl(v) {
  const candidates = [];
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

function parseFxMedia(rawMedia) {
  const list = [];
  if (Array.isArray(rawMedia?.videos) && rawMedia.videos.length > 0) {
    const v = rawMedia.videos[0];
    list.push({
      kind: v.type === "gif" ? "gif" : "video",
      url: pickBestVideoUrl(v),
      poster: v.thumbnail_url,
    });
  } else if (Array.isArray(rawMedia?.photos)) {
    for (const p of rawMedia.photos.slice(0, 4)) {
      list.push({ kind: "photo", url: p.url });
    }
  }
  return list;
}

function renderMediaHtml(media) {
  if (!Array.isArray(media) || !media.length) return "";
  const first = media[0];
  if (first.kind === "gif" || first.kind === "video") {
    const isGif = first.kind === "gif";
    const posterSrc = proxyMediaUrl(first.poster || "");
    return `<div class="unfurl-x-media is-video" data-inline-video="${esc(first.url)}"${isGif ? ' data-is-gif="1"' : ""}>
      ${posterSrc ? `<img src="${esc(posterSrc)}" data-raw-src="${esc(first.poster || "")}" alt="" loading="lazy" decoding="async" />` : ""}
      <button type="button" class="unfurl-x-play" aria-label="${isGif ? "播放 GIF" : "播放视频"}">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5L8 5.5z"></path></svg>
      </button>
      ${isGif ? '<span class="unfurl-gif-tag">GIF</span>' : ""}
    </div>`;
  }
  const cols = Math.min(media.length, 2);
  return `<div class="unfurl-x-media is-grid cols-${cols}">
    ${media.map((m) => `<img src="${esc(proxyMediaUrl(m.url))}" data-raw-src="${esc(m.url)}" alt="" loading="lazy" decoding="async" />`).join("")}
  </div>`;
}

export function renderCardHtml(data) {
  if (data.kind === "x") {
    const lines = String(data.description || "")
      .split(/\n+/)
      .filter(Boolean)
      .map((line) => `<p class="unfurl-x-line">${esc(line)}</p>`)
      .join("");

    let quoteHtml = "";
    if (data.quote) {
      const q = data.quote;
      const qLines = String(q.description || "")
        .split(/\n+/)
        .filter(Boolean)
        .map((line) => `<p class="unfurl-x-line">${esc(line)}</p>`)
        .join("");
      const qAvatar = proxyMediaUrl(q.authorAvatar || "");
      quoteHtml = `<div class="unfurl-x-quote">
        <a class="unfurl-x-quote-head" href="${esc(q.url)}" target="_blank" rel="noopener noreferrer">
          ${
            qAvatar
              ? `<img class="unfurl-x-quote-avatar" src="${esc(qAvatar)}" data-raw-src="${esc(q.authorAvatar || "")}" alt="" width="20" height="20" loading="lazy" />`
              : `<span class="unfurl-x-quote-avatar is-fallback">${esc((q.authorName || "X").slice(0, 1))}</span>`
          }
          <strong>${esc(q.authorName || q.authorHandle || "X")}</strong>
          ${q.verified !== false ? '<span class="unfurl-x-verified" aria-hidden="true">✓</span>' : ""}
          <span class="unfurl-x-handle">@${esc(q.authorHandle || "")}${q.publishedAt ? ` · ${esc(q.publishedAt)}` : ""}</span>
        </a>
        ${qLines ? `<a class="unfurl-x-quote-body" href="${esc(q.url)}" target="_blank" rel="noopener noreferrer">${qLines}</a>` : ""}
        ${renderMediaHtml(q.media)}
      </div>`;
    }

    const stats = [];
    if (data.stats?.replies != null) {
      stats.push(
        `<span class="unfurl-stat"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path></svg>${esc(compactNum(data.stats.replies))}</span>`,
      );
    }
    if (data.stats?.retweets != null) {
      stats.push(
        `<span class="unfurl-stat"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3"></path></svg>${esc(compactNum(data.stats.retweets))}</span>`,
      );
    }
    if (data.stats?.likes != null) {
      stats.push(
        `<span class="unfurl-stat"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg>${esc(compactNum(data.stats.likes))}</span>`,
      );
    }
    if (data.stats?.views != null) {
      stats.push(
        `<span class="unfurl-stat"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 20V10M12 20V4M6 20v-6"></path></svg>${esc(compactNum(data.stats.views))}</span>`,
      );
    }

    const avatarSrc = proxyMediaUrl(data.authorAvatar || "");
    return `<div class="unfurl-card unfurl-x glass">
      <a class="unfurl-x-head" href="${esc(data.url)}" target="_blank" rel="noopener noreferrer">
        ${
          avatarSrc
            ? `<img class="unfurl-x-avatar" src="${esc(avatarSrc)}" data-raw-src="${esc(data.authorAvatar || "")}" alt="" width="40" height="40" loading="lazy" />`
            : `<span class="unfurl-x-avatar is-fallback">${esc((data.authorName || "X").slice(0, 1))}</span>`
        }
        <div class="unfurl-x-author">
          <div class="unfurl-x-name-row">
            <strong>${esc(data.authorName || data.authorHandle || "X")}</strong>
            ${data.verified !== false ? '<span class="unfurl-x-verified" aria-hidden="true">✓</span>' : ""}
          </div>
          <span class="unfurl-x-handle">@${esc(data.authorHandle || "")}${data.publishedAt ? ` · ${esc(data.publishedAt)}` : ""}</span>
        </div>
        <span class="unfurl-x-logo" aria-label="在 X 上查看">𝕏</span>
      </a>
      ${lines ? `<a class="unfurl-x-body" href="${esc(data.url)}" target="_blank" rel="noopener noreferrer">${lines}</a>` : ""}
      ${renderMediaHtml(data.media)}
      ${quoteHtml}
      ${stats.length ? `<a class="unfurl-x-foot" href="${esc(data.url)}" target="_blank" rel="noopener noreferrer">${stats.join("")}</a>` : ""}
    </div>`;
  }

  if (data.kind === "github") {
    const dotColor = (data.language && LANG_COLORS[data.language]) || "#8b949e";
    const { owner, repoName } = splitRepoSlug(data.repoFullName || data.title || data.url);
    const updatedText = formatUpdatedAgo(data.pushedAt);
    const meta = [];
    if (data.language) {
      meta.push(
        `<span class="gh-repo-meta-item gh-repo-lang" data-gh-lang><i class="gh-repo-lang-dot" style="background:${esc(dotColor)}"></i><span data-gh-lang-name>${esc(data.language)}</span></span>`,
      );
    }
    if (data.stars != null) {
      meta.push(
        `<span class="gh-repo-meta-item"><svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M8 1.3l1.95 3.95 4.36.63-3.15 3.07.74 4.34L8 11.24l-3.9 2.05.74-4.34L1.69 5.88l4.36-.63L8 1.3z"></path></svg><span data-gh-stars>${esc(compactGhNum(data.stars))}</span></span>`,
      );
    }
    if (data.forks != null) {
      meta.push(
        `<span class="gh-repo-meta-item"><svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M5 5.372v.878c0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75v-.878a2.25 2.25 0 1 1 1.5 0v.878a2.25 2.25 0 0 1-2.25 2.25h-1.5v2.128a2.251 2.251 0 1 1-1.5 0V8.5h-1.5A2.25 2.25 0 0 1 3.5 6.25v-.878a2.25 2.25 0 1 1 1.5 0ZM5 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Zm6.75.75a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm-3 8.75a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Z"></path></svg><span data-gh-forks>${esc(compactGhNum(data.forks))}</span></span>`,
      );
    }
    if (data.license) {
      meta.push(`<span class="gh-repo-meta-item">${esc(data.license)}</span>`);
    }
    if (updatedText) {
      meta.push(`<span class="gh-repo-meta-item" data-gh-pushed="${esc(data.pushedAt || "")}">${esc(updatedText)}</span>`);
    }
    const ghSlugAttr = owner && repoName ? ` data-gh-repo="${esc(`${owner}/${repoName}`)}"` : "";
    return `<a class="gh-repo-card unfurl-gh-card"${ghSlugAttr} href="${esc(data.url)}" target="_blank" rel="noopener noreferrer">
      <div class="gh-repo-head">
        <svg class="gh-repo-octo" viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.1.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.7 5.39-5.27 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.67.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z"></path></svg>
        <span class="gh-repo-slug">${owner ? `<span class="gh-repo-owner">${esc(owner)} / </span><strong class="gh-repo-name">${esc(repoName)}</strong>` : `<strong class="gh-repo-name">${esc(repoName || data.url)}</strong>`}</span>
        <svg class="gh-repo-arrow" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 11.5 11.5 4.5M5.75 4.5h5.75v5.75"></path></svg>
      </div>
      ${data.description ? `<p class="gh-repo-desc">${esc(data.description)}</p>` : ""}
      ${meta.length ? `<div class="gh-repo-meta">${meta.join("")}</div>` : ""}
    </a>`;
  }

  const hasCover = Boolean(data.image);
  return `<div class="unfurl-card unfurl-web glass ${hasCover ? "has-cover" : "is-compact"}">
    <a class="unfurl-web-inner" href="${esc(data.url)}" target="_blank" rel="noopener noreferrer">
      ${hasCover ? `<div class="unfurl-web-cover"><img src="${esc(data.image)}" alt="" loading="lazy" decoding="async" /></div>` : ""}
      <div class="unfurl-web-copy">
        <div class="unfurl-web-source">
          ${data.favicon ? `<img class="unfurl-favicon" src="${esc(data.favicon)}" alt="" width="16" height="16" loading="lazy" />` : ""}
          <span class="unfurl-domain">${esc(data.siteName || data.domain || data.url)}</span>
        </div>
        <strong class="unfurl-title">${esc(data.title || data.url)}</strong>
        ${data.description ? `<p class="unfurl-desc">${esc(data.description)}</p>` : ""}
      </div>
    </a>
  </div>`;
}

async function fetchLiveUnfurl(url) {
  const cacheKey = `unfurl:v3:${url}`;
  try {
    const cached = sessionStorage.getItem(cacheKey);
    if (cached) return JSON.parse(cached);
  } catch {
    /* ignore storage */
  }

  let result = null;
  const xMatch = /^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/([A-Za-z0-9_]+)\/status\/(\d+)/i.exec(url);
  const ghMatch = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/?$/i.exec(url);

  try {
    if (xMatch) {
      const res = await fetch(`https://api.fxtwitter.com/${xMatch[1]}/status/${xMatch[2]}`);
      if (res.ok) {
        const json = await res.json();
        const t = json?.tweet;
        if (t) {
          let quote;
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
              media: parseFxMedia(q.media),
            };
          }
          result = {
            kind: "x",
            url,
            authorName: t.author?.name || xMatch[1],
            authorHandle: t.author?.screen_name || xMatch[1],
            authorAvatar: t.author?.avatar_url || "",
            verified: Boolean(t.author?.verification?.verified),
            publishedAt: shortDate(t.created_at),
            description: t.text || "",
            media: parseFxMedia(t.media),
            quote,
            stats: {
              replies: t.replies,
              retweets: t.retweets,
              likes: t.likes,
              views: t.views,
            },
          };
        }
      }
    } else if (ghMatch) {
      const res = await fetch(`https://api.github.com/repos/${ghMatch[1]}/${ghMatch[2]}`);
      if (res.ok) {
        const d = await res.json();
        const spdx = d.license?.spdx_id;
        result = {
          kind: "github",
          url,
          repoFullName: d.full_name || `${ghMatch[1]}/${ghMatch[2]}`,
          title: d.full_name,
          description: d.description || "",
          authorAvatar: d.owner?.avatar_url || "",
          language: d.language || "",
          stars: d.stargazers_count,
          forks: d.forks_count,
          license: spdx && spdx !== "NOASSERTION" ? String(spdx) : undefined,
          pushedAt: d.pushed_at || d.updated_at || undefined,
        };
      }
    } else {
      const res = await fetch(`https://api.microlink.io/?url=${encodeURIComponent(url)}`);
      if (res.ok) {
        const json = await res.json();
        const d = json?.data;
        if (d) {
          const host = new URL(url).hostname.replace(/^www\./, "");
          result = {
            kind: "web",
            url,
            title: d.title || host,
            description: d.description || "",
            image: d.image?.url || "",
            siteName: d.publisher || host,
            domain: host,
            favicon: d.logo?.url || `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`,
          };
        }
      }
    }
  } catch {
    return null;
  }

  if (result) {
    try {
      sessionStorage.setItem(cacheKey, JSON.stringify(result));
    } catch {
      /* ignore storage */
    }
  }
  return result;
}

// 全局只注册一次视频点击委托，防止页面切换或编辑器实时渲染重复触发
function ensureVideoClickDelegate() {
  if (window.__unfurlVideoDelegateBound) return;
  window.__unfurlVideoDelegateBound = true;

  document.addEventListener(
    "click",
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      // 已经在播放中的 <video> 自身点击不拦截，交由原生控制条处理
      if (target.closest("video")) {
        event.stopPropagation();
        return;
      }
      const box = target.closest(".unfurl-x-media.is-video[data-inline-video]");
      if (!box || box.dataset.playing === "1") return;
      event.preventDefault();
      event.stopPropagation();

      const rawSrc = box.dataset.inlineVideo;
      if (!rawSrc) return;
      const isGif = box.dataset.isGif === "1";
      const posterImg = box.querySelector("img");
      const poster = posterImg?.getAttribute("src") || "";

      box.dataset.playing = "1";
      box.classList.add("is-playing");

      const video = document.createElement("video");
      if (poster) video.poster = poster;
      video.playsInline = true;
      video.autoplay = true;
      video.preload = "auto";
      video.setAttribute("playsinline", "");

      // 线上环境优先使用同域 /api/media 流代理，若代理不可用则自动回退直链
      const proxied = proxyMediaUrl(rawSrc);
      video.src = proxied;
      if (proxied !== rawSrc) {
        video.addEventListener(
          "error",
          () => {
            if (video.src !== rawSrc) {
              video.src = rawSrc;
              video.play().catch(() => {});
            }
          },
          { once: true },
        );
      }

      if (isGif) {
        video.loop = true;
        video.muted = true;
        video.addEventListener("click", (e) => {
          e.stopPropagation();
          if (video.paused) video.play().catch(() => {});
          else video.pause();
        });
      } else {
        video.controls = true;
      }

      box.innerHTML = "";
      box.appendChild(video);
      if (isGif) {
        const badge = document.createElement("span");
        badge.className = "unfurl-gif-tag";
        badge.textContent = "GIF";
        box.appendChild(badge);
      }

      const startPlay = () => {
        const p = video.play();
        if (p && typeof p.catch === "function") {
          p.catch(() => {
            video.muted = true;
            video.play().catch(() => {});
          });
        }
      };
      startPlay();
    },
    true,
  );
}

function upgradeStaticTwimgImages() {
  if (isLocalDev()) return;
  document.querySelectorAll('.unfurl-x img[src^="https://pbs.twimg.com/"]').forEach((img) => {
    const raw = img.getAttribute("src");
    if (!raw || img.dataset.proxied) return;
    img.dataset.proxied = "1";
    img.addEventListener(
      "error",
      () => {
        if (img.src !== raw) img.src = raw;
      },
      { once: true },
    );
    img.src = proxyMediaUrl(raw);
  });
}

const GH_LIVE_TTL_MS = 30 * 60 * 1000; // 每 30 分钟自动同步一次仓库最新 Star / Fork / 推送时间
const ghInflight = new Map();

function applyLiveRepoToCard(card, info, lang) {
  if (!card || !info) return;
  if (typeof info.stars === "number") {
    const sEl = card.querySelector("[data-gh-stars]");
    if (sEl) sEl.textContent = compactGhNum(info.stars);
  }
  if (typeof info.forks === "number") {
    const fEl = card.querySelector("[data-gh-forks]");
    if (fEl) fEl.textContent = compactGhNum(info.forks);
  }
  if (info.language) {
    const langWrap = card.querySelector("[data-gh-lang]");
    const langName = card.querySelector("[data-gh-lang-name]");
    const dot = card.querySelector(".gh-repo-lang-dot");
    if (langName) langName.textContent = info.language;
    if (dot) dot.style.background = LANG_COLORS[info.language] || "#8b949e";
    if (langWrap) langWrap.hidden = false;
  }
  if (info.pushedAt) {
    const pEl = card.querySelector("[data-gh-pushed]");
    if (pEl) {
      pEl.setAttribute("data-gh-pushed", info.pushedAt);
      const label = formatUpdatedAgo(info.pushedAt, lang);
      if (label) {
        pEl.textContent = label;
        pEl.hidden = false;
      }
    }
  }
}

async function fetchRepoSnapshot(repo) {
  if (ghInflight.has(repo)) return ghInflight.get(repo);
  const task = (async () => {
    // 线上环境优先请求带 Cloudflare Edge Cache (30min) 的同域网关，本地或网关不可达时无缝回退 GitHub REST API
    if (!isLocalDev()) {
      try {
        const wRes = await fetch(`/api/gh-repo?repo=${encodeURIComponent(repo)}`);
        if (wRes.ok) {
          const wJson = await wRes.json();
          if (wJson && wJson.ok) return wJson;
        }
      } catch {
        /* fallback to GitHub API */
      }
    }
    try {
      const res = await fetch(`https://api.github.com/repos/${repo}`, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (!res.ok) return null;
      const d = await res.json();
      return {
        ok: true,
        stars: typeof d.stargazers_count === "number" ? d.stargazers_count : undefined,
        forks: typeof d.forks_count === "number" ? d.forks_count : undefined,
        language: d.language || "",
        pushedAt: d.pushed_at || d.updated_at || "",
      };
    } catch {
      return null;
    }
  })();
  ghInflight.set(repo, task);
  try {
    return await task;
  } finally {
    ghInflight.delete(repo);
  }
}

function syncLiveGitHubCards(signal) {
  const cards = [...document.querySelectorAll(".gh-repo-card[data-gh-repo]")];
  if (!cards.length) return;

  const grouped = new Map();
  for (const card of cards) {
    const repo = (card.getAttribute("data-gh-repo") || "").trim();
    if (!repo || !repo.includes("/")) continue;
    if (!grouped.has(repo)) grouped.set(repo, []);
    grouped.get(repo).push(card);
  }

  const refreshRepo = async (repo, repoCards) => {
    const storageKey = `yk:gh-repo:v1:${repo.toLowerCase()}`;
    const lang = document.documentElement.dataset.lang === "en" ? "en" : "zh";
    let cached = null;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) cached = JSON.parse(raw);
    } catch {
      /* ignore */
    }

    if (cached && cached.data) {
      repoCards.forEach((c) => applyLiveRepoToCard(c, cached.data, lang));
      if (Date.now() - (cached.ts || 0) < GH_LIVE_TTL_MS) return;
    }

    const fresh = await fetchRepoSnapshot(repo);
    if (!fresh || signal?.aborted) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ ts: Date.now(), data: fresh }));
    } catch {
      /* ignore */
    }
    const curLang = document.documentElement.dataset.lang === "en" ? "en" : "zh";
    repoCards.forEach((c) => {
      if (c.isConnected) applyLiveRepoToCard(c, fresh, curLang);
    });
  };

  const runAll = () => {
    if (document.hidden) return;
    for (const [repo, repoCards] of grouped.entries()) {
      refreshRepo(repo, repoCards);
    }
  };

  runAll();
  const timer = window.setInterval(runAll, 15 * 60 * 1000);
  signal?.addEventListener("abort", () => window.clearInterval(timer));
}

// 绑定推文卡片内视频/GIF 原地播放、GitHub 定时实时拉取与离线骨架实时补全
export function setupUnfurl(signal) {
  ensureVideoClickDelegate();
  upgradeStaticTwimgImages();

  const refreshPushedDates = () => {
    const lang = document.documentElement.dataset.lang === "en" ? "en" : "zh";
    document.querySelectorAll("[data-gh-pushed]").forEach((el) => {
      const raw = el.getAttribute("data-gh-pushed");
      if (!raw) return;
      const label = formatUpdatedAgo(raw, lang);
      if (label) {
        el.textContent = label;
        el.hidden = false;
      }
    });
  };
  refreshPushedDates();
  syncLiveGitHubCards(signal);
  window.addEventListener("yk:langchange", refreshPushedDates, signal ? { signal } : undefined);

  const pendings = [...document.querySelectorAll(".unfurl-pending[data-unfurl]")];
  if (!pendings.length) return;

  const hydrate = async (el) => {
    if (el.dataset.hydrating) return;
    el.dataset.hydrating = "1";
    const url = el.dataset.unfurl;
    if (!url) return;
    const data = await fetchLiveUnfurl(url);
    if (!data || signal?.aborted || !el.isConnected) return;
    const temp = document.createElement("div");
    temp.innerHTML = renderCardHtml(data);
    const next = temp.firstElementChild;
    if (next) {
      el.replaceWith(next);
      upgradeStaticTwimgImages();
    }
  };

  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            io.unobserve(entry.target);
            hydrate(entry.target);
          }
        }
      },
      { rootMargin: "240px" },
    );
    pendings.forEach((el) => io.observe(el));
    signal?.addEventListener("abort", () => io.disconnect());
  } else {
    pendings.forEach(hydrate);
  }
}
