/**
 * /api/music/* 服务端路由处理器（原生 Cloudflare Workers / workerd 运行时）
 *
 * 包含端点：
 * - GET /api/music/search?keyword=       （后端全平台 Promise.allSettled 并发聚合 + 3500ms 独立超时 + 歌名歌手清洗去重）
 * - GET /api/music/url?source=&id=&quality=&name=&singer=&albumName=&interval=  （完整 info 原样透传 + 框架层回退链）
 * - GET /api/music/pic?source=&id=&name=&singer=&albumName=&interval=           （完整 info 原样透传 + 框架层回退链）
 * - GET /api/music/proxy?url=            （完整透传 Range，回传 Content-Type/Content-Length/Content-Range，真流式 upstream.body）
 */
import {
  executeChainGetPic,
  executeChainGetUrl,
  executePlatformSearch,
  hasProvider,
  listRegisteredSources,
  listSearchableSources,
} from "./providers/index.js";

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function inferStreamContentType(targetUrl, upstreamType) {
  // 优先按 URL 路径后缀强制修正 MIME（如 QQ CDN isure6.stream.qqmusic.qq.com 会错误返回 application/x-www-form-urlencoded）
  const pathname = targetUrl.pathname.toLowerCase();
  if (pathname.endsWith(".flac")) return "audio/flac";
  if (pathname.endsWith(".m4a") || pathname.endsWith(".mp4")) return "audio/mp4";
  if (pathname.endsWith(".mp3")) return "audio/mpeg";
  if (pathname.endsWith(".wav")) return "audio/wav";
  if (pathname.endsWith(".ogg") || pathname.endsWith(".oga")) return "audio/ogg";
  if (pathname.endsWith(".opus")) return "audio/opus";
  if (pathname.endsWith(".aac")) return "audio/aac";
  if (pathname.endsWith(".jpg") || pathname.endsWith(".jpeg")) return "image/jpeg";
  if (pathname.endsWith(".png")) return "image/png";
  if (pathname.endsWith(".webp")) return "image/webp";
  if (pathname.endsWith(".gif")) return "image/gif";
  if (pathname.endsWith(".avif")) return "image/avif";
  if (pathname.endsWith(".svg")) return "image/svg+xml";

  // 无已知后缀时，仅采信合法的音视频或图片 Content-Type，过滤 application/x-www-form-urlencoded 等错误头
  const clean = String(upstreamType || "").trim();
  if (/^(?:audio|video|image)\//i.test(clean)) {
    return clean;
  }
  return "audio/mpeg";
}

function isBlockedTargetHost(targetHost, allowLocalLoopback) {
  const host = String(targetHost || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (host === "0.0.0.0" || host === "169.254.169.254" || host.endsWith(".internal")) {
    return true;
  }
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (isLoopback) {
    return !allowLocalLoopback;
  }
  if (/^10\.\d+\.\d+\.\d+$/.test(host)) return !allowLocalLoopback;
  if (/^192\.168\.\d+\.\d+$/.test(host)) return !allowLocalLoopback;
  const m172 = /^172\.(\d+)\.\d+\.\d+$/.exec(host);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return !allowLocalLoopback;
  return false;
}

/**
 * 清洗歌名或歌手用于跨平台去重比对：
 * 去括号及括号内修饰词、去空白、转小写
 */
export function normalizeDedupToken(raw) {
  const str = String(raw ?? "");
  const withoutBrackets = str
    .replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]|【[^】]*】|〔[^〕]*〕|〖[^〗]*〗/g, "")
    .replace(/[\s\u3000]+/g, "")
    .toLowerCase();
  if (withoutBrackets) return withoutBrackets;
  // 若整个名称原本就在括号内（如 "(Everything I Do)"），仅剥离括号本身与空白
  return str
    .replace(/[()（）[\]【】〔〕〖〗\s\u3000]+/g, "")
    .toLowerCase();
}

export function buildDedupKey(name, singer) {
  return `${normalizeDedupToken(name)}||${normalizeDedupToken(singer)}`;
}

/**
 * 从 URLSearchParams 中原样提取完整曲目 info（严禁截断任何字段）
 */
function extractFullTrackInfo(sp) {
  return {
    id: sp.get("id") ?? "",
    name: sp.get("name") ?? "",
    singer: sp.get("singer") ?? "",
    albumName: sp.get("albumName") ?? "",
    interval: sp.get("interval") ?? "",
    source: sp.get("source") ?? "",
  };
}

/**
 * GET /api/music/search?keyword=
 * 对全部已注册平台按优先级顺序 Promise.allSettled 并发 fan-out（单源独立 3500ms AbortController 超时），
 * 合并时按「歌名+歌手」清洗后去重，同名同歌手只保留最高优先级平台的一条，每条保留真实 source 字段。
 */
async function handleSearch(request, reqUrl, env) {
  if (request.method !== "GET") {
    return jsonResponse({ list: [], error: "Method Not Allowed" }, 405);
  }
  const keyword = (reqUrl.searchParams.get("keyword") || "").trim();
  if (!keyword) {
    return jsonResponse({ list: [] });
  }

  const explicitSource = (reqUrl.searchParams.get("source") || "").trim();
  let targetSources;

  if (explicitSource) {
    if (!hasProvider(explicitSource)) {
      return jsonResponse({ list: [], error: `未注册的音源平台: ${explicitSource}` }, 400);
    }
    targetSources = [explicitSource];
  } else {
    targetSources = listSearchableSources();
  }

  if (targetSources.length === 0) {
    return jsonResponse({ list: [], error: "尚未注册任何可用音源平台" }, 400);
  }

  // 并发 fan-out（严格不在 search 内对结果做逐首可用性预检；每个平台内置 3500ms 独立超时隔离）
  const settled = await Promise.allSettled(
    targetSources.map((src) =>
      executePlatformSearch(src, keyword, {
        origin: reqUrl.origin,
        env,
        signal: request.signal,
      }),
    ),
  );

  const mergedList = [];
  const seenDedupKeys = new Set();

  // 按 targetSources 优先级顺序（酷我 kw 排最前）合并并去重
  for (let sIdx = 0; sIdx < targetSources.length; sIdx++) {
    const outcome = settled[sIdx];
    if (outcome.status !== "fulfilled" || !Array.isArray(outcome.value)) {
      // 单源超时或失败直接跳过，绝不拖垮整体搜索
      continue;
    }

    const platformSource = targetSources[sIdx];
    const rawItems = outcome.value;

    for (let idx = 0; idx < rawItems.length; idx++) {
      const item = rawItems[idx];
      if (!item || typeof item !== "object") continue;

      // 原样保留搜索字段，不截断
      const normalized = {
        id: String(item.id ?? `${platformSource}-${idx}`),
        name: String(item.name ?? "未知歌名"),
        singer: String(item.singer ?? "未知歌手"),
        albumName: String(item.albumName ?? ""),
        interval: String(item.interval ?? ""),
        source: String(item.source || platformSource),
        pic: typeof item.pic === "string" ? item.pic : "",
        qualitys: item.qualitys ?? [],
      };

      const dedupKey = buildDedupKey(normalized.name, normalized.singer);
      if (seenDedupKeys.has(dedupKey)) {
        continue;
      }
      seenDedupKeys.add(dedupKey);
      mergedList.push(normalized);
    }
  }

  return jsonResponse({ list: mergedList });
}

/**
 * GET /api/music/url?source=&id=&quality=&name=&singer=&albumName=&interval=
 */
async function handleGetUrl(request, reqUrl, env) {
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method Not Allowed" }, 405);
  }

  const info = extractFullTrackInfo(reqUrl.searchParams);
  const quality = (reqUrl.searchParams.get("quality") || "").trim();
  const source = info.source.trim() || listRegisteredSources()[0] || "";

  if (!info.id.trim() || !quality) {
    return jsonResponse({ error: "缺少必要参数 id 或 quality" }, 400);
  }
  if (!source || !hasProvider(source)) {
    return jsonResponse({ error: `未注册的音源平台: ${source || "空"}` }, 400);
  }

  const fullInfo = { ...info, source };
  const result = await executeChainGetUrl(source, fullInfo, quality, {
    origin: reqUrl.origin,
    env,
    signal: request.signal,
  });

  if (result.url) {
    const resolved = new URL(result.url, reqUrl.origin).toString();
    return jsonResponse({ url: resolved, quality: result.quality || quality });
  }
  return jsonResponse({ error: String(result.error || "未获取到可用播放地址") }, 200);
}

/**
 * GET /api/music/pic?source=&id=&name=&singer=&albumName=&interval=
 */
async function handleGetPic(request, reqUrl, env) {
  if (request.method !== "GET") {
    return jsonResponse({ error: "Method Not Allowed" }, 405);
  }

  const info = extractFullTrackInfo(reqUrl.searchParams);
  const source = info.source.trim() || listRegisteredSources()[0] || "";

  if (!info.id.trim()) {
    return jsonResponse({ error: "缺少必要参数 id" }, 400);
  }
  if (!source || !hasProvider(source)) {
    return jsonResponse({ error: `未注册的音源平台: ${source || "空"}` }, 400);
  }

  const fullInfo = { ...info, source };
  const result = await executeChainGetPic(source, fullInfo, {
    origin: reqUrl.origin,
    env,
    signal: request.signal,
  });

  if (result.url) {
    const resolved = new URL(result.url, reqUrl.origin).toString();
    return jsonResponse({ url: resolved });
  }
  return jsonResponse({ error: String(result.error || "未获取到专辑封面") }, 200);
}

/**
 * GET /api/music/proxy?url=
 * 完整音频流代理：透传 Range，回传 Content-Type / Content-Length / Content-Range，真流式返回 upstream.body
 */
async function handleProxy(request, reqUrl, env) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const rawTarget = (reqUrl.searchParams.get("url") || "").trim();
  if (!rawTarget) {
    return jsonResponse({ error: "缺少 url 参数" }, 400);
  }

  let target;
  try {
    target = new URL(rawTarget, reqUrl.origin);
  } catch {
    return jsonResponse({ error: "无效的音频流 URL" }, 400);
  }

  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return jsonResponse({ error: "仅支持 http/https 音频流" }, 400);
  }

  // 防递归代理自身
  if (target.origin === reqUrl.origin && target.pathname === "/api/music/proxy") {
    return jsonResponse({ error: "禁止递归调用音频流代理" }, 400);
  }

  const isLocalDev = reqUrl.hostname === "127.0.0.1" || reqUrl.hostname === "localhost";
  const isSameOrigin = target.origin === reqUrl.origin;

  if (!isSameOrigin && isBlockedTargetHost(target.hostname, isLocalDev)) {
    return jsonResponse({ error: "目标主机地址受安全策略限制" }, 403);
  }

  // 透传客户端 Range / If-Range 请求头
  const upstreamHeaders = new Headers();
  const range = request.headers.get("Range");
  if (range) upstreamHeaders.set("Range", range);
  const ifRange = request.headers.get("If-Range");
  if (ifRange) upstreamHeaders.set("If-Range", ifRange);
  upstreamHeaders.set("Accept", "*/*");
  upstreamHeaders.set(
    "User-Agent",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  );
  if (!isSameOrigin) {
    upstreamHeaders.set("Referer", `${target.origin}/`);
  }

  try {
    let upstream;
    if (isSameOrigin && env?.ASSETS && typeof env.ASSETS.fetch === "function") {
      const assetReq = new Request(target.toString(), {
        method: request.method,
        headers: upstreamHeaders,
      });
      upstream = await env.ASSETS.fetch(assetReq);
    } else {
      upstream = await fetch(target.toString(), {
        method: request.method,
        headers: upstreamHeaders,
        redirect: "follow",
        signal: request.signal,
      });
      // 部分音乐 CDN 拒绝带非白名单 Referer 的请求但允许空 Referer：若遇 401/403 自动无 Referer 重试一次
      if ((upstream.status === 403 || upstream.status === 401) && upstreamHeaders.has("Referer")) {
        const noRefHeaders = new Headers(upstreamHeaders);
        noRefHeaders.delete("Referer");
        upstream = await fetch(target.toString(), {
          method: request.method,
          headers: noRefHeaders,
          redirect: "follow",
          signal: request.signal,
        });
      }
    }

    if (!upstream.ok && upstream.status !== 206) {
      return new Response(`Upstream audio responded with ${upstream.status}`, {
        status: upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    const resHeaders = new Headers();
    resHeaders.set("Content-Type", inferStreamContentType(target, upstream.headers.get("Content-Type")));

    const contentLength = upstream.headers.get("Content-Length");
    if (contentLength) resHeaders.set("Content-Length", contentLength);

    const contentRange = upstream.headers.get("Content-Range");
    if (contentRange) resHeaders.set("Content-Range", contentRange);

    const acceptRanges = upstream.headers.get("Accept-Ranges");
    resHeaders.set("Accept-Ranges", acceptRanges || "bytes");

    const etag = upstream.headers.get("ETag");
    if (etag) resHeaders.set("ETag", etag);

    resHeaders.set("Cache-Control", "private, max-age=300");
    resHeaders.set("Access-Control-Allow-Origin", reqUrl.origin);
    resHeaders.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, Content-Type");

    // Workers 环境零缓冲直接返回可读流 upstream.body
    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: resHeaders,
    });
  } catch (err) {
    return jsonResponse({ error: `音频流代理连接失败: ${String(err?.message || err)}` }, 502);
  }
}

/**
 * 统一分发 /api/music/* 请求
 */
export async function handleMusicApiRequest(request, env = {}) {
  const reqUrl = new URL(request.url);
  if (reqUrl.pathname === "/api/music/search") {
    return handleSearch(request, reqUrl, env);
  }
  if (reqUrl.pathname === "/api/music/url") {
    return handleGetUrl(request, reqUrl, env);
  }
  if (reqUrl.pathname === "/api/music/pic") {
    return handleGetPic(request, reqUrl, env);
  }
  if (reqUrl.pathname === "/api/music/proxy") {
    return handleProxy(request, reqUrl, env);
  }
  return jsonResponse({ error: "Unknown music API endpoint" }, 404);
}
