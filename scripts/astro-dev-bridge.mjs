// Astro 本地开发服务器桥接插件：挂载 Cloudflare Worker /api/* 路由 + 本地 /admin 磁盘实时读写（触发 Vite HMR 热重载）
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import worker from "./cms-oauth-worker.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const ALLOWED_BUCKETS = new Set(["images", "posters", "media", "audio", "avatars"]);
const MEDIA_EXT_RE = /\.(png|jpe?g|webp|gif|svg|avif|mp4|webm|mov|mp3|m4a|aac|ogg|wav|flac|opus)$/i;

function isLoopback(req) {
  const addr = req.socket?.remoteAddress || "";
  const host = (req.headers.host || "").split(":")[0];
  const addrOk = addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1";
  const hostOk = host === "127.0.0.1" || host === "localhost";
  return addrOk && hostOk;
}

function resolveSafeRepoPath(relPath) {
  const clean = String(relPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean || clean.includes("..")) return null;
  const ok =
    /^src\/content\/(posts|notes|pages)\/[^/]+\.mdx?$/i.test(clean) ||
    /^src\/data\/(projects|tools|music|site)\.json$/i.test(clean) ||
    /^public\/(images|posters|media|audio|avatars)\/[^/]+$/i.test(clean);
  if (!ok) return null;
  const abs = path.resolve(rootDir, clean);
  if (!abs.startsWith(rootDir + path.sep)) return null;
  return { clean, abs };
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

async function readJsonOrFallback(relPath, fallback) {
  try {
    const raw = await fs.readFile(path.resolve(rootDir, relPath), "utf8");
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

async function listLocalWorkspace() {
  const docs = [];
  for (const [sub, re] of [
    ["src/content/posts", /\.mdx?$/i],
    ["src/content/notes", /\.md$/i],
    ["src/content/pages", /\.md$/i],
  ]) {
    try {
      const dirAbs = path.resolve(rootDir, sub);
      const entries = await fs.readdir(dirAbs, { withFileTypes: true });
      for (const ent of entries) {
        if (ent.isFile() && re.test(ent.name)) {
          const raw = await fs.readFile(path.join(dirAbs, ent.name), "utf8");
          docs.push({ path: `${sub}/${ent.name}`, raw });
        }
      }
    } catch {}
  }

  const media = [];
  for (const bucket of ALLOWED_BUCKETS) {
    try {
      const dirAbs = path.resolve(rootDir, "public", bucket);
      const entries = await fs.readdir(dirAbs, { withFileTypes: true });
      for (const ent of entries) {
        if (ent.isFile() && MEDIA_EXT_RE.test(ent.name)) {
          media.push({
            name: ent.name,
            bucket,
            isVideo: /\.(mp4|webm|mov)$/i.test(ent.name),
            isAudio: /\.(mp3|m4a|aac|ogg|wav|flac|opus)$/i.test(ent.name),
            path: `public/${bucket}/${ent.name}`,
            sha: "local-dev",
            publicUrl: `/${bucket}/${ent.name}`,
            previewUrl: `/${bucket}/${ent.name}`,
          });
        }
      }
    } catch {}
  }

  const [projects, tools, music, siteConfig] = await Promise.all([
    readJsonOrFallback("src/data/projects.json", []),
    readJsonOrFallback("src/data/tools.json", []),
    readJsonOrFallback("src/data/music.json", []),
    readJsonOrFallback("src/data/site.json", {}),
  ]);

  return { docs, media, projects, tools, music, siteConfig };
}

export function localDevStudioPlugin() {
  return {
    name: "yoonkee-local-dev-studio",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || "/";
        const u = new URL(rawUrl, `http://${req.headers.host || "127.0.0.1:43123"}`);

        // 1. 本地 Worker /api/* 路由代理（如 /api/ip-intel、/api/auth）
        if (u.pathname.startsWith("/api/")) {
          try {
            const headers = new Headers();
            for (const [k, v] of Object.entries(req.headers)) {
              if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
              else if (v != null) headers.set(k, v);
            }
            const bodyBuf = req.method !== "GET" && req.method !== "HEAD" ? await readRawBody(req) : undefined;
            const webReq = new Request(u.href, { method: req.method, headers, body: bodyBuf });
            const webRes = await worker.fetch(webReq, { ASSETS: { fetch: () => new Response("Not Found", { status: 404 }) } });
            res.statusCode = webRes.status;
            webRes.headers.forEach((val, key) => {
              if (key.toLowerCase() === "content-encoding") return;
              res.setHeader(key, val);
            });
            if (!webRes.body || req.method === "HEAD") {
              res.end();
              return;
            }
            const nodeStream = Readable.fromWeb(webRes.body);
            nodeStream.on("error", () => {
              if (!res.writableEnded) res.end();
            });
            res.on("close", () => {
              nodeStream.destroy();
            });
            nodeStream.pipe(res);
          } catch (err) {
            sendJson(res, 500, { error: String(err?.message || err) });
          }
          return;
        }

        // 2. 仅限本机回环访问的 /__local_fs/* 实时磁盘桥接
        if (!u.pathname.startsWith("/__local_fs/")) {
          next();
          return;
        }

        if (!isLoopback(req)) {
          sendJson(res, 403, { error: "Forbidden" });
          return;
        }

        try {
          if (req.method === "GET" && u.pathname === "/__local_fs/ping") {
            sendJson(res, 200, { ok: true, mode: "hmr" });
            return;
          }

          if (req.method === "GET" && u.pathname === "/__local_fs/list") {
            const bundle = await listLocalWorkspace();
            sendJson(res, 200, bundle);
            return;
          }

          if (req.method === "POST" && u.pathname === "/__local_fs/save") {
            const payload = JSON.parse((await readRawBody(req)).toString("utf8") || "{}");
            const resolved = resolveSafeRepoPath(payload.path);
            if (!resolved || typeof payload.content !== "string") {
              sendJson(res, 400, { error: "非法写入路径或内容" });
              return;
            }
            await fs.mkdir(path.dirname(resolved.abs), { recursive: true });
            await fs.writeFile(resolved.abs, payload.content, "utf8");
            sendJson(res, 200, { ok: true, sha: "local-dev" });
            return;
          }

          if (req.method === "POST" && u.pathname === "/__local_fs/delete") {
            const payload = JSON.parse((await readRawBody(req)).toString("utf8") || "{}");
            const resolved = resolveSafeRepoPath(payload.path);
            if (!resolved) {
              sendJson(res, 400, { error: "非法删除路径" });
              return;
            }
            await fs.rm(resolved.abs, { force: true });
            sendJson(res, 200, { ok: true });
            return;
          }

          if (req.method === "POST" && u.pathname === "/__local_fs/upload") {
            const bucket = u.searchParams.get("bucket") || "";
            const name = path.basename(u.searchParams.get("name") || "");
            if (!ALLOWED_BUCKETS.has(bucket) || !name || !MEDIA_EXT_RE.test(name)) {
              sendJson(res, 400, { error: "不支持的资源目录或文件后缀" });
              return;
            }
            const rel = `public/${bucket}/${name}`;
            const resolved = resolveSafeRepoPath(rel);
            if (!resolved) {
              sendJson(res, 400, { error: "非法上传路径" });
              return;
            }
            const buf = await readRawBody(req);
            await fs.mkdir(path.dirname(resolved.abs), { recursive: true });
            await fs.writeFile(resolved.abs, buf);
            sendJson(res, 200, {
              ok: true,
              asset: {
                name,
                bucket,
                isVideo: /\.(mp4|webm|mov)$/i.test(name),
                isAudio: /\.(mp3|m4a|aac|ogg|wav|flac|opus)$/i.test(name),
                path: rel,
                sha: "local-dev",
                publicUrl: `/${bucket}/${name}`,
                previewUrl: `/${bucket}/${name}?t=${Date.now()}`,
              },
            });
            return;
          }

          sendJson(res, 404, { error: "Unknown local endpoint" });
        } catch (err) {
          sendJson(res, 500, { error: String(err?.message || err) });
        }
      });
    },
  };
}
