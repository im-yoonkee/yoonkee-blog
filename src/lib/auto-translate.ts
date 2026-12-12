import { getSavedLang, type SiteLang } from "./i18n";

const LS_CACHE_KEY = "yk-auto-tr-v1";
const LS_MAX_ENTRIES = 650;

// 严格跳过代码块、公式、品牌名、仓库名、技术栈名称、歌名及静态词典已接管节点
const SKIP_SELECTOR = [
  "pre",
  "code",
  "kbd",
  "samp",
  "var",
  "script",
  "style",
  "noscript",
  "svg",
  "math",
  "textarea",
  "input",
  "select",
  ".katex",
  ".math-display",
  ".math-inline-wrap",
  ".mermaid-block",
  ".heading-anchor",
  ".codeblock",
  ".codeblock-title",
  ".line-number",
  "[data-no-translate]",
  "[data-i18n]",
  '[data-static-i18n="1"]',
  ".yk-toolbar-brand",
  ".footer-brand",
  ".footer-copy",
  ".about-name",
  ".gh-repo-name",
  ".tech-copy strong",
  ".unfurl-x-handle",
  ".unfurl-x-name-row",
  ".unfurl-x-logo",
  ".unfurl-stat",
  "#clock-time",
  ".yk-music-row",
  ".yk-music-meta",
  "iframe",
].join(",");

// 允许在英译中（zh 模式）下自动将纯英文自然语言长句译为中文的容器范围
const EN_TO_ZH_SCOPE = [
  ".prose",
  ".gh-repo-desc",
  ".unfurl-x-line",
  ".card p",
  ".feature p",
  ".page-lead",
  ".tool-item-copy p",
].join(",");

const INLINE_ATOMIC_TAGS = new Set(["CODE", "KBD", "SAMP", "VAR", "BR"]);
const INLINE_TEXT_TAGS = new Set(["A", "STRONG", "B", "EM", "I", "SPAN", "MARK", "SMALL", "DEL", "SUB", "SUP"]);

const CJK_RE = /[\u4e00-\u9fff]/;
const EN_WORD_RE = /[A-Za-z]{2,}/g;

interface TextUnitRecord {
  origText: string;
  origLang: "zh" | "en";
  appliedLang: "zh" | "en";
}

interface RichBlockRecord {
  origNodes: Node[];
  origLang: "zh" | "en";
  appliedLang: "zh" | "en";
  template: string;
  placeholders: HTMLElement[];
}

const textNodeMeta = new WeakMap<Text, TextUnitRecord>();
const trackedTextNodes = new Set<Text>();

const richBlockMeta = new WeakMap<HTMLElement, RichBlockRecord>();
const trackedRichBlocks = new Set<HTMLElement>();

let memCache: Record<string, string> | null = null;
let runSeq = 0;
let isMutatingDom = false;

function loadCache(): Record<string, string> {
  if (memCache) return memCache;
  memCache = {};
  try {
    const raw = window.localStorage.getItem(LS_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") memCache = parsed;
    }
  } catch {
    /* ignore */
  }
  return memCache!;
}

function saveCache() {
  if (!memCache) return;
  try {
    const keys = Object.keys(memCache);
    if (keys.length > LS_MAX_ENTRIES) {
      const dropCount = keys.length - LS_MAX_ENTRIES;
      for (let i = 0; i < dropCount; i++) {
        delete memCache[keys[i]];
      }
    }
    window.localStorage.setItem(LS_CACHE_KEY, JSON.stringify(memCache));
  } catch {
    /* ignore */
  }
}

function detectNaturalLang(str: string, elContext: Element | null): "zh" | "en" | null {
  const trimmed = str.trim();
  if (!trimmed) return null;
  if (CJK_RE.test(trimmed)) return "zh";

  // 英文自然语言句子判定：仅在内容描述区内对 >= 4 个英文单词的句子启用英译中，避免误译单个技术名词
  if (elContext && elContext.closest(EN_TO_ZH_SCOPE)) {
    const words = trimmed.match(EN_WORD_RE);
    if (words && words.length >= 4 && trimmed.length >= 16) {
      return "en";
    }
  }
  return null;
}

/**
 * 尝试将包含内联 `<code>` 或英文专名链接的段落合并为带占位符的整句模板（如 "按下 ⟦0⟧ 即可运行"），
 * 从而保证技术文章整段翻译语序地道连贯，且 `<code>` / `<a>` 节点样式与属性 100% 原样保留。
 */
function tryBuildRichBlock(el: HTMLElement): RichBlockRecord | null {
  if (el.closest(SKIP_SELECTOR)) return null;
  if (!el.childNodes.length) return null;
  // 纯文本块直接交给轻量 TextNode 引擎处理即可，只有含内联子元素时才启用占位符整句引擎
  if (el.children.length === 0) return null;

  const placeholders: HTMLElement[] = [];
  let template = "";

  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      template += child.nodeValue || "";
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) return null;
    const childEl = child as HTMLElement;
    const tag = childEl.tagName;

    // 若包含内联代码/换行，或不含中文的内联链接/加粗专有名词（如 <a href="...">Astro</a>），整块提取为原子占位符
    if (
      INLINE_ATOMIC_TAGS.has(tag) ||
      childEl.hasAttribute("data-no-translate") ||
      (INLINE_TEXT_TAGS.has(tag) && !CJK_RE.test(childEl.textContent || "") && childEl.children.length === 0)
    ) {
      const idx = placeholders.length;
      placeholders.push(childEl.cloneNode(true) as HTMLElement);
      template += `⟦${idx}⟧`;
      continue;
    }

    // 若包含带中文的复杂内联标签或块级子元素，回退给逐文本节点模式处理，保留全部内部结构
    return null;
  }

  if (!placeholders.length) return null;
  const origLang = detectNaturalLang(template, el);
  if (!origLang) return null;

  return {
    origNodes: Array.from(el.childNodes).map((n) => n.cloneNode(true)),
    origLang,
    appliedLang: origLang,
    template,
    placeholders,
  };
}

function renderRichTranslation(el: HTMLElement, rec: RichBlockRecord, translatedTpl: string) {
  const frag = document.createDocumentFragment();
  const tokenRe = /⟦\s*(\d+)\s*⟧/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(translatedTpl)) !== null) {
    if (match.index > lastIdx) {
      frag.appendChild(document.createTextNode(translatedTpl.slice(lastIdx, match.index)));
    }
    const pIdx = Number(match[1]);
    const ph = rec.placeholders[pIdx];
    if (ph) {
      frag.appendChild(ph.cloneNode(true));
    }
    lastIdx = tokenRe.lastIndex;
  }
  if (lastIdx < translatedTpl.length) {
    frag.appendChild(document.createTextNode(translatedTpl.slice(lastIdx)));
  }

  el.replaceChildren(frag);
}

function restoreRichOriginal(el: HTMLElement, rec: RichBlockRecord) {
  const frag = document.createDocumentFragment();
  for (const n of rec.origNodes) {
    frag.appendChild(n.cloneNode(true));
  }
  el.replaceChildren(frag);
}

async function fetchBatchTranslations(texts: string[], to: SiteLang): Promise<string[] | null> {
  const cache = loadCache();
  const out = new Array<string>(texts.length);
  const missTexts: string[] = [];
  const missMap = new Map<string, number[]>();

  for (let i = 0; i < texts.length; i++) {
    const raw = texts[i];
    const key = `${to}:${raw.trim()}`;
    if (cache[key] !== undefined) {
      out[i] = cache[key];
      continue;
    }
    const bucket = missMap.get(key);
    if (bucket) {
      bucket.push(i);
    } else {
      missMap.set(key, [i]);
      missTexts.push(raw.trim());
    }
  }

  if (missTexts.length > 0) {
    // 单次请求上限 55 条，若超长文章段落更多则自动拆成并行批次
    const CHUNK = 55;
    const translatedMiss: string[] = [];

    for (let offset = 0; offset < missTexts.length; offset += CHUNK) {
      const slice = missTexts.slice(offset, offset + CHUNK);
      try {
        const res = await fetch("/api/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ to, texts: slice }),
        });
        if (!res.ok) return null;
        const data = await res.json();
        if (!data?.ok || !Array.isArray(data.translations) || data.translations.length !== slice.length) {
          return null;
        }
        translatedMiss.push(...data.translations);
      } catch {
        return null;
      }
    }

    let k = 0;
    for (const [cacheKey, idxs] of missMap.entries()) {
      const tr = translatedMiss[k++] ?? "";
      if (tr) {
        cache[cacheKey] = tr;
        for (const origIdx of idxs) {
          out[origIdx] = tr;
        }
      }
    }
    saveCache();
  }

  return out;
}

/**
 * 扫描并同步全站主内容区中英文自动互译
 */
export async function syncAutoPageTranslation() {
  if (typeof document === "undefined") return;
  const targetLang: SiteLang = getSavedLang();
  const mySeq = ++runSeq;

  // 清理已卸载的节点引用
  for (const el of trackedRichBlocks) {
    if (!el.isConnected) trackedRichBlocks.delete(el);
  }
  for (const tn of trackedTextNodes) {
    if (!tn.isConnected) trackedTextNodes.delete(tn);
  }

  const roots = Array.from(
    document.querySelectorAll<HTMLElement>("main, footer, .yk-search-sheet"),
  );
  if (!roots.length) return;

  // 1. 收集带内联代码/专名链接的富文本段落（整句保护语序）
  const richCandidates = document.querySelectorAll<HTMLElement>(
    ".prose p, .prose li, .prose h1, .prose h2, .prose h3, .prose h4, .prose blockquote p, .prose td, .prose th, .prose figcaption",
  );
  for (const el of richCandidates) {
    if (richBlockMeta.has(el)) {
      trackedRichBlocks.add(el);
      continue;
    }
    const rec = tryBuildRichBlock(el);
    if (rec) {
      richBlockMeta.set(el, rec);
      trackedRichBlocks.add(el);
    }
  }

  // 2. 先将所有需要还原为原文的富文本块与文本节点立即 0ms 还原
  isMutatingDom = true;
  try {
    for (const el of trackedRichBlocks) {
      const rec = richBlockMeta.get(el);
      if (rec && rec.origLang === targetLang && rec.appliedLang !== targetLang) {
        restoreRichOriginal(el, rec);
        rec.appliedLang = targetLang;
      }
    }
    for (const tn of trackedTextNodes) {
      const rec = textNodeMeta.get(tn);
      if (rec && rec.origLang === targetLang && rec.appliedLang !== targetLang) {
        tn.nodeValue = rec.origText;
        rec.appliedLang = targetLang;
      }
    }
  } finally {
    isMutatingDom = false;
  }

  // 3. 遍历收集剩余所有独立文本节点（跳过已被富文本块接管的子树与免译黑名单）
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
        // 已被整句富文本块接管的内部子节点不再重复拆分
        let anc: HTMLElement | null = parent;
        while (anc && anc !== root) {
          if (richBlockMeta.has(anc)) return NodeFilter.FILTER_REJECT;
          anc = anc.parentElement;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    let cur: Node | null;
    while ((cur = walker.nextNode())) {
      const tn = cur as Text;
      if (textNodeMeta.has(tn)) {
        trackedTextNodes.add(tn);
        continue;
      }
      const val = tn.nodeValue || "";
      const origLang = detectNaturalLang(val, tn.parentElement);
      if (!origLang) continue;
      textNodeMeta.set(tn, {
        origText: val,
        origLang,
        appliedLang: origLang,
      });
      trackedTextNodes.add(tn);
    }
  }

  // 4. 汇总当前需要翻译为 targetLang 的待译任务
  type TaskItem =
    | { kind: "rich"; el: HTMLElement; rec: RichBlockRecord; src: string }
    | { kind: "text"; tn: Text; rec: TextUnitRecord; src: string; leadWs: string; trailWs: string };

  const tasks: TaskItem[] = [];

  for (const el of trackedRichBlocks) {
    const rec = richBlockMeta.get(el);
    if (!rec || !el.isConnected) continue;
    if (rec.origLang !== targetLang && rec.appliedLang !== targetLang) {
      tasks.push({ kind: "rich", el, rec, src: rec.template });
    }
  }

  for (const tn of trackedTextNodes) {
    const rec = textNodeMeta.get(tn);
    if (!rec || !tn.isConnected) continue;
    if (rec.origLang !== targetLang && rec.appliedLang !== targetLang) {
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(rec.origText);
      const leadWs = m ? m[1] : "";
      const core = m ? m[2] : rec.origText.trim();
      const trailWs = m ? m[3] : "";
      if (core) {
        tasks.push({ kind: "text", tn, rec, src: core, leadWs, trailWs });
      }
    }
  }

  if (!tasks.length) {
    delete document.documentElement.dataset.translating;
    return;
  }

  // 检查是否全部命中本地缓存（若全部命中则无需展示加载态，0ms 同步落盘）
  const cache = loadCache();
  const hasNetworkMiss = tasks.some((t) => cache[`${targetLang}:${t.src.trim()}`] === undefined);
  if (hasNetworkMiss) {
    document.documentElement.dataset.translating = "1";
  }

  const translatedList = await fetchBatchTranslations(
    tasks.map((t) => t.src),
    targetLang,
  );

  if (mySeq !== runSeq) return;
  delete document.documentElement.dataset.translating;
  if (!translatedList) return;

  isMutatingDom = true;
  try {
    for (let i = 0; i < tasks.length; i++) {
      const task = tasks[i];
      const tr = translatedList[i];
      if (!tr) continue;
      if (task.kind === "rich") {
        if (!task.el.isConnected) continue;
        renderRichTranslation(task.el, task.rec, tr);
        task.rec.appliedLang = targetLang;
      } else {
        if (!task.tn.isConnected) continue;
        let finalStr = tr;
        if (
          targetLang === "en" &&
          /^[a-z]/.test(finalStr) &&
          task.tn.parentElement?.closest("h1, h2, h3, h4, .post-list strong, .card h3, .feature h3, .toc a, .pager strong")
        ) {
          finalStr = finalStr[0].toUpperCase() + finalStr.slice(1);
        }
        task.tn.nodeValue = `${task.leadWs}${finalStr}${task.trailWs}`;
        task.rec.appliedLang = targetLang;
      }
    }
  } finally {
    isMutatingDom = false;
  }
}

/**
 * 挂载异步 DOM 增量监听（用于自动翻译异步加载的 IP 检测面板、搜索结果与展开卡片）
 */
export function mountAutoTranslateObserver(signal: AbortSignal) {
  let debounceTimer = 0;
  const schedule = () => {
    if (isMutatingDom) return;
    window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      syncAutoPageTranslation();
    }, 180);
  };

  const observer = new MutationObserver((mutations) => {
    if (isMutatingDom) return;
    const meaningful = mutations.some(
      (m) => m.addedNodes.length > 0 || (m.type === "characterData" && m.target.parentElement?.closest("[data-ip-app]")),
    );
    if (meaningful) schedule();
  });

  const mainEl = document.querySelector("main");
  if (mainEl) {
    observer.observe(mainEl, { childList: true, subtree: true, characterData: true });
  }
  const searchSheet = document.querySelector(".yk-search-sheet");
  if (searchSheet) {
    observer.observe(searchSheet, { childList: true, subtree: true });
  }

  signal.addEventListener("abort", () => {
    window.clearTimeout(debounceTimer);
    observer.disconnect();
  });
}
