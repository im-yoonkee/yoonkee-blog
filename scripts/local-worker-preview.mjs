// 本地 Cloudflare Worker + Static Assets 同构预览服务器（零依赖，Node 22 原生 Web Fetch）
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import worker from "./cms-oauth-worker.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, "../dist");
const port = Number(process.env.PORT || 43123);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".opus": "audio/opus",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".pf_meta": "application/octet-stream",
  ".pf_index": "application/octet-stream",
  ".pf_fragment": "application/octet-stream",
  ".pagefind": "application/octet-stream",
};

async function serveAsset(reqUrl, rangeHeader = "") {
  const u = new URL(reqUrl);
  let rel = decodeURIComponent(u.pathname).replace(/^\/+/, "");
  const candidates = rel
    ? [path.join(distDir, rel), path.join(distDir, rel, "index.html"), `${path.join(distDir, rel)}.html`]
    : [path.join(distDir, "index.html")];

  for (const file of candidates) {
    if (!file.startsWith(distDir)) continue;
    try {
      const st = await fs.stat(file);
      if (st.isFile()) {
        const buf = await fs.readFile(file);
        const ext = path.extname(file).toLowerCase();
        const contentType = MIME[ext] || "application/octet-stream";
        const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader || "");
        if (m && buf.length > 0) {
          const start = m[1] ? Number(m[1]) : 0;
          const end = m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
          if (start >= 0 && start <= end && start < buf.length) {
            return new Response(buf.subarray(start, end + 1), {
              status: 206,
              headers: {
                "Content-Type": contentType,
                "Accept-Ranges": "bytes",
                "Content-Range": `bytes ${start}-${end}/${buf.length}`,
                "Content-Length": String(end - start + 1),
              },
            });
          }
        }
        return new Response(buf, {
          status: 200,
          headers: {
            "Content-Type": contentType,
            "Accept-Ranges": "bytes",
            ...(ext === ".html" ? { "Cache-Control": "no-store" } : {}),
            ...(ext === ".css" || ext === ".woff2"
              ? {
                  "Access-Control-Allow-Origin": "*",
                  "Cross-Origin-Resource-Policy": "cross-origin",
                }
              : {}),
          },
        });
      }
    } catch {}
  }
  try {
    const buf404 = await fs.readFile(path.join(distDir, "404.html"));
    return new Response(buf404, { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } });
  } catch {
    return new Response("Not Found", { status: 404 });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const fullUrl = `http://127.0.0.1:${port}${req.url || "/"}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
      else if (v != null) headers.set(k, v);
    }
    const u = new URL(fullUrl);
    let webRes;
    if (u.pathname.startsWith("/api/") || u.pathname.startsWith("/giscus/")) {
      const bodyBuf =
        req.method !== "GET" && req.method !== "HEAD"
          ? await new Promise((resolve, reject) => {
              const chunks = [];
              req.on("data", (c) => chunks.push(c));
              req.on("end", () => resolve(Buffer.concat(chunks)));
              req.on("error", reject);
            })
          : undefined;
      const webReq = new Request(fullUrl, { method: req.method, headers, body: bodyBuf });
      webRes = await worker.fetch(webReq, { ASSETS: { fetch: (r) => serveAsset(r.url, r.headers?.get("range") || "") } });
    } else {
      webRes = await serveAsset(fullUrl, req.headers.range || "");
    }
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
    res.statusCode = 500;
    res.end(String(err?.stack || err));
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Local Worker+Assets server listening on http://127.0.0.1:${port}/`);
});
