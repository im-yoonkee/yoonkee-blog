/**
 * 音源 Provider 注册表与框架级优先级回退链（Fallback Chain）+ 薄适配层
 *
 * 对接 providers.js 薄适配职责（零侵入，不改动 providers.js 核心请求逻辑）：
 * 1. providers.js 中 getUrl / search / getPic 失败一律 throw，成功直接返回直链字符串或数组；
 *    本层自动捕获 throw 并在链内 fallback 下一个节点，全部失败转换为框架标准 { error }，成功转换为 { url }；
 * 2. 对未显式返回 qualitys 字段的子源（如汽水 qishui），在适配层补齐默认音质档位 ['320k']，保证前端音质胶囊与点播正常；
 * 3. 为不同特性的子源配置外层超时保护（如链首易限流节点快速超时让位，串行多页搜索节点预留充足窗口）。
 */
import {
  CHAIN_NODE_TIMEOUT_MS,
  PLATFORM_PRIORITY,
  SEARCH_TIMEOUT_MS,
} from "../config.js";
import { qishui, suyinKw, tang } from "./providers.js";

/** @type {Map<string, { source: string, nodes: Array<any>, searchNode: any | null }>} */
const registry = new Map();

/**
 * 极轻量 1 字节 Range 探活：拦截上游 API 缓存的 403/404/410 过期音频死链，促发回退链或音质自动降级
 */
async function verifyAudioUrlAlive(rawUrl, signal) {
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => ctl.abort(), 2800);
  try {
    const res = await fetch(rawUrl, {
      method: "GET",
      headers: {
        Range: "bytes=0-0",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      },
      redirect: "follow",
      signal: ctl.signal,
    });
    res.body?.cancel?.();
    // 401/403/404/410/5xx 明确为失效死链，抛错让回退链继续尝试下一节点或低一档音质
    if (res.status >= 400) {
      throw new Error(`音频直链已过期或不可用 (HTTP ${res.status})`);
    }
    return true;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("音频直链已过期")) {
      throw err;
    }
    // 若仅因探测超时等网络抖动未确认状态，放行交由 proxy 实际拉流
    return true;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

/**
 * 薄适配包装器：在不修改原 provider 对象的前提下附加框架层超时参数、过期死链探活与结果归一化
 */
export function adaptProvider(rawProvider, options = {}) {
  const {
    searchTimeoutMs,
    timeoutMs,
    defaultQualities = ["320k"],
    probeAlive = true,
    internalQualityFallback = false,
  } = options;
  const wrapped = {
    name: rawProvider?.name || "provider",
    internalQualityFallback,
    ...(searchTimeoutMs ? { searchTimeoutMs } : {}),
    ...(timeoutMs ? { timeoutMs } : {}),
  };

  if (typeof rawProvider?.search === "function") {
    wrapped.search = async (keyword) => {
      const list = await rawProvider.search(keyword);
      if (!Array.isArray(list)) return [];
      return list.map((item) => {
        const hasQualities =
          Array.isArray(item?.qualitys) ? item.qualitys.length > 0 : Boolean(item?.qualitys);
        return {
          ...item,
          qualitys: hasQualities ? item.qualitys : [...defaultQualities],
        };
      });
    };
  }

  if (typeof rawProvider?.getUrl === "function") {
    wrapped.getUrl = async (info, quality, ctx = {}) => {
      const url = await rawProvider.getUrl(info, quality);
      const cleanUrl =
        typeof url === "string"
          ? url.trim()
          : url && typeof url === "object" && typeof url.url === "string"
            ? url.url.trim()
            : "";
      if (!cleanUrl) {
        throw new Error("未返回有效音频直链");
      }
      if (probeAlive) {
        await verifyAudioUrlAlive(cleanUrl, ctx.signal);
      }
      return { url: cleanUrl };
    };
  }

  if (typeof rawProvider?.getPic === "function") {
    wrapped.getPic = async (info) => {
      const url = await rawProvider.getPic(info);
      if (typeof url === "string" && url.trim()) {
        return { url: url.trim() };
      }
      if (url && typeof url === "object" && typeof url.url === "string" && url.url.trim()) {
        return { url: url.url.trim() };
      }
      throw new Error("未返回有效封面地址");
    };
  }

  return wrapped;
}

/**
 * 为单次异步节点调用包裹独立 AbortController 超时保护
 */
export async function runWithAbortTimeout(timeoutMs, parentSignal, taskFn) {
  const ctl = new AbortController();
  let timer = null;

  const onParentAbort = () => {
    ctl.abort(parentSignal?.reason || new Error("Aborted"));
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      ctl.abort(parentSignal.reason || new Error("Aborted"));
    } else {
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }

  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`音源节点请求超时 (${timeoutMs}ms)`);
      ctl.abort(err);
      reject(err);
    }, timeoutMs);
  });

  try {
    return await Promise.race([taskFn(ctl.signal), timeoutPromise]);
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (parentSignal) parentSignal.removeEventListener("abort", onParentAbort);
  }
}

/**
 * 按平台标识 source 注册单个 Provider 或优先级回退链数组 [p1, p2, ...]
 */
export function registerProvider(source, providerOrChain) {
  const key = String(source || "").trim();
  if (!key) throw new Error("Provider source 不能为空");

  let nodes = [];
  let explicitSearchNode = null;

  if (Array.isArray(providerOrChain)) {
    nodes = providerOrChain.filter((n) => n && typeof n === "object");
  } else if (providerOrChain && typeof providerOrChain === "object") {
    if (Array.isArray(providerOrChain.chain)) {
      nodes = providerOrChain.chain.filter((n) => n && typeof n === "object");
      if (typeof providerOrChain.search === "function") {
        explicitSearchNode = providerOrChain;
      }
    } else {
      nodes = [providerOrChain];
    }
  }

  if (nodes.length === 0 && !explicitSearchNode) {
    throw new Error(`Provider "${key}" 至少需要包含一个有效节点`);
  }

  const searchNode =
    explicitSearchNode || nodes.find((n) => typeof n.search === "function") || null;
  const hasUrlNode = nodes.some((n) => typeof n.getUrl === "function");

  if (!searchNode && !hasUrlNode) {
    throw new Error(`Provider "${key}" 必须至少实现 search 或 getUrl 方法`);
  }

  registry.set(key, {
    source: key,
    nodes,
    searchNode,
  });
}

export function clearProviders() {
  registry.clear();
}

export function hasProvider(source) {
  return registry.has(String(source || "").trim());
}

/**
 * 获取按优先级排好序的全部已注册 source 列表（酷我 kw 排最前）
 */
export function listRegisteredSources() {
  const keys = [...registry.keys()];
  const rankOf = (src) => {
    const idx = PLATFORM_PRIORITY.indexOf(src);
    return idx >= 0 ? idx : PLATFORM_PRIORITY.length + keys.indexOf(src);
  };
  return keys.sort((a, b) => rankOf(a) - rankOf(b));
}

/** 获取所有具备 search 实现的平台列表（已按优先级排序） */
export function listSearchableSources() {
  return listRegisteredSources().filter((src) => Boolean(registry.get(src)?.searchNode));
}

/**
 * 执行指定平台的单实现搜索（内置独立 AbortController 超时隔离）
 */
export async function executePlatformSearch(source, keyword, ctx = {}) {
  const entry = registry.get(String(source || "").trim());
  if (!entry || !entry.searchNode) {
    return [];
  }
  const timeoutMs =
    Number(entry.searchNode.searchTimeoutMs) > 0
      ? Number(entry.searchNode.searchTimeoutMs)
      : SEARCH_TIMEOUT_MS;

  const rawList = await runWithAbortTimeout(timeoutMs, ctx.signal, (signal) =>
    entry.searchNode.search(keyword, { ...ctx, signal, source: entry.source }),
  );
  return Array.isArray(rawList) ? rawList : [];
}

/**
 * 通用链式回退执行器（getUrl / getPic）：
 * 按数组顺序依次尝试，节点 throw / 超时 / 空串 / { error } 自动 fallback 下一个节点，全部失败返回 { error }
 */
async function executeFallbackChain(source, methodName, invokeNode, parentSignal) {
  const key = String(source || "").trim();
  const entry = registry.get(key);
  if (!entry) {
    return { error: `未注册的音源平台: ${key}` };
  }

  const candidates = entry.nodes.filter((n) => typeof n[methodName] === "function");
  if (candidates.length === 0) {
    return { error: `平台 ${key} 未提供 ${methodName} 实现` };
  }

  let lastError = "";

  for (let i = 0; i < candidates.length; i++) {
    const node = candidates[i];
    const nodeLabel = node.name || `${key}#${i + 1}`;
    const timeoutMs =
      Number(node.timeoutMs) > 0 ? Number(node.timeoutMs) : CHAIN_NODE_TIMEOUT_MS;

    try {
      const res = await runWithAbortTimeout(timeoutMs, parentSignal, (signal) =>
        invokeNode(node, signal),
      );

      if (typeof res === "string" && res.trim()) {
        return { url: res.trim(), provider: nodeLabel };
      }
      if (res && typeof res === "object") {
        if (typeof res.url === "string" && res.url.trim() && !res.error) {
          return { url: res.url.trim(), provider: nodeLabel };
        }
        if (res.error) {
          lastError = `[${nodeLabel}] ${String(res.error)}`;
          continue;
        }
      }
      lastError = `[${nodeLabel}] 返回空地址`;
    } catch (err) {
      lastError = `[${nodeLabel}] ${String(err?.message || err || "请求异常")}`;
    }
  }

  return { error: lastError || `平台 ${key} 回退链全部节点均解析失败` };
}

const QUALITY_FALLBACK_LADDER = ["flac24bit", "flac", "320k", "128k"];

export async function executeChainGetUrl(source, info, quality, ctx = {}) {
  const reqQ = String(quality || "320k").trim();
  const entry = registry.get(String(source || "").trim());
  const allSelfFallback =
    entry &&
    entry.nodes.length > 0 &&
    entry.nodes
      .filter((n) => typeof n.getUrl === "function")
      .every((n) => Boolean(n.internalQualityFallback));

  const ladderIdx = QUALITY_FALLBACK_LADDER.indexOf(reqQ);
  const qualitiesToTry = allSelfFallback
    ? [reqQ]
    : ladderIdx >= 0
      ? QUALITY_FALLBACK_LADDER.slice(ladderIdx)
      : [reqQ, "320k", "128k"];

  let firstErr = "";
  for (const q of qualitiesToTry) {
    const res = await executeFallbackChain(
      source,
      "getUrl",
      (node, signal) => node.getUrl(info, q, { ...ctx, signal }),
      ctx.signal,
    );
    if (res.url) {
      return { ...res, quality: q };
    }
    if (!firstErr && res.error) firstErr = res.error;
  }
  return { error: firstErr || `平台 ${source} 所有可用音质均无法获取有效播放地址` };
}

export async function executeChainGetPic(source, info, ctx = {}) {
  return executeFallbackChain(
    source,
    "getPic",
    (node, signal) => node.getPic(info, { ...ctx, signal }),
    ctx.signal,
  );
}

// ──── 仅注册 providers.js 最新实测存活源（已死源与被星海实例禁用的 tx/kw/kg/mg 分支均不注册） ────

// 1. QQ音乐 (tx，主力首选)：官方搜索接口 + tang 解析全档 VIP 解锁（内部已含 TANG_QUALITY_CHAIN 降级）
registerProvider("tx", [
  adaptProvider(tang, {
    searchTimeoutMs: 4500,
    timeoutMs: 6500,
    internalQualityFallback: true,
  }),
]);

// 2. 酷我 (kw，优先级第二)：溯音酷我（串行翻 3 页搜索预留 6.5s；单档 410 过期时支持外层梯队降级）
registerProvider("kw", [
  adaptProvider(suyinKw, { searchTimeoutMs: 6500, timeoutMs: 8000 }),
]);

// 3. 汽水 (qs，优先级第三)：汽水 H5 搜索+播放+封面一体
registerProvider("qs", [
  adaptProvider(qishui, {
    searchTimeoutMs: 3500,
    timeoutMs: 5000,
    defaultQualities: ["320k"],
    internalQualityFallback: true,
  }),
]);
