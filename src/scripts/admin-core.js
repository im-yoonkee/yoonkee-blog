import { renderCardHtml } from "./unfurl.js";

export const REPO_OWNER = "im-yoonkee";
export const REPO_NAME = "yoonkee-blog";
export const REPO_BRANCH = "main";
export const TOKEN_KEY = "yoonkee.studio.token";

export const CATEGORY_MAP = {
  notes: "学习笔记",
  agent: "Agent 实验",
  tools: "工具",
  project: "项目记录",
};

export const PROJ_CATEGORY_MAP = {
  video: "视频演示",
  agent: "AI-Agent",
  web: "Web",
  tool: "工具",
};

export const POSTER_PALETTES = [
  ["#f3b7c8", "#8a4d88", "#2a1848"],
  ["#a8edea", "#5b86e5", "#1e2a5e"],
  ["#fbd786", "#f7797d", "#4a1c40"],
  ["#c2e59c", "#64b3f4", "#1b3b5f"],
  ["#e0c3fc", "#8ec5fc", "#2b3a67"],
];

export function esc(str) {
  return String(str ?? "").replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch],
  );
}

export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function slugifyInput(raw, fallbackPrefix = "item") {
  const clean = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
  if (clean) return clean;
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
  return `${fallbackPrefix}-${stamp}`;
}

export function measureVideoDuration(blobUrl) {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    const done = (val) => {
      v.removeAttribute("src");
      resolve(val);
    };
    v.onloadedmetadata = () => {
      const s = Math.round(v.duration || 0);
      done(s > 0 ? `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : "");
    };
    v.onerror = () => done("");
    setTimeout(() => done(""), 4000);
    v.src = blobUrl;
  });
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function base64ToUtf8(b64) {
  const binary = atob((b64 || "").replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function fileToBase64(file, signal) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const onAbort = () => {
      try { reader.abort(); } catch {}
      reject(new DOMException("已取消上传", "AbortError"));
    };
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener("abort", onAbort, { once: true });
    reader.onload = () => {
      signal?.removeEventListener("abort", onAbort);
      const res = String(reader.result || "");
      const comma = res.indexOf(",");
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => {
      signal?.removeEventListener("abort", onAbort);
      reject(reader.error || new Error("读取文件失败"));
    };
    reader.readAsDataURL(file);
  });
}

function xhrJsonWithProgress(url, { method = "PUT", headers = {}, body, onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const startTs = performance.now();
    xhr.open(method, url, true);
    for (const [k, v] of Object.entries(headers)) {
      if (v != null) xhr.setRequestHeader(k, v);
    }

    const onAbort = () => {
      try { xhr.abort(); } catch {}
      reject(new DOMException("已取消上传", "AbortError"));
    };
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener("abort", onAbort, { once: true });
    const cleanAbort = () => signal?.removeEventListener("abort", onAbort);

    xhr.upload.onprogress = (ev) => {
      if (!ev.lengthComputable || !onProgress) return;
      const elapsedSec = Math.max(0.05, (performance.now() - startTs) / 1000);
      const speedBps = ev.loaded / elapsedSec;
      onProgress({
        loaded: ev.loaded,
        total: ev.total,
        ratio: ev.total > 0 ? Math.min(1, ev.loaded / ev.total) : 0,
        speedBps,
      });
    };

    xhr.onload = () => {
      cleanAbort();
      let parsed = null;
      try { parsed = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch {}
      if (xhr.status === 401) {
        localStorage.removeItem(TOKEN_KEY);
        reject(new Error("AUTH_EXPIRED"));
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(parsed);
      } else {
        const err = new Error(parsed?.message || parsed?.error || `HTTP ${xhr.status}`);
        err.status = xhr.status;
        reject(err);
      }
    };
    xhr.onerror = () => { cleanAbort(); reject(new Error("网络传输中断，请检查连接后重试")); };
    xhr.onabort = () => { cleanAbort(); reject(new DOMException("已取消上传", "AbortError")); };
    xhr.send(body);
  });
}

function unquote(str) {
  if ((str.startsWith('"') && str.endsWith('"')) || (str.startsWith("'") && str.endsWith("'"))) {
    return str.slice(1, -1).replace(/\\"/g, '"');
  }
  return str;
}

function yamlStr(val) {
  const s = String(val ?? "").trim();
  if (!s) return '""';
  if (/[:#[\]{}&*!|>'"%@`]/.test(s) || /^\s|\s$/.test(s)) {
    return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return s;
}

export function parseMarkdownDoc(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw || "");
  if (!match) return { meta: {}, body: raw || "" };
  const [, yamlText, body] = match;
  const meta = {};
  let listKey = null;
  for (const line of yamlText.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const li = /^\s*-\s+(.+)$/.exec(line);
    if (li && listKey) {
      meta[listKey].push(unquote(li[1].trim()));
      continue;
    }
    listKey = null;
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const [, k, rv] = kv;
    const v = rv.trim();
    if (!v) {
      meta[k] = [];
      listKey = k;
    } else if (v.startsWith("[") && v.endsWith("]")) {
      const inner = v.slice(1, -1).trim();
      meta[k] = inner ? inner.split(",").map((p) => unquote(p.trim())).filter(Boolean) : [];
    } else if (v === "true" || v === "false") {
      meta[k] = v === "true";
    } else {
      meta[k] = unquote(v);
    }
  }
  return { meta, body };
}

export function serializeMarkdownDoc(kind, meta, body) {
  const lines = ["---"];
  if (kind === "posts") {
    lines.push(`title: ${yamlStr(meta.title || "未命名文章")}`);
    lines.push(`description: ${yamlStr(meta.description || "这是一篇新的博客记录。")}`);
    lines.push(`date: ${meta.date || todayIso()}`);
    if (meta.updated) lines.push(`updated: ${meta.updated}`);
    lines.push(`category: ${meta.category || "notes"}`);
    const tags = Array.isArray(meta.tags) ? meta.tags.filter(Boolean) : [];
    lines.push(`tags: [${tags.map((t) => yamlStr(t)).join(", ")}]`);
    if (meta.draft) lines.push("draft: true");
  } else if (kind === "notes") {
    lines.push(`date: ${meta.date || todayIso()}`);
    if (meta.title?.trim()) lines.push(`title: ${yamlStr(meta.title.trim())}`);
    if (meta.draft) lines.push("draft: true");
  } else {
    lines.push(`title: ${yamlStr(meta.title || "页面")}`);
    lines.push(`description: ${yamlStr(meta.description || "")}`);
    lines.push(`updated: ${meta.updated || todayIso()}`);
  }
  lines.push("---", "");
  const clean = String(body || "").replace(/^\r?\n+/, "");
  return `${lines.join("\n")}${clean.endsWith("\n") ? clean : `${clean}\n`}`;
}

export function buildEntryFromRaw(path, raw, sha) {
  const kind = path.includes("/notes/") ? "notes" : path.includes("/pages/") ? "pages" : "posts";
  const fileName = path.split("/").pop() || "";
  const slug = fileName.replace(/\.mdx?$/i, "");
  const { meta, body } = parseMarkdownDoc(raw);
  return {
    id: path,
    path,
    slug,
    kind,
    sha,
    isNew: !sha,
    dirty: false,
    meta: {
      title: meta.title || "",
      description: meta.description || "",
      date: meta.date || meta.updated || todayIso(),
      updated: meta.updated || todayIso(),
      category: meta.category || "notes",
      tags: Array.isArray(meta.tags) ? meta.tags : [],
      draft: Boolean(meta.draft),
    },
    body,
    savedRaw: raw,
  };
}

export async function recoverExistingToken() {
  const own = localStorage.getItem(TOKEN_KEY);
  if (own) return own;
  for (const k of ["sveltia-cms.user", "decap-cms-user", "netlify-cms-user"]) {
    try {
      const parsed = JSON.parse(localStorage.getItem(k) || "null");
      if (parsed?.token) {
        localStorage.setItem(TOKEN_KEY, parsed.token);
        return parsed.token;
      }
    } catch {}
  }
  return null;
}

export class GitHubStore {
  constructor(token) {
    this.mode = "github";
    this.token = token;
  }
  async api(path, options = {}) {
    const res = await fetch(`https://api.github.com${path}`, {
      ...options,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${this.token}`,
        ...(options.body ? { "Content-Type": "application/json" } : {}),
      },
    });
    if (res.status === 401) {
      localStorage.removeItem(TOKEN_KEY);
      throw new Error("AUTH_EXPIRED");
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `GitHub API (${res.status})`);
    }
    return res.status === 204 ? null : res.json();
  }
  async loadProfile() {
    const u = await this.api("/user");
    return { name: u.name || u.login, login: u.login, avatar: u.avatar_url };
  }
  async readJson(path, fallback) {
    try {
      const d = await this.api(`/repos/${REPO_OWNER}/${REPO_NAME}/contents/${path}?ref=${REPO_BRANCH}&_=${Date.now()}`);
      return { value: JSON.parse(base64ToUtf8(d.content || "")), sha: d.sha };
    } catch {
      return { value: fallback, sha: null };
    }
  }
  async listAll(seed) {
    const tree = (await this.api(`/repos/${REPO_OWNER}/${REPO_NAME}/git/trees/${REPO_BRANCH}?recursive=1&_=${Date.now()}`)).tree || [];
    const mdFiles = tree.filter((i) => i.type === "blob" && /^src\/content\/(posts|pages)\/[^/]+\.mdx?$/.test(i.path));
    const mediaRe = /^public\/(images|posters|media|audio)\/([^/]+\.(png|jpe?g|webp|gif|svg|ico|avif|mp4|webm|mov|mp3|m4a|aac|ogg|wav|flac|opus))$/i;
    const media = tree.filter((i) => i.type === "blob" && mediaRe.test(i.path)).map((i) => {
      const [, bucket, name] = mediaRe.exec(i.path);
      return {
        name,
        bucket,
        isVideo: /\.(mp4|webm|mov)$/i.test(name),
        isAudio: /\.(mp3|m4a|aac|ogg|wav|flac|opus)$/i.test(name),
        path: i.path,
        sha: i.sha,
        publicUrl: `/${bucket}/${name}`,
        previewUrl: `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/${REPO_BRANCH}/${i.path}`,
      };
    });
    const [docs, pRes, tRes, mRes, sRes] = await Promise.all([
      Promise.all(mdFiles.map(async (i) => {
        const f = await this.api(`/repos/${REPO_OWNER}/${REPO_NAME}/contents/${i.path}?ref=${REPO_BRANCH}`);
        return buildEntryFromRaw(i.path, base64ToUtf8(f.content || ""), f.sha);
      })),
      this.readJson("src/data/projects.json", seed.projects || []),
      this.readJson("src/data/tools.json", seed.tools || []),
      this.readJson("src/data/music.json", seed.music || []),
      this.readJson("src/data/site.json", seed.site || {}),
    ]);
    if (!docs.some((d) => d.path === "src/content/pages/about.md")) {
      const ab = (seed.docs || []).find((d) => d.path === "src/content/pages/about.md");
      if (ab) docs.push(buildEntryFromRaw(ab.path, serializeMarkdownDoc("pages", ab, ab.body), null));
    }
    return { docs, media, projects: pRes.value, projectsSha: pRes.sha, tools: tRes.value, toolsSha: tRes.sha, music: mRes.value, musicSha: mRes.sha, siteConfig: sRes.value, siteSha: sRes.sha };
  }
  async saveFile(path, rawContent, sha, message) {
    let targetSha = sha;
    if (!targetSha) {
      try { targetSha = (await this.api(`/repos/${REPO_OWNER}/${REPO_NAME}/contents/${path}?ref=${REPO_BRANCH}`))?.sha; } catch {}
    }
    const res = await this.api(`/repos/${REPO_OWNER}/${REPO_NAME}/contents/${path}`, {
      method: "PUT",
      body: JSON.stringify({ message, content: utf8ToBase64(rawContent), branch: REPO_BRANCH, ...(targetSha ? { sha: targetSha } : {}) }),
    });
    return { sha: res.content?.sha };
  }
  async deleteFile(path, sha, message) {
    await this.api(`/repos/${REPO_OWNER}/${REPO_NAME}/contents/${path}`, {
      method: "DELETE",
      body: JSON.stringify({ message, sha, branch: REPO_BRANCH }),
    });
  }
  async uploadAsset(file, bucket, safeName, { onProgress, signal } = {}) {
    // Cloudflare Workers Static Assets 单文件硬上限为 25 MiB
    if (file.size > 24.5 * 1024 * 1024) {
      throw new Error(`文件体积 (${(file.size / 1048576).toFixed(1)} MB) 超过 Cloudflare 25 MB 静态文件上限，请开启压缩后再传`);
    }
    const path = `public/${bucket}/${safeName}`;
    const b64 = await fileToBase64(file, signal);
    const putOnce = (sha) =>
      xhrJsonWithProgress(`https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/contents/${path}`, {
        method: "PUT",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: `media(${bucket}): 上传 ${safeName}`,
          content: b64,
          branch: REPO_BRANCH,
          ...(sha ? { sha } : {}),
        }),
        onProgress,
        signal,
      });

    let res;
    try {
      // 直接单次 PUT 新建文件（省去预查询 GET 与 6 步串行 Blob 请求，速度大幅提升）
      res = await putOnce(null);
    } catch (err) {
      if (err?.status === 422) {
        const existing = await this.api(`/repos/${REPO_OWNER}/${REPO_NAME}/contents/${path}?ref=${REPO_BRANCH}`);
        res = await putOnce(existing?.sha);
      } else {
        throw err;
      }
    }

    return {
      name: safeName,
      bucket,
      isVideo: /\.(mp4|webm|mov)$/i.test(safeName),
      isAudio: /\.(mp3|m4a|aac|ogg|wav|flac|opus)$/i.test(safeName),
      path,
      sha: res?.content?.sha || null,
      publicUrl: `/${bucket}/${safeName}`,
      previewUrl: URL.createObjectURL(file),
    };
  }
}

export class LocalFolderStore {
  constructor(root) { this.mode = "local"; this.root = root; }
  async loadProfile() { return { name: this.root.name || "本地仓库", login: "local", avatar: "" }; }
  async getDir(parts, create = false) {
    let cur = this.root;
    for (const p of parts) cur = await cur.getDirectoryHandle(p, { create });
    return cur;
  }
  async readJson(parts, file, fallback) {
    try { const d = await this.getDir(parts); return JSON.parse(await (await (await d.getFileHandle(file)).getFile()).text()); } catch { return fallback; }
  }
  async listAll(seed) {
    const docs = [];
    for (const [parts, re] of [[["src", "content", "posts"], /\.mdx?$/i], [["src", "content", "notes"], /\.md$/i], [["src", "content", "pages"], /\.md$/i]]) {
      try {
        const dir = await this.getDir(parts);
        for await (const [name, h] of dir.entries()) {
          if (h.kind === "file" && re.test(name)) docs.push(buildEntryFromRaw(`${parts.join("/")}/${name}`, await (await h.getFile()).text(), "local"));
        }
      } catch {}
    }
    const media = [];
    for (const b of ["images", "posters", "media", "audio", "avatars"]) {
      try {
        const dir = await this.getDir(["public", b]);
        for await (const [name, h] of dir.entries()) {
          if (h.kind === "file" && /\.(png|jpe?g|webp|gif|svg|avif|mp4|webm|mov|mp3|m4a|aac|ogg|wav|flac|opus)$/i.test(name)) {
            media.push({
              name,
              bucket: b,
              isVideo: /\.(mp4|webm|mov)$/i.test(name),
              isAudio: /\.(mp3|m4a|aac|ogg|wav|flac|opus)$/i.test(name),
              path: `public/${b}/${name}`,
              sha: "local",
              publicUrl: `/${b}/${name}`,
              previewUrl: URL.createObjectURL(await h.getFile()),
            });
          }
        }
      } catch {}
    }
    return {
      docs,
      media,
      projects: await this.readJson(["src", "data"], "projects.json", seed.projects || []),
      projectsSha: "local",
      tools: await this.readJson(["src", "data"], "tools.json", seed.tools || []),
      toolsSha: "local",
      music: await this.readJson(["src", "data"], "music.json", seed.music || []),
      musicSha: "local",
      siteConfig: await this.readJson(["src", "data"], "site.json", seed.site || {}),
      siteSha: "local",
    };
  }
  async saveFile(path, raw) {
    const parts = path.split("/"); const name = parts.pop();
    const w = await (await (await this.getDir(parts, true)).getFileHandle(name, { create: true })).createWritable();
    await w.write(raw); await w.close(); return { sha: "local" };
  }
  async deleteFile(path) { const parts = path.split("/"); const name = parts.pop(); await (await this.getDir(parts)).removeEntry(name); }
  async uploadAsset(file, bucket, safeName) {
    const w = await (await (await this.getDir(["public", bucket], true)).getFileHandle(safeName, { create: true })).createWritable();
    await w.write(await file.arrayBuffer()); await w.close();
    return { name: safeName, bucket, isVideo: /\.(mp4|webm|mov)$/i.test(safeName), isAudio: /\.(mp3|m4a|aac|ogg|wav|flac|opus)$/i.test(safeName), path: `public/${bucket}/${safeName}`, sha: "local", publicUrl: `/${bucket}/${safeName}`, previewUrl: URL.createObjectURL(file) };
  }
}

export async function probeLocalDevServer() {
  if (location.hostname !== "127.0.0.1" && location.hostname !== "localhost") return false;
  try {
    const res = await fetch(`/__local_fs/ping?_=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return false;
    const d = await res.json();
    return Boolean(d?.ok);
  } catch {
    return false;
  }
}

export class LocalDevServerStore {
  constructor() {
    this.mode = "local-hmr";
  }
  async loadProfile() {
    return { name: "本地工作区 · 热重载", login: "local-dev", avatar: "" };
  }
  async listAll(seed) {
    const res = await fetch(`/__local_fs/list?_=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error("无法连接本地开发服务");
    const d = await res.json();
    const docs = (d.docs || []).map((i) => buildEntryFromRaw(i.path, i.raw, "local-dev"));
    if (!docs.some((doc) => doc.path === "src/content/pages/about.md")) {
      const ab = (seed.docs || []).find((i) => i.path === "src/content/pages/about.md");
      if (ab) docs.push(buildEntryFromRaw(ab.path, serializeMarkdownDoc("pages", ab, ab.body), null));
    }
    return {
      docs,
      media: d.media || [],
      projects: d.projects ?? seed.projects ?? [],
      projectsSha: "local-dev",
      tools: d.tools ?? seed.tools ?? [],
      toolsSha: "local-dev",
      music: d.music ?? seed.music ?? [],
      musicSha: "local-dev",
      siteConfig: d.siteConfig ?? seed.site ?? {},
      siteSha: "local-dev",
    };
  }
  async saveFile(path, rawContent) {
    const res = await fetch("/__local_fs/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, content: rawContent }),
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(e.error || "写入本地文件失败");
    }
    return { sha: "local-dev" };
  }
  async deleteFile(path) {
    const res = await fetch("/__local_fs/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error(e.error || "删除本地文件失败");
    }
  }
  async uploadAsset(file, bucket, safeName, { onProgress, signal } = {}) {
    const d = await xhrJsonWithProgress(
      `/__local_fs/upload?bucket=${encodeURIComponent(bucket)}&name=${encodeURIComponent(safeName)}`,
      {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
        onProgress,
        signal,
      },
    );
    return { ...d.asset, previewUrl: URL.createObjectURL(file) };
  }
}

export function renderMarkdownPreview(md, { resolveAssetUrl, resolveInternal, unfurlCache }) {
  const inline = (text) => {
    let s = esc(text);
    const codes = [];
    s = s.replace(/`([^`]+)`/g, (_, c) => `\u0000C${codes.push(`<code>${c}</code>`) - 1}\u0000`);
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `<img src="${resolveAssetUrl(src)}" alt="${alt}" loading="lazy" />`);
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, l, h) => `<a href="${h}" target="_blank" rel="noopener">${l}</a>`);
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/\*([^*]+)\*/g, "<em>$1</em>");
    return s.replace(/\u0000C(\d+)\u0000/g, (_, idx) => codes[Number(idx)] || "");
  };

  const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (!t) { i += 1; continue; }
    if (t.startsWith("```")) {
      const lang = t.slice(3).trim() || "text"; const buf = []; i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) { buf.push(esc(lines[i])); i += 1; }
      i += 1;
      out.push(`<div class="codeblock"><div class="codeblock-bar"><span class="codeblock-lang">${esc(lang)}</span></div><pre class="astro-code"><code>${buf.join("\n")}</code></pre></div>`);
      continue;
    }
    const hd = /^(#{1,4})\s+(.+)$/.exec(t);
    if (hd) { out.push(`<h${hd[1].length}>${inline(hd[2])}</h${hd[1].length}>`); i += 1; continue; }
    if (t.startsWith(">")) {
      const q = []; while (i < lines.length && lines[i].trim().startsWith(">")) { q.push(inline(lines[i].trim().replace(/^>\s?/, ""))); i += 1; }
      out.push(`<blockquote><p>${q.join("<br />")}</p></blockquote>`); continue;
    }
    if (/^([-*+]|\d+\.)\s+/.test(t)) {
      const tag = /^\d+\./.test(t) ? "ol" : "ul"; const items = [];
      while (i < lines.length && /^([-*+]|\d+\.)\s+/.test(lines[i].trim())) { items.push(`<li>${inline(lines[i].trim().replace(/^([-*+]|\d+\.)\s+/, ""))}</li>`); i += 1; }
      out.push(`<${tag}>${items.join("")}</${tag}>`); continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s+|```|>\s?|([-*+]|\d+\.)\s+)/.test(lines[i].trim())) { para.push(lines[i].trim()); i += 1; }
    if (para.length === 1) {
      const m = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(para[0]);
      const single = /^(https?:\/\/\S+|\/(?:posts|notes)\/[a-z0-9-]+)\/?$/i.test(para[0]) ? para[0] : (m && (m[1] === m[2] || /^https?:\/\//i.test(m[1])) ? m[2] : null);
      if (single) {
        const internal = resolveInternal(single);
        if (internal) {
          out.push(`<div class="unfurl-card unfurl-internal glass"><a class="unfurl-internal-inner" href="${esc(internal.url)}" target="_blank"><span class="unfurl-kicker">${esc(internal.badge)}</span><strong class="unfurl-title">${esc(internal.title)}</strong><p class="unfurl-desc">${esc(internal.description || "")}</p></a></div>`);
          continue;
        }
        const cached = unfurlCache.get(single);
        if (cached) { out.push(renderCardHtml(cached)); continue; }
        out.push(`<div class="unfurl-card unfurl-pending glass" data-unfurl="${esc(single)}"><a class="unfurl-link-hit" href="${esc(single)}" target="_blank"><span class="unfurl-domain">加载卡片预览…</span><strong class="unfurl-title">${esc(single)}</strong></a></div>`);
        continue;
      }
    }
    out.push(`<p>${para.map(inline).join("<br />")}</p>`);
  }
  return out.join("\n");
}
