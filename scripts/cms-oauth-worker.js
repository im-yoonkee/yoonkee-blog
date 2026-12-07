/**
 * Yoonkee Blog 同域 GitHub OAuth 认证网关（内置于现有 Cloudflare Worker yoonkee-blog）
 *
 * 静态资源（./dist）由 Cloudflare Assets 边缘直出；
 * 仅 /api/auth 与 /api/callback 进入本脚本完成 Sveltia CMS 的 GitHub 登录授权。
 *
 * 需在 Cloudflare Dashboard -> Workers & Pages -> yoonkee-blog -> Settings -> Variables and Secrets 配置：
 * - GITHUB_CLIENT_ID
 * - GITHUB_CLIENT_SECRET
 */
import { handleTranslateRequest } from "./translate-engine.js";

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

function fetchJsonWithTimeout(targetUrl, timeoutMs = 4500, headers = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  return fetch(targetUrl, {
    signal: ctl.signal,
    headers: {
      Accept: "application/json",
      "User-Agent": "Yoonkee-Blog-IP-Check/1.0",
      ...headers,
    },
  })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .finally(() => clearTimeout(timer));
}

function isValidIpQuery(raw) {
  if (!raw || raw.length > 45) return false;
  const v4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
  const v6 = /^[0-9a-fA-F:]+$/;
  return v4.test(raw) || (raw.includes(":") && v6.test(raw));
}

function parseRipeWhois(whoisJson) {
  const groups = whoisJson?.data?.records;
  if (!Array.isArray(groups)) return null;
  const flat = {};
  let orgCountry = "";
  let netRegDate = "";
  for (const grp of groups) {
    if (!Array.isArray(grp)) continue;
    const map = {};
    for (const item of grp) {
      if (item?.key && item?.value && !map[item.key]) map[item.key] = String(item.value).trim();
    }
    if (map.CIDR && !flat.cidr) {
      const parts = map.CIDR.split(",").map((s) => s.trim()).filter(Boolean);
      flat.cidr = parts[0] || "";
      flat.allCidrs = parts;
    }
    if (map.inetnum && !flat.inetnum) flat.inetnum = map.inetnum;
    if (map.NetName && !flat.netName) flat.netName = map.NetName;
    if (map.netname && !flat.netName) flat.netName = map.netname;
    if (map.Organization && !flat.org) flat.org = map.Organization.replace(/&amp;/g, "&").replace(/\s*\([^)]*\)\s*$/, "");
    if (map.OrgName && !flat.orgName) flat.orgName = map.OrgName.replace(/&amp;/g, "&");
    if (map.descr && !flat.descr) flat.descr = map.descr.replace(/&amp;/g, "&");
    if (map.Country && !orgCountry) orgCountry = map.Country.toUpperCase();
    if (map.country && !flat.netCountry) flat.netCountry = map.country.toUpperCase();
    if ((map.CIDR || map.NetRange || map.inetnum) && (map.RegDate || map.created) && !netRegDate) {
      netRegDate = (map.RegDate || map.created).slice(0, 10);
    }
  }
  const rir = (whoisJson?.data?.authorities?.[0] || "").toUpperCase();
  return {
    cidr: flat.cidr || flat.inetnum || "",
    netName: flat.netName || "",
    org: flat.orgName || flat.org || flat.descr || "",
    country: flat.netCountry || orgCountry || "",
    regDate: netRegDate,
    rir,
  };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // 0. 线上域名强制 HTTP -> HTTPS 301 升级（保障 Web Crypto PKCE 与 Spotify EME 安全上下文）
    if (url.protocol === "http:" && url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }

    // 0.5 Giscus 自定义主题 CSS 跨域直出（开启 CORS 供 https://giscus.app iframe 加载）
    if (url.pathname.startsWith("/giscus/")) {
      const corsHeaders = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Cross-Origin-Resource-Policy": "cross-origin",
      };
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders });
      }
      if (env.ASSETS) {
        const assetRes = await env.ASSETS.fetch(request);
        const headers = new Headers(assetRes.headers);
        for (const [k, v] of Object.entries(corsHeaders)) headers.set(k, v);
        if (url.pathname.endsWith(".css")) {
          headers.set("Content-Type", "text/css; charset=utf-8");
        }
        return new Response(assetRes.body, {
          status: assetRes.status,
          statusText: assetRes.statusText,
          headers,
        });
      }
    }

    // 1. 发起 GitHub OAuth 授权跳转
    if (url.pathname === "/api/auth" || url.pathname === "/auth") {
      if (!env.GITHUB_CLIENT_ID) {
        return new Response("未配置环境变量 GITHUB_CLIENT_ID，请在 Cloudflare Worker Settings -> Variables and Secrets 中添加。", {
          status: 500,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }
      const scope = url.searchParams.get("scope") || "repo";
      const state = crypto.randomUUID();
      const callbackPath = url.pathname.startsWith("/api/") ? "/api/callback" : "/callback";
      const authUrl = new URL("https://github.com/login/oauth/authorize");
      authUrl.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
      authUrl.searchParams.set("redirect_uri", `${url.origin}${callbackPath}`);
      authUrl.searchParams.set("scope", scope);
      authUrl.searchParams.set("state", state);

      return new Response(null, {
        status: 302,
        headers: {
          Location: authUrl.toString(),
          "Set-Cookie": `cms_oauth_state=${state}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`,
        },
      });
    }

    // 2. 接收 GitHub 回调并通过 postMessage 将 Token 传回 /admin 窗口
    if (url.pathname === "/api/callback" || url.pathname === "/callback") {
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      const cookies = parseCookies(request.headers.get("Cookie"));

      if (!code) {
        return new Response("缺少 GitHub 授权参数 code", { status: 400 });
      }
      if (cookies.cms_oauth_state && state !== cookies.cms_oauth_state) {
        return new Response("OAuth state 校验不匹配，请关闭窗口重试", { status: 403 });
      }

      const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": "Yoonkee-Blog-CMS",
        },
        body: JSON.stringify({
          client_id: env.GITHUB_CLIENT_ID,
          client_secret: env.GITHUB_CLIENT_SECRET,
          code,
        }),
      });
      const data = await tokenRes.json();
      const status = data.access_token ? "success" : "error";
      const payload = data.access_token
        ? { token: data.access_token, provider: "github" }
        : { error: data.error_description || data.error || "OAuth 换取 Token 失败" };

      const message = `authorization:github:${status}:${JSON.stringify(payload)}`;
      const html = `<!doctype html><meta charset="utf-8"><title>正在完成登录…</title><p style="font:14px/1.6 system-ui,sans-serif;padding:24px;color:#555">正在返回管理后台…</p><script>
        (function() {
          const msg = ${JSON.stringify(message)};
          function onMessage(e) {
            if (e.origin !== window.location.origin) return;
            window.removeEventListener("message", onMessage, false);
            window.opener.postMessage(msg, e.origin);
            setTimeout(function() { window.close(); }, 600);
          }
          window.addEventListener("message", onMessage, false);
          if (window.opener) {
            window.opener.postMessage("authorizing:github", window.location.origin);
          }
        })();
      </script>`;

      return new Response(html, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Set-Cookie": "cms_oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0",
        },
      });
    }

    // 3. 推文卡片图片与视频同域加速代理（仅限 twimg.com 官方媒体域名，支持 Range 视频流拖动）
    if (url.pathname === "/api/media") {
      const targetRaw = url.searchParams.get("u");
      if (!targetRaw) return new Response("Missing media url", { status: 400 });
      let target;
      try {
        target = new URL(targetRaw);
      } catch {
        return new Response("Invalid media url", { status: 400 });
      }
      const allowedHosts = ["video.twimg.com", "pbs.twimg.com", "abs.twimg.com"];
      if (target.protocol !== "https:" || !allowedHosts.includes(target.hostname)) {
        return new Response("Forbidden media host", { status: 403 });
      }

      const fwdHeaders = new Headers({
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept: request.headers.get("Accept") || "*/*",
      });
      const range = request.headers.get("Range");
      if (range) fwdHeaders.set("Range", range);

      const upstream = await fetch(target.toString(), { headers: fwdHeaders });
      const resHeaders = new Headers();
      for (const key of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag"]) {
        const val = upstream.headers.get(key);
        if (val) resHeaders.set(key, val);
      }
      resHeaders.set("Cache-Control", "public, max-age=86400");
      resHeaders.set("Access-Control-Allow-Origin", url.origin);

      return new Response(upstream.body, {
        status: upstream.status,
        headers: resHeaders,
      });
    }

    // 4. 多源实时 IP 纯净度与归属穿透聚合网关（主源 ipforai.cc/json + RIPEstat WHOIS/BGP + PeeringDB + ip-api + ipapi.is）
    if (url.pathname === "/api/ip-intel") {
      const customIp = (url.searchParams.get("ip") || "").trim();
      const cfIp = (request.headers.get("CF-Connecting-IP") || "").trim();
      const targetIp = isValidIpQuery(customIp) ? customIp : isValidIpQuery(cfIp) ? cfIp : "";
      const isSelf = !customIp || customIp === cfIp;

      const t0 = Date.now();
      const ipQuerySuffix = targetIp ? `?ip=${encodeURIComponent(targetIp)}` : "";
      const knownAsn = isSelf && request.cf?.asn ? Number(request.cf.asn) : 0;

      const [ipforai, ipapiCom, ipapiIs, ripeWhois, ripePrefix, earlyPdb, earlyAsnWhois] = await Promise.all([
        fetchJsonWithTimeout(`https://ipforai.cc/json${ipQuerySuffix}`, 3600),
        fetchJsonWithTimeout(`http://ip-api.com/json/${encodeURIComponent(targetIp)}?fields=66846719&lang=zh-CN`, 2800),
        fetchJsonWithTimeout(`https://api.ipapi.is/${targetIp ? `?q=${encodeURIComponent(targetIp)}` : ""}`, 2800),
        targetIp ? fetchJsonWithTimeout(`https://stat.ripe.net/data/whois/data.json?resource=${encodeURIComponent(targetIp)}`, 3200) : Promise.resolve(null),
        targetIp ? fetchJsonWithTimeout(`https://stat.ripe.net/data/prefix-overview/data.json?resource=${encodeURIComponent(targetIp)}`, 2800) : Promise.resolve(null),
        knownAsn ? fetchJsonWithTimeout(`https://www.peeringdb.com/api/net?asn=${knownAsn}`, 2600) : Promise.resolve(null),
        knownAsn ? fetchJsonWithTimeout(`https://stat.ripe.net/data/whois/data.json?resource=AS${knownAsn}`, 2800) : Promise.resolve(null),
      ]);

      const primary = ipforai?.ipv4 || ipforai?.ipv6 || null;
      const asnNum =
        primary?.asn ||
        (typeof ipapiCom?.as === "string" && /^AS(\d+)/i.test(ipapiCom.as) ? Number(RegExp.$1) : 0) ||
        (typeof ipapiIs?.asn === "string" && /^AS(\d+)/i.test(ipapiIs.asn) ? Number(RegExp.$1) : 0) ||
        knownAsn;

      const resolvedIp = primary?.ip || ipapiCom?.query || ipapiIs?.ip || targetIp || "";
      const [peeringRes, lateWhois, latePrefix, asnWhois] = await Promise.all([
        earlyPdb ? Promise.resolve(earlyPdb) : asnNum ? fetchJsonWithTimeout(`https://www.peeringdb.com/api/net?asn=${asnNum}`, 2400) : Promise.resolve(null),
        ripeWhois ? Promise.resolve(ripeWhois) : resolvedIp ? fetchJsonWithTimeout(`https://stat.ripe.net/data/whois/data.json?resource=${encodeURIComponent(resolvedIp)}`, 2800) : Promise.resolve(null),
        ripePrefix ? Promise.resolve(ripePrefix) : resolvedIp ? fetchJsonWithTimeout(`https://stat.ripe.net/data/prefix-overview/data.json?resource=${encodeURIComponent(resolvedIp)}`, 2400) : Promise.resolve(null),
        earlyAsnWhois ? Promise.resolve(earlyAsnWhois) : asnNum ? fetchJsonWithTimeout(`https://stat.ripe.net/data/whois/data.json?resource=AS${asnNum}`, 2400) : Promise.resolve(null),
      ]);

      const whoisInfo = parseRipeWhois(lateWhois);
      const asnWhoisInfo = parseRipeWhois(asnWhois);
      const pdb = peeringRes?.data?.[0] || null;
      const bgpPrefix = latePrefix?.data?.resource || "";
      const cfMeta = isSelf && request.cf
        ? {
            colo: request.cf.colo || "",
            httpProtocol: request.cf.httpProtocol || "",
            tlsVersion: request.cf.tlsVersion || "",
            country: request.cf.country || "",
          }
        : null;

      const payload = {
        ok: Boolean(resolvedIp),
        elapsedMs: Date.now() - t0,
        queriedIp: resolvedIp,
        isSelf,
        edge: cfMeta,
        ipforai,
        geo: ipapiCom?.status === "success" ? ipapiCom : null,
        ipapiIs: ipapiIs?.ip ? ipapiIs : null,
        whois: whoisInfo,
        asnCountry: asnWhoisInfo?.country || whoisInfo?.country || "",
        bgpPrefix,
        peering: pdb
          ? {
              name: pdb.name || "",
              infoType: pdb.info_type || "",
              infoRatio: pdb.info_ratio || "",
              infoScope: pdb.info_scope || "",
              infoTraffic: pdb.info_traffic || "",
              website: pdb.website || "",
            }
          : null,
      };

      return new Response(JSON.stringify(payload), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "private, no-store",
          "Access-Control-Allow-Origin": url.origin,
        },
      });
    }

    // 4.5 自动同步歌词多源检索聚合接口（LRCLIB 优先 + 华语曲库 LRC 兜底）
    if (url.pathname === "/api/lyrics") {
      const rawTitle = (url.searchParams.get("title") || "").trim();
      const rawArtist = (url.searchParams.get("artist") || "").trim();
      const durSec = Number(url.searchParams.get("duration") || 0);

      if (!rawTitle) {
        return new Response(JSON.stringify({ ok: false, lrc: "" }), {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }

      // 清洗常见后缀噪音（如 - Remastered, (Live), feat. 等）提升匹配命中率
      const cleanTitle = rawTitle
        .replace(/\s*[-–—]\s*(?:\d{4}\s*)?(?:remaster(?:ed)?|live|version|edit|mono|stereo).*$/i, "")
        .replace(/\s*\((?:feat\.|ft\.|with\s|live|remaster|示例)[^)]*\)/gi, "")
        .trim() || rawTitle;
      const cleanArtist = rawArtist
        .replace(/\s*\/\s*.*$/, "")
        .replace(/^(?:纯音乐|本地歌单|Spotify|未知.*)$/i, "")
        .trim();

      const pickBestCandidate = (items, getDurSec, getLrc) => {
        const valid = items
          .map((it) => ({ lrc: getLrc(it) || "", dur: Number(getDurSec(it) || 0) }))
          .filter((it) => /\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/.test(it.lrc));
        if (!valid.length) return "";
        if (durSec > 5) {
          valid.sort((a, b) => Math.abs(a.dur - durSec) - Math.abs(b.dur - durSec));
        }
        return valid[0].lrc;
      };

      let syncedLrc = "";
      let source = "";

      // 源 1：LRCLIB 开源同步歌词库
      const q1 = cleanArtist ? `${cleanTitle} ${cleanArtist}` : cleanTitle;
      const lrcLibList = await fetchJsonWithTimeout(
        `https://lrclib.net/api/search?q=${encodeURIComponent(q1)}`,
        3800,
      );
      if (Array.isArray(lrcLibList) && lrcLibList.length) {
        syncedLrc = pickBestCandidate(lrcLibList, (i) => i.duration, (i) => i.syncedLyrics);
        if (syncedLrc) source = "lrclib";
      }

      // 若带歌手名未命中（如中英译名差异 Jay Chou vs 周杰伦），仅用纯净歌名二次检索 LRCLIB
      if (!syncedLrc && cleanArtist) {
        const lrcLibTitleOnly = await fetchJsonWithTimeout(
          `https://lrclib.net/api/search?q=${encodeURIComponent(cleanTitle)}`,
          3200,
        );
        if (Array.isArray(lrcLibTitleOnly) && lrcLibTitleOnly.length) {
          syncedLrc = pickBestCandidate(lrcLibTitleOnly, (i) => i.duration, (i) => i.syncedLyrics);
          if (syncedLrc) source = "lrclib";
        }
      }

      // 源 2：华语流行曲库公开 LRC 兜底
      if (!syncedLrc) {
        try {
          const ctl = new AbortController();
          const tmr = setTimeout(() => ctl.abort(), 3800);
          const searchBody = new URLSearchParams({ s: q1, type: "1", offset: "0", limit: "6" });
          const searchRes = await fetch("https://music.163.com/api/search/get", {
            method: "POST",
            signal: ctl.signal,
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              Referer: "https://music.163.com/",
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            },
            body: searchBody,
          });
          clearTimeout(tmr);
          if (searchRes.ok) {
            const sJson = await searchRes.json();
            const songs = sJson?.result?.songs || [];
            if (songs.length) {
              if (durSec > 5) {
                songs.sort(
                  (a, b) => Math.abs((a.duration || 0) / 1000 - durSec) - Math.abs((b.duration || 0) / 1000 - durSec),
                );
              }
              for (const cand of songs.slice(0, 2)) {
                const lyrJson = await fetchJsonWithTimeout(
                  `https://music.163.com/api/song/lyric?id=${cand.id}&lv=1`,
                  3000,
                  { Referer: "https://music.163.com/" },
                );
                const raw = lyrJson?.lrc?.lyric || "";
                if (/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/.test(raw)) {
                  syncedLrc = raw;
                  source = "netease";
                  break;
                }
              }
            }
          }
        } catch {}
      }

      return new Response(JSON.stringify({ ok: Boolean(syncedLrc), source, lrc: syncedLrc }), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": syncedLrc ? "public, max-age=86400" : "no-store",
        },
      });
    }

    // 4.4 同域 GitHub 仓库实时状态边缘缓存网关（每 30 分钟自动回源刷新 stars / forks / pushedAt）
    if (url.pathname === "/api/gh-repo" && request.method === "GET") {
      const repo = (url.searchParams.get("repo") || "").trim();
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
        return new Response(JSON.stringify({ ok: false, error: "Invalid repo slug" }), {
          status: 400,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }

      const cacheKey = new Request(`https://gh-repo-cache.yoonkee.internal/v1/${repo.toLowerCase()}`);
      const edgeCache = typeof caches !== "undefined" ? caches.default : null;
      if (edgeCache) {
        const hit = await edgeCache.match(cacheKey);
        if (hit) return hit;
      }

      const ghHeaders = {
        Accept: "application/vnd.github+json",
        "User-Agent": "yoonkee-blog-worker",
      };
      if (env && env.GITHUB_TOKEN) {
        ghHeaders.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
      }

      try {
        const ghRes = await fetch(`https://api.github.com/repos/${repo}`, { headers: ghHeaders });
        if (!ghRes.ok) {
          return new Response(JSON.stringify({ ok: false, status: ghRes.status }), {
            status: ghRes.status === 404 ? 404 : 502,
            headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
          });
        }
        const d = await ghRes.json();
        const spdx = d.license?.spdx_id;
        const payload = {
          ok: true,
          repo: d.full_name || repo,
          stars: typeof d.stargazers_count === "number" ? d.stargazers_count : 0,
          forks: typeof d.forks_count === "number" ? d.forks_count : 0,
          language: d.language || "",
          license: spdx && spdx !== "NOASSERTION" ? String(spdx) : "",
          pushedAt: d.pushed_at || d.updated_at || "",
        };
        const resp = new Response(JSON.stringify(payload), {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "public, max-age=1800, s-maxage=1800",
          },
        });
        if (edgeCache && ctx && typeof ctx.waitUntil === "function") {
          ctx.waitUntil(edgeCache.put(cacheKey, resp.clone()));
        }
        return resp;
      } catch {
        return new Response(JSON.stringify({ ok: false, error: "Upstream error" }), {
          status: 502,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
        });
      }
    }

    // 4.5 同域边缘全站自动中英互译网关（内置双源神经引擎与 Edge Cache，支持可选接入 LLM / DeepL）
    if (url.pathname === "/api/translate") {
      return handleTranslateRequest(request, env || {}, ctx);
    }

    // 5. 其余未命中静态文件的路径交回 Assets 层（按 not_found_handling 返回 404.html）
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not Found", { status: 404 });
  },
};
