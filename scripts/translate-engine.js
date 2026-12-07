/**
 * 同域边缘多级自动翻译网关（内置于 Cloudflare Worker /api/translate）
 *
 * 引擎优先级（自动降级与故障转移）：
 * 1. 可选大模型引擎：配置 TRANSLATE_LLM_API_KEY（支持 OpenAI / DeepSeek / Gemini OpenAI 兼容接口）
 * 2. 可选 DeepL 引擎：配置 DEEPL_API_KEY（自动识别 Free :fx 与 Pro 端点）
 * 3. 默认免 Key 双源神经引擎：Microsoft Edge Azure Neural MT（原生批量数组） <-> Google GTX Neural MT 自动互备
 *
 * 缓存策略：
 * - 内存 LRU 缓存（单实例热复用） + Cloudflare Edge Cache API（跨请求 30 天持久化缓存）
 */

const MEM_CACHE = new Map();
const MEM_CACHE_MAX = 2000;

let cachedEdgeJwt = "";
let cachedEdgeJwtExp = 0;

function getMemCache(key) {
  const val = MEM_CACHE.get(key);
  if (val !== undefined) {
    // 刷新 LRU 顺序
    MEM_CACHE.delete(key);
    MEM_CACHE.set(key, val);
  }
  return val;
}

function setMemCache(key, val) {
  if (MEM_CACHE.has(key)) MEM_CACHE.delete(key);
  MEM_CACHE.set(key, val);
  if (MEM_CACHE.size > MEM_CACHE_MAX) {
    const oldest = MEM_CACHE.keys().next().value;
    if (oldest !== undefined) MEM_CACHE.delete(oldest);
  }
}

async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function getEdgeCache() {
  try {
    if (typeof caches !== "undefined" && caches.default) return caches.default;
  } catch {}
  return null;
}

async function readEdgeCache(cacheKeyUrl) {
  const edgeCache = getEdgeCache();
  if (!edgeCache) return null;
  try {
    const hit = await edgeCache.match(cacheKeyUrl);
    if (!hit || !hit.ok) return null;
    const data = await hit.json();
    return typeof data?.t === "string" ? data.t : null;
  } catch {
    return null;
  }
}

async function writeEdgeCache(cacheKeyUrl, translatedText) {
  const edgeCache = getEdgeCache();
  if (!edgeCache) return;
  try {
    const res = new Response(JSON.stringify({ t: translatedText }), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=2592000",
      },
    });
    await edgeCache.put(cacheKeyUrl, res);
  } catch {}
}

// ──── 引擎 1：OpenAI 兼容大模型接口（DeepSeek / Gemini / OpenAI 等） ────
async function translateViaLlm(texts, targetLang, env) {
  const apiKey = env?.TRANSLATE_LLM_API_KEY;
  if (!apiKey) return null;
  const baseUrl = (env.TRANSLATE_LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = env.TRANSLATE_LLM_MODEL || "gpt-4o-mini";
  const langLabel = targetLang === "en" ? "natural, idiomatic English" : "地道、自然的现代简体中文";

  const sysPrompt =
    `You are an expert bilingual technical blog translator. Translate each item in the input JSON string array into ${langLabel}. ` +
    `Rules:\n` +
    `1. Return ONLY a valid JSON object {"translations": ["...", ...]} with the EXACT same array length and order.\n` +
    `2. Preserve inline placeholders like ⟦C0⟧, ⟦A1⟧, <t0>...</t0>, URLs, code identifiers, and developer terms (e.g., Vibe Coding, Agent, Astro, Cursor, Codex, Antigravity, TypeScript, Cloudflare Workers) intact.\n` +
    `3. Keep the tone concise, thoughtful, and authentic to an independent developer's blog.`;

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 9500);
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      signal: ctl.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: sysPrompt },
          { role: "user", content: JSON.stringify(texts) },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const raw = data?.choices?.[0]?.message?.content || "";
    const parsed = JSON.parse(raw);
    const arr = Array.isArray(parsed) ? parsed : parsed?.translations;
    if (Array.isArray(arr) && arr.length === texts.length && arr.every((x) => typeof x === "string")) {
      return { list: arr, provider: "llm" };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ──── 引擎 2：DeepL 官方 API（支持 Free :fx 与 Pro） ────
async function translateViaDeepL(texts, targetLang, env) {
  const apiKey = env?.DEEPL_API_KEY;
  if (!apiKey) return null;
  const host = apiKey.trim().endsWith(":fx") ? "https://api-free.deepl.com" : "https://api.deepl.com";
  const target = targetLang === "en" ? "EN-US" : "ZH-HANS";

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 7500);
  try {
    const res = await fetch(`${host}/v2/translate`, {
      method: "POST",
      signal: ctl.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `DeepL-Auth-Key ${apiKey.trim()}`,
      },
      body: JSON.stringify({
        text: texts,
        target_lang: target,
        preserve_formatting: true,
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const arr = data?.translations?.map((item) => item?.text);
    if (Array.isArray(arr) && arr.length === texts.length && arr.every((x) => typeof x === "string")) {
      return { list: arr, provider: "deepl" };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ──── 引擎 3A（默认免 Key 主力）：Microsoft Edge Azure Neural MT 批量数组接口 ────
async function getEdgeAuthToken() {
  const now = Date.now();
  if (cachedEdgeJwt && now < cachedEdgeJwtExp) return cachedEdgeJwt;

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 3800);
  try {
    const res = await fetch("https://edge.microsoft.com/translate/auth", {
      signal: ctl.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      },
    });
    if (!res.ok) return "";
    const token = (await res.text()).trim();
    if (!token || token.length < 20) return "";
    cachedEdgeJwt = token;
    // 默认缓存 8 分钟（Token 有效期 10 分钟）
    cachedEdgeJwtExp = now + 8 * 60 * 1000;
    return token;
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

async function translateViaEdgeBatch(texts, targetLang) {
  const token = await getEdgeAuthToken();
  if (!token) return null;
  const toParam = targetLang === "en" ? "en" : "zh-Hans";

  // 单批上限 40 条，超出时自动分批
  const BATCH_SIZE = 40;
  const out = [];

  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const slice = texts.slice(i, i + BATCH_SIZE);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 6000);
    try {
      const apiUrl = `https://api-edge.cognitive.microsofttranslator.com/translate?from=&to=${toParam}&api-version=3.0&includeSentenceLength=false`;
      const res = await fetch(apiUrl, {
        method: "POST",
        signal: ctl.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
        },
        body: JSON.stringify(slice.map((t) => ({ Text: t }))),
      });
      if (!res.ok) {
        if (res.status === 401) {
          cachedEdgeJwt = "";
          cachedEdgeJwtExp = 0;
        }
        return null;
      }
      const data = await res.json();
      if (!Array.isArray(data) || data.length !== slice.length) return null;
      for (const row of data) {
        const translated = row?.translations?.[0]?.text;
        if (typeof translated !== "string") return null;
        out.push(translated);
      }
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return { list: out, provider: "edge-nmt" };
}

// ──── 引擎 3B（默认免 Key 热备）：Google GTX Neural MT 并发分块接口 ────
async function gtxSingle(q, tl) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 5000);
  try {
    const u = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(q)}`;
    const res = await fetch(u, {
      signal: ctl.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      },
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data?.[0])) return null;
    return data[0].map((seg) => (Array.isArray(seg) ? seg[0] || "" : "")).join("");
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function translateViaGoogleGtx(texts, targetLang) {
  const tl = targetLang === "en" ? "en" : "zh-CN";
  const SEP = "\n⟦§⟧\n";
  const SPLIT_RE = /\s*⟦\s*§\s*⟧\s*/;

  // 将相邻段落合并为 <= 1400 字符、最多 12 条的分块，大幅压缩 Cloudflare Worker 子请求数并提速
  const chunks = [];
  let curItems = [];
  let curIndices = [];
  let curLen = 0;

  for (let i = 0; i < texts.length; i++) {
    const t = texts[i];
    if (curItems.length > 0 && (curLen + t.length > 1400 || curItems.length >= 12)) {
      chunks.push({ items: curItems, indices: curIndices });
      curItems = [];
      curIndices = [];
      curLen = 0;
    }
    curItems.push(t);
    curIndices.push(i);
    curLen += t.length + SEP.length;
  }
  if (curItems.length > 0) chunks.push({ items: curItems, indices: curIndices });

  const results = new Array(texts.length);
  let cursor = 0;
  let failed = false;

  const worker = async () => {
    while (!failed) {
      const cIdx = cursor++;
      if (cIdx >= chunks.length) break;
      const chunk = chunks[cIdx];
      if (chunk.items.length === 1) {
        const single = await gtxSingle(chunk.items[0], tl);
        if (typeof single !== "string") {
          failed = true;
          break;
        }
        results[chunk.indices[0]] = single.trim();
        continue;
      }

      const joined = chunk.items.join(SEP);
      const mergedOut = await gtxSingle(joined, tl);
      if (typeof mergedOut === "string") {
        const parts = mergedOut.split(SPLIT_RE);
        if (parts.length === chunk.items.length) {
          for (let j = 0; j < parts.length; j++) {
            results[chunk.indices[j]] = parts[j].trim();
          }
          continue;
        }
      }

      // 若偶发分隔符被合并，自动退回该分块逐条翻译兜底
      for (let j = 0; j < chunk.items.length; j++) {
        const single = await gtxSingle(chunk.items[j], tl);
        if (typeof single !== "string") {
          failed = true;
          break;
        }
        results[chunk.indices[j]] = single.trim();
      }
    }
  };

  const concurrency = Math.min(4, chunks.length);
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  if (failed) return null;
  return { list: results, provider: "google-gtx" };
}

async function translateUncachedBatch(texts, targetLang, env) {
  if (!texts.length) return { list: [], provider: "cache" };

  // 按优先级依次尝试：LLM -> DeepL -> Google GTX Neural MT（合批高速） -> Edge Neural MT（热备）
  const llmRes = await translateViaLlm(texts, targetLang, env);
  if (llmRes) return llmRes;

  const deeplRes = await translateViaDeepL(texts, targetLang, env);
  if (deeplRes) return deeplRes;

  const gtxRes = await translateViaGoogleGtx(texts, targetLang);
  if (gtxRes) return gtxRes;

  const edgeRes = await translateViaEdgeBatch(texts, targetLang);
  if (edgeRes) return edgeRes;

  return null;
}

// 单实例滑动窗口按 IP 速率限制桶（60 秒内单 IP 最多允许 36 次批量翻译调用，防外部脚本滥用）
const ipRateBuckets = new Map();
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQ = 36;

function isAllowedHost(hostname, reqHost) {
  return (
    hostname === "127.0.0.1" ||
    hostname === "localhost" ||
    hostname === reqHost ||
    hostname === "yoonkee.com" ||
    hostname.endsWith(".yoonkee.com")
  );
}

function checkRateLimit(ip) {
  const now = Date.now();
  if (ipRateBuckets.size > 1024) {
    for (const [k, v] of ipRateBuckets.entries()) {
      if (now - v.start >= RATE_WINDOW_MS) ipRateBuckets.delete(k);
    }
  }
  const rec = ipRateBuckets.get(ip);
  if (!rec || now - rec.start >= RATE_WINDOW_MS) {
    ipRateBuckets.set(ip, { start: now, count: 1 });
    return true;
  }
  if (rec.count >= RATE_MAX_REQ) return false;
  rec.count += 1;
  return true;
}

/**
 * 处理 POST /api/translate 请求
 */
export async function handleTranslateRequest(request, env, ctx) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      },
    });
  }

  if (request.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  // 1. 严格同源防盗刷校验（同时拦截伪造异源 Origin 与无 Origin 的裸 curl / 脚本调用）
  const url = new URL(request.url);
  const reqHost = url.hostname;
  const origin = request.headers.get("Origin") || "";
  const referer = request.headers.get("Referer") || "";
  const secSite = request.headers.get("Sec-Fetch-Site") || "";

  if (origin) {
    try {
      const oHost = new URL(origin).hostname;
      if (!isAllowedHost(oHost, reqHost)) {
        return new Response(JSON.stringify({ ok: false, error: "Forbidden origin" }), {
          status: 403,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }
    } catch {
      return new Response(JSON.stringify({ ok: false, error: "Invalid origin" }), { status: 403 });
    }
  } else {
    let refAllowed = secSite === "same-origin";
    if (!refAllowed && referer) {
      try {
        refAllowed = isAllowedHost(new URL(referer).hostname, reqHost);
      } catch {
        refAllowed = false;
      }
    }
    if (!refAllowed && reqHost !== "127.0.0.1" && reqHost !== "localhost") {
      return new Response(JSON.stringify({ ok: false, error: "Missing origin" }), {
        status: 403,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
    }
  }

  // 2. 按客户端 IP 滑动窗口速率限制
  const clientIp =
    request.headers.get("CF-Connecting-IP") ||
    (request.headers.get("X-Forwarded-For") || "").split(",")[0].trim() ||
    "anon";
  if (!checkRateLimit(clientIp)) {
    return new Response(JSON.stringify({ ok: false, error: "Too many translation requests" }), {
      status: 429,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Retry-After": "60",
      },
    });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "Invalid JSON" }), {
      status: 400,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  const rawTexts = Array.isArray(body?.texts) ? body.texts : [];
  const targetLang = body?.to === "en" ? "en" : "zh";

  if (!rawTexts.length || rawTexts.length > 80) {
    return new Response(
      JSON.stringify({ ok: false, error: "texts must be an array of 1..80 strings" }),
      { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } },
    );
  }

  const cleanTexts = rawTexts.map((t) => (typeof t === "string" ? t.slice(0, 2800) : ""));
  const finalOut = new Array(cleanTexts.length).fill("");
  const missIndices = [];
  const missTexts = [];
  const missCacheUrls = [];
  const missMemKeys = [];

  // 1. 先查内存 LRU 与 Cloudflare Edge Cache（对相同重复文本自动去重）
  const dedupMap = new Map();

  for (let i = 0; i < cleanTexts.length; i++) {
    const text = cleanTexts[i];
    if (!text.trim()) {
      finalOut[i] = text;
      continue;
    }
    const memKey = `${targetLang}:${text}`;
    const memHit = getMemCache(memKey);
    if (typeof memHit === "string") {
      finalOut[i] = memHit;
      continue;
    }

    const hash = await sha256Hex(memKey);
    const cacheUrl = `https://tr-cache.yoonkee.internal/v1/${targetLang}/${hash}`;
    const edgeHit = await readEdgeCache(cacheUrl);
    if (typeof edgeHit === "string") {
      setMemCache(memKey, edgeHit);
      finalOut[i] = edgeHit;
      continue;
    }

    if (dedupMap.has(memKey)) {
      dedupMap.get(memKey).indices.push(i);
    } else {
      const slot = {
        pos: missTexts.length,
        indices: [i],
        cacheUrl,
        memKey,
      };
      dedupMap.set(memKey, slot);
      missTexts.push(text);
      missIndices.push(slot);
      missCacheUrls.push(cacheUrl);
      missMemKeys.push(memKey);
    }
  }

  let provider = "cache";
  if (missTexts.length > 0) {
    const batchRes = await translateUncachedBatch(missTexts, targetLang, env);
    if (!batchRes) {
      return new Response(
        JSON.stringify({ ok: false, error: "Upstream translation engines unavailable" }),
        { status: 502, headers: { "Content-Type": "application/json; charset=utf-8" } },
      );
    }
    provider = batchRes.provider;
    const cacheWrites = [];
    for (let k = 0; k < missIndices.length; k++) {
      const slot = missIndices[k];
      const translated = batchRes.list[k] ?? missTexts[k];
      setMemCache(slot.memKey, translated);
      cacheWrites.push(writeEdgeCache(slot.cacheUrl, translated));
      for (const origIdx of slot.indices) {
        finalOut[origIdx] = translated;
      }
    }
    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(Promise.allSettled(cacheWrites));
    } else {
      await Promise.allSettled(cacheWrites);
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      to: targetLang,
      provider,
      translations: finalOut,
    }),
    {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, max-age=3600",
      },
    },
  );
}
