import MarkdownIt from "markdown-it";
import hljs from "highlight.js/lib/core";
import langBash from "highlight.js/lib/languages/bash";
import langC from "highlight.js/lib/languages/c";
import langCpp from "highlight.js/lib/languages/cpp";
import langCss from "highlight.js/lib/languages/css";
import langDiff from "highlight.js/lib/languages/diff";
import langDockerfile from "highlight.js/lib/languages/dockerfile";
import langGo from "highlight.js/lib/languages/go";
import langGraphql from "highlight.js/lib/languages/graphql";
import langIni from "highlight.js/lib/languages/ini";
import langJava from "highlight.js/lib/languages/java";
import langJs from "highlight.js/lib/languages/javascript";
import langJson from "highlight.js/lib/languages/json";
import langMarkdown from "highlight.js/lib/languages/markdown";
import langNginx from "highlight.js/lib/languages/nginx";
import langPhp from "highlight.js/lib/languages/php";
import langPlain from "highlight.js/lib/languages/plaintext";
import langPowershell from "highlight.js/lib/languages/powershell";
import langPython from "highlight.js/lib/languages/python";
import langRuby from "highlight.js/lib/languages/ruby";
import langRust from "highlight.js/lib/languages/rust";
import langScss from "highlight.js/lib/languages/scss";
import langShell from "highlight.js/lib/languages/shell";
import langSql from "highlight.js/lib/languages/sql";
import langSwift from "highlight.js/lib/languages/swift";
import langTs from "highlight.js/lib/languages/typescript";
import langXml from "highlight.js/lib/languages/xml";
import langYaml from "highlight.js/lib/languages/yaml";

import { renderCardHtml } from "../scripts/unfurl.js";
import {
  CALLOUT_META,
  FILE_ICON_SVG,
  extractLineAnnotation,
  isLikelyInlineMath,
  normalizeCalloutKind,
  parseCodeMeta,
  renderKatexHtml,
  type CalloutKind,
  type LineAnnotationKind,
} from "./markdown-shared";

// 按需注册常用编程语言（仅在后台 /admin 预览包内按需加载，不增加博客前台文章页 JS 体积）
const LANG_MAP: Array<[string, Parameters<typeof hljs.registerLanguage>[1], string[]]> = [
  ["javascript", langJs, ["js", "jsx", "mjs", "cjs"]],
  ["typescript", langTs, ["ts", "tsx", "mts", "cts"]],
  ["xml", langXml, ["html", "htm", "svg", "astro", "vue", "svelte"]],
  ["css", langCss, []],
  ["scss", langScss, ["sass"]],
  ["json", langJson, ["jsonc", "json5"]],
  ["yaml", langYaml, ["yml"]],
  ["ini", langIni, ["toml", "env", "conf"]],
  ["bash", langBash, ["sh", "zsh"]],
  ["shell", langShell, ["console", "terminal"]],
  ["powershell", langPowershell, ["ps1", "pwsh"]],
  ["python", langPython, ["py"]],
  ["rust", langRust, ["rs"]],
  ["go", langGo, ["golang"]],
  ["c", langC, ["h"]],
  ["cpp", langCpp, ["cc", "cxx", "hpp", "c++"]],
  ["java", langJava, []],
  ["swift", langSwift, []],
  ["ruby", langRuby, ["rb"]],
  ["php", langPhp, []],
  ["sql", langSql, ["sqlite", "postgres", "mysql"]],
  ["markdown", langMarkdown, ["md", "mdx"]],
  ["diff", langDiff, ["patch"]],
  ["dockerfile", langDockerfile, ["docker"]],
  ["nginx", langNginx, []],
  ["graphql", langGraphql, ["gql"]],
  ["plaintext", langPlain, ["text", "txt"]],
];

for (const [name, mod, aliases] of LANG_MAP) {
  hljs.registerLanguage(name, mod);
  if (aliases.length) hljs.registerAliases(aliases, { languageName: name });
}

function escapeHtml(str: string): string {
  return String(str ?? "").replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] || ch,
  );
}

function slugifyHeading(text: string, seen: Map<string, number>): string {
  const base =
    String(text || "")
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "section";
  const count = seen.get(base) || 0;
  seen.set(base, count + 1);
  return count === 0 ? base : `${base}-${count}`;
}

/** 预览安全消毒：过滤 script 与内联事件属性，允许安全富排版标签 */
function sanitizePreviewHtml(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');
}

export interface PreviewContext {
  resolveAssetUrl?: (src: string) => string;
  resolveInternal?: (url: string) => {
    url: string;
    badge: string;
    title: string;
    description?: string;
  } | null;
  unfurlCache?: Map<string, unknown>;
}

/** 预处理 MDX 常见语法（去除顶部 import 语句、兼容 <Callout> 组件预览） */
function preprocessMdxForPreview(raw: string): string {
  let text = String(raw || "").replace(/\r\n/g, "\n");
  // 移除独立位于代码块之外的顶层 ESM import 行
  const lines = text.split("\n");
  let inFence = false;
  let fenceChar = "";
  const kept: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    const fenceHit = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceHit) {
      if (!inFence) {
        inFence = true;
        fenceChar = fenceHit[1][0];
      } else if (trimmed.startsWith(fenceChar.repeat(3))) {
        inFence = false;
      }
      kept.push(line);
      continue;
    }
    if (!inFence && /^\s*import\s+[\s\S]+?\s+from\s+["'][^"']+["'];?\s*$/.test(line)) {
      continue;
    }
    kept.push(line);
  }
  text = kept.join("\n");

  // 将 <Callout title="...">...</Callout> 转换为通用容器提示语法以在预览中优雅展示
  text = text.replace(
    /<Callout(?:\s+title=(?:"([^"]*)"|'([^']*)'))?\s*>([\s\S]*?)<\/Callout>/gi,
    (_, t1, t2, inner) => {
      const title = (t1 || t2 || "记一笔").trim();
      return `\n:::note[${title}]\n${String(inner || "").trim()}\n:::\n`;
    },
  );
  return text;
}

/** 将高亮后的 HTML 按物理行切分，自动平衡跨行 <span class="..."> 标签 */
function splitHighlightedHtmlLines(html: string): string[] {
  const rawLines = html.split("\n");
  const out: string[] = [];
  let openTags: string[] = [];

  for (const rawLine of rawLines) {
    const prefix = openTags.join("");
    const tagRe = /<(\/?)span\b([^>]*)>/g;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(rawLine)) !== null) {
      if (m[1] === "/") {
        openTags.pop();
      } else {
        openTags.push(m[0]);
      }
    }
    const suffix = "</span>".repeat(openTags.length);
    out.push(`${prefix}${rawLine}${suffix}`);
  }
  return out;
}

function createMarkdownPreviewEngine() {
  const md = new MarkdownIt({
    html: true,
    breaks: false,
    linkify: true,
    typographer: false,
  });

  // ──── 1. 块级数学公式 $$ ... $$ ────
  md.block.ruler.before(
    "fence",
    "math_block",
    (state, startLine, endLine, silent) => {
      const pos = state.bMarks[startLine] + state.tShift[startLine];
      const max = state.eMarks[startLine];
      const firstLine = state.src.slice(pos, max).trim();
      if (!firstLine.startsWith("$$")) return false;
      if (silent) return true;

      let content = "";
      let nextLine = startLine;

      // 单行 $$ ... $$
      if (firstLine.length > 4 && firstLine.endsWith("$$")) {
        content = firstLine.slice(2, -2).trim();
        nextLine = startLine + 1;
      } else {
        const buf: string[] = [];
        const restFirst = firstLine.slice(2).trim();
        if (restFirst) buf.push(restFirst);
        let found = false;
        for (let line = startLine + 1; line < endLine; line += 1) {
          const lPos = state.bMarks[line] + state.tShift[line];
          const lMax = state.eMarks[line];
          const text = state.src.slice(lPos, lMax);
          const trimmed = text.trim();
          if (trimmed.endsWith("$$")) {
            const before = trimmed.slice(0, -2).trim();
            if (before) buf.push(before);
            nextLine = line + 1;
            found = true;
            break;
          }
          buf.push(text);
        }
        if (!found) nextLine = endLine;
        content = buf.join("\n").trim();
      }

      const token = state.push("math_block", "div", 0);
      token.block = true;
      token.content = content;
      token.map = [startLine, nextLine];
      state.line = nextLine;
      return true;
    },
    { alt: ["paragraph", "reference", "blockquote", "list"] },
  );

  md.renderer.rules.math_block = (tokens, idx) =>
    `<div class="math-display" data-no-translate>${renderKatexHtml(tokens[idx].content, true)}</div>\n`;

  // ──── 2. 行内数学公式 $...$（带货币金额智能防误判） ────
  md.inline.ruler.after("escape", "math_inline", (state, silent) => {
    const start = state.pos;
    const src = state.src;
    if (src.charCodeAt(start) !== 0x24 /* $ */) return false;
    // 双美元 $$...$$ 行内形态同样兼容
    const isDouble = src.charCodeAt(start + 1) === 0x24;
    const openLen = isDouble ? 2 : 1;

    let pos = start + openLen;
    let found = -1;
    while (pos < state.posMax) {
      if (src.charCodeAt(pos) === 0x5c /* \ */) {
        pos += 2;
        continue;
      }
      if (src.charCodeAt(pos) === 0x24) {
        if (isDouble) {
          if (src.charCodeAt(pos + 1) === 0x24) {
            found = pos;
            break;
          }
        } else {
          found = pos;
          break;
        }
      }
      pos += 1;
    }
    if (found < 0) return false;

    const expr = src.slice(start + openLen, found);
    if (!isDouble && !isLikelyInlineMath(expr)) return false;
    if (isDouble && !expr.trim()) return false;

    if (!silent) {
      const token = state.push(isDouble ? "math_inline_display" : "math_inline", "span", 0);
      token.content = expr;
    }
    state.pos = found + openLen;
    return true;
  });

  md.renderer.rules.math_inline = (tokens, idx) =>
    `<span class="math-inline-wrap" data-no-translate>${renderKatexHtml(tokens[idx].content, false)}</span>`;
  md.renderer.rules.math_inline_display = (tokens, idx) =>
    `<span class="math-inline-wrap" data-no-translate>${renderKatexHtml(tokens[idx].content, true)}</span>`;

  // ──── 3. 容器指令 :::tip[标题] / :::details[标题] ────
  md.block.ruler.before(
    "fence",
    "container_directive",
    (state, startLine, endLine, silent) => {
      const pos = state.bMarks[startLine] + state.tShift[startLine];
      const max = state.eMarks[startLine];
      const line = state.src.slice(pos, max).trim();
      const openMatch = /^(:{3,})\s*([a-zA-Z]+)(?:\[([^\]]*)\]|\s+([^\r\n]+))?\s*$/.exec(line);
      if (!openMatch) return false;

      const markerLen = openMatch[1].length;
      const rawName = openMatch[2].toLowerCase();
      const isDetails = rawName === "details" || rawName === "collapse" || rawName === "fold";
      const kind = isDetails ? null : normalizeCalloutKind(rawName);
      if (!isDetails && !kind) return false;
      if (silent) return true;

      const customTitle = (openMatch[3] ?? openMatch[4] ?? "").trim();

      let nextLine = startLine + 1;
      let depth = 1;
      let closed = false;
      while (nextLine < endLine) {
        const lPos = state.bMarks[nextLine] + state.tShift[nextLine];
        const lMax = state.eMarks[nextLine];
        const cur = state.src.slice(lPos, lMax).trim();
        if (/^:{3,}\s*[a-zA-Z]+/.test(cur)) {
          depth += 1;
        } else if (/^:{3,}\s*$/.test(cur) && cur.length >= markerLen) {
          depth -= 1;
          if (depth === 0) {
            closed = true;
            break;
          }
        }
        nextLine += 1;
      }

      const oldParent = state.parentType;
      const oldLineMax = state.lineMax;
      state.parentType = "container" as never;
      state.lineMax = nextLine;

      const openTok = state.push(isDetails ? "details_container_open" : "callout_container_open", isDetails ? "details" : "aside", 1);
      openTok.markup = openMatch[1];
      openTok.info = isDetails ? "details" : (kind as string);
      openTok.meta = { title: customTitle, kind };
      openTok.block = true;
      openTok.map = [startLine, closed ? nextLine + 1 : nextLine];

      state.md.block.tokenize(state, startLine + 1, nextLine);

      const closeTok = state.push(isDetails ? "details_container_close" : "callout_container_close", isDetails ? "details" : "aside", -1);
      closeTok.block = true;

      state.parentType = oldParent;
      state.lineMax = oldLineMax;
      state.line = closed ? nextLine + 1 : nextLine;
      return true;
    },
    { alt: ["paragraph", "reference", "blockquote", "list"] },
  );

  md.renderer.rules.callout_container_open = (tokens, idx) => {
    const { kind, title } = (tokens[idx].meta || {}) as { kind: CalloutKind; title?: string };
    const meta = CALLOUT_META[kind || "note"];
    const heading = escapeHtml(title?.trim() || meta.defaultTitle);
    return `<aside class="callout callout-${meta.kind}" data-callout="${meta.kind}"><p class="callout-title" data-callout-title>${meta.iconSvg}<span>${heading}</span></p><div class="callout-body">\n`;
  };
  md.renderer.rules.callout_container_close = () => `</div></aside>\n`;

  md.renderer.rules.details_container_open = (tokens, idx) => {
    const title = escapeHtml((tokens[idx].meta?.title || "点击展开详情").trim());
    return `<details class="md-details" data-md-details><summary class="md-details-summary">${title}</summary><div class="md-details-body">\n`;
  };
  md.renderer.rules.details_container_close = () => `</div></details>\n`;

  // ──── 4. 定义列表（术语 + 下一行 `: 解释`） ────
  md.block.ruler.before(
    "paragraph",
    "def_list",
    (state, startLine, endLine, silent) => {
      if (startLine + 1 >= endLine) return false;
      const termPos = state.bMarks[startLine] + state.tShift[startLine];
      const termMax = state.eMarks[startLine];
      const termText = state.src.slice(termPos, termMax).trim();
      if (!termText || /^(#{1,6}\s|[-*+]\s|\d+\.\s|>\s?|```|~~~|\|)/.test(termText)) return false;

      const nextPos = state.bMarks[startLine + 1] + state.tShift[startLine + 1];
      const nextMax = state.eMarks[startLine + 1];
      const nextText = state.src.slice(nextPos, nextMax);
      if (!/^:\s+\S/.test(nextText.trim())) return false;
      if (silent) return true;

      state.push("dl_open", "dl", 1);
      let line = startLine;
      while (line < endLine) {
        const tPos = state.bMarks[line] + state.tShift[line];
        const tMax = state.eMarks[line];
        const curTerm = state.src.slice(tPos, tMax).trim();
        if (!curTerm) break;
        if (line + 1 >= endLine) break;
        const dPos = state.bMarks[line + 1] + state.tShift[line + 1];
        const dMax = state.eMarks[line + 1];
        if (!/^:\s+\S/.test(state.src.slice(dPos, dMax).trim())) break;

        state.push("dt_open", "dt", 1);
        const dtInline = state.push("inline", "", 0);
        dtInline.content = curTerm;
        dtInline.children = [];
        state.push("dt_close", "dt", -1);

        line += 1;
        while (line < endLine) {
          const ddPos = state.bMarks[line] + state.tShift[line];
          const ddMax = state.eMarks[line];
          const ddLine = state.src.slice(ddPos, ddMax).trim();
          const m = /^:\s+(.+)$/.exec(ddLine);
          if (!m) break;
          state.push("dd_open", "dd", 1);
          const ddInline = state.push("inline", "", 0);
          ddInline.content = m[1];
          ddInline.children = [];
          state.push("dd_close", "dd", -1);
          line += 1;
        }
        if (line < endLine && !state.src.slice(state.bMarks[line], state.eMarks[line]).trim()) {
          line += 1;
        }
      }
      state.push("dl_close", "dl", -1);
      state.line = line;
      return true;
    },
    { alt: ["paragraph", "reference"] },
  );

  // ──── 5. 脚注定义 [^id]: 内容 ────
  md.block.ruler.before("reference", "footnote_def", (state, startLine, endLine, silent) => {
    const pos = state.bMarks[startLine] + state.tShift[startLine];
    const max = state.eMarks[startLine];
    const line = state.src.slice(pos, max);
    const m = /^\[\^([^\]\s]+)\]:\s*(.*)$/.exec(line);
    if (!m) return false;
    if (silent) return true;

    const label = m[1];
    const buf = [m[2]];
    let nextLine = startLine + 1;
    while (nextLine < endLine) {
      const lStart = state.bMarks[nextLine];
      const lEnd = state.eMarks[nextLine];
      const rawLine = state.src.slice(lStart, lEnd);
      if (!rawLine.trim()) {
        // 仅当下一行仍缩进时才视为多段脚注续行
        if (nextLine + 1 < endLine && /^(?: {2,}|\t)/.test(state.src.slice(state.bMarks[nextLine + 1], state.eMarks[nextLine + 1]))) {
          buf.push("");
          nextLine += 1;
          continue;
        }
        break;
      }
      if (/^(?: {2,}|\t)/.test(rawLine)) {
        buf.push(rawLine.replace(/^(?: {2,4}|\t)/, ""));
        nextLine += 1;
        continue;
      }
      break;
    }

    if (!state.env.__footnotes) state.env.__footnotes = {};
    state.env.__footnotes[label] = buf.join("\n").trim();
    state.line = nextLine;
    return true;
  });

  // ──── 6. 行内 ==高亮==、^上标^、~下标~ 与 [^脚注引用] ────
  md.inline.ruler.before("emphasis", "mark_highlight", (state, silent) => {
    const start = state.pos;
    if (state.src.slice(start, start + 2) !== "==") return false;
    const end = state.src.indexOf("==", start + 2);
    if (end < 0) return false;
    const inner = state.src.slice(start + 2, end);
    if (!inner || !inner.trim() || inner.includes("\n")) return false;
    if (!silent) {
      state.push("mark_open", "mark", 1);
      const t = state.push("text", "", 0);
      t.content = inner;
      state.push("mark_close", "mark", -1);
    }
    state.pos = end + 2;
    return true;
  });

  md.inline.ruler.after("emphasis", "sup_sub_inline", (state, silent) => {
    const start = state.pos;
    const ch = state.src.charCodeAt(start);
    if (ch !== 0x5e /* ^ */ && ch !== 0x7e /* ~ */) return false;
    // 避开 ~~删除线~~
    if (ch === 0x7e && state.src.charCodeAt(start + 1) === 0x7e) return false;

    const marker = ch === 0x5e ? "^" : "~";
    let end = start + 1;
    while (end < state.posMax) {
      if (state.src.charCodeAt(end) === 0x5c /* \ */) {
        end += 2;
        continue;
      }
      if (state.src[end] === marker) break;
      if (/\s/.test(state.src[end])) return false;
      end += 1;
    }
    if (end >= state.posMax || end === start + 1) return false;
    const content = state.src.slice(start + 1, end).replace(/\\([~^])/g, "$1");
    if (!silent) {
      const tag = ch === 0x5e ? "sup" : "sub";
      state.push(`${tag}_open`, tag, 1);
      const t = state.push("text", "", 0);
      t.content = content;
      state.push(`${tag}_close`, tag, -1);
    }
    state.pos = end + 1;
    return true;
  });

  md.inline.ruler.before("link", "footnote_ref", (state, silent) => {
    const start = state.pos;
    if (state.src.slice(start, start + 2) !== "[^") return false;
    const end = state.src.indexOf("]", start + 2);
    if (end < 0) return false;
    const label = state.src.slice(start + 2, end);
    if (!label || /\s/.test(label)) return false;
    const defs = state.env.__footnotes || {};
    if (!Object.prototype.hasOwnProperty.call(defs, label)) return false;

    if (!silent) {
      if (!state.env.__footnoteOrder) state.env.__footnoteOrder = [];
      const order: string[] = state.env.__footnoteOrder;
      let idx = order.indexOf(label);
      if (idx < 0) {
        order.push(label);
        idx = order.length - 1;
      }
      const token = state.push("footnote_ref", "", 0);
      token.meta = { label, num: idx + 1 };
    }
    state.pos = end + 1;
    return true;
  });

  md.renderer.rules.footnote_ref = (tokens, idx) => {
    const { label, num } = tokens[idx].meta as { label: string; num: number };
    const safeId = escapeHtml(label);
    return `<sup><a href="#preview-fn-${safeId}" id="preview-fnref-${safeId}" data-footnote-ref>${num}</a></sup>`;
  };

  // ──── 7. Core 后处理规则：任务清单、GitHub Alerts、标题 ID 与锚点、单行 URL 卡片 ────
  const ALERT_RE = /^\[!(NOTE|INFO|TIP|IMPORTANT|WARNING|CAUTION|DANGER)\](?:[ \t]+([^\r\n]+))?(?:\r?\n|$)/i;

  md.core.ruler.after("inline", "blog_preview_enhancements", (state) => {
    const tokens = state.tokens;
    const env = state.env as {
      __headingSeen?: Map<string, number>;
      __previewCtx?: PreviewContext;
      __footnotes?: Record<string, string>;
      __footnoteOrder?: string[];
    };
    const seenHeadings = new Map<string, number>();

    // 7a. 标题自动分配 ID 与锚点元信息
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.type === "heading_open" && /^h[2-4]$/.test(tok.tag)) {
        const inlineTok = tokens[i + 1];
        if (inlineTok?.type === "inline") {
          const id = slugifyHeading(inlineTok.content, seenHeadings);
          tok.attrSet("id", id);
          tok.meta = { ...(tok.meta || {}), anchorId: id };
        }
      }
    }

    // 7b. GFM 任务列表 - [x] / - [ ]
    for (let i = 0; i < tokens.length; i += 1) {
      if (tokens[i].type !== "inline") continue;
      if (i < 2 || tokens[i - 1].type !== "paragraph_open" || tokens[i - 2].type !== "list_item_open") continue;
      const m = /^\[([ xX])\]\s+/.exec(tokens[i].content);
      if (!m) continue;

      const checked = m[1].toLowerCase() === "x";
      tokens[i].content = tokens[i].content.slice(m[0].length);
      if (tokens[i].children && tokens[i].children.length > 0 && tokens[i].children[0].type === "text") {
        tokens[i].children[0].content = tokens[i].children[0].content.replace(/^\[[ xX]\]\s+/, "");
      }
      const cb = new state.Token("html_inline", "", 0);
      cb.content = `<input type="checkbox" disabled${checked ? " checked" : ""} /> `;
      tokens[i].children = [cb, ...(tokens[i].children || [])];

      tokens[i - 2].attrJoin("class", "task-list-item");
      // 向上查找所属 bullet_list_open
      let depth = 0;
      for (let j = i - 3; j >= 0; j -= 1) {
        if (tokens[j].type === "bullet_list_close") depth += 1;
        else if (tokens[j].type === "bullet_list_open") {
          if (depth === 0) {
            tokens[j].attrJoin("class", "contains-task-list");
            break;
          }
          depth -= 1;
        }
      }
    }

    // 7c. GitHub Alerts 提示框（> [!NOTE] 等）
    for (let i = 0; i < tokens.length; i += 1) {
      if (tokens[i].type !== "blockquote_open") continue;
      // 查找对应的 blockquote_close
      let depth = 1;
      let closeIdx = -1;
      for (let j = i + 1; j < tokens.length; j += 1) {
        if (tokens[j].type === "blockquote_open") depth += 1;
        else if (tokens[j].type === "blockquote_close") {
          depth -= 1;
          if (depth === 0) {
            closeIdx = j;
            break;
          }
        }
      }
      if (closeIdx < 0) continue;

      if (tokens[i + 1]?.type === "paragraph_open" && tokens[i + 2]?.type === "inline") {
        const inlineTok = tokens[i + 2];
        const m = ALERT_RE.exec(inlineTok.content);
        if (m) {
          const kind = normalizeCalloutKind(m[1]);
          if (kind) {
            const customTitle = (m[2] || "").trim();
            tokens[i].type = "callout_container_open";
            tokens[i].tag = "aside";
            tokens[i].meta = { kind, title: customTitle };
            tokens[closeIdx].type = "callout_container_close";
            tokens[closeIdx].tag = "aside";

            const rest = inlineTok.content.slice(m[0].length).replace(/^\r?\n/, "");
            if (!rest.trim()) {
              // 整段只有 [!TYPE]，隐藏空段落
              tokens[i + 1].type = "html_block";
              tokens[i + 1].content = "";
              inlineTok.type = "html_block";
              inlineTok.content = "";
              inlineTok.children = [];
              if (tokens[i + 3]?.type === "paragraph_close") {
                tokens[i + 3].type = "html_block";
                tokens[i + 3].content = "";
              }
            } else {
              inlineTok.content = rest;
              inlineTok.children = [];
              state.md.inline.parse(rest, state.md, state.env, inlineTok.children);
            }
          }
        }
      }
    }

    // 7d. 顶层单行独立链接自动展开为富媒体预览卡片
    const ctx = env.__previewCtx;
    if (ctx) {
      let blockDepth = 0;
      for (let i = 0; i < tokens.length; i += 1) {
        const t = tokens[i];
        if (t.nesting === 1 && t.type !== "paragraph_open") blockDepth += 1;
        else if (t.nesting === -1 && t.type !== "paragraph_close") blockDepth = Math.max(0, blockDepth - 1);

        if (blockDepth === 0 && t.type === "paragraph_open" && tokens[i + 1]?.type === "inline" && tokens[i + 2]?.type === "paragraph_close") {
          const raw = tokens[i + 1].content.trim();
          if (raw && !raw.includes("\n")) {
            const mdLink = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(raw);
            const single = /^(https?:\/\/\S+|\/(?:posts|notes)\/[a-z0-9-]+)\/?$/i.test(raw)
              ? raw
              : mdLink && (mdLink[1] === mdLink[2] || /^https?:\/\//i.test(mdLink[1]))
                ? mdLink[2]
                : null;
            if (single) {
              let cardHtml = "";
              const internal = ctx.resolveInternal?.(single);
              if (internal) {
                cardHtml = `<div class="unfurl-card unfurl-internal glass"><a class="unfurl-internal-inner" href="${escapeHtml(internal.url)}" target="_blank" rel="noopener"><span class="unfurl-kicker">${escapeHtml(internal.badge)}</span><strong class="unfurl-title">${escapeHtml(internal.title)}</strong><p class="unfurl-desc">${escapeHtml(internal.description || "")}</p></a></div>`;
              } else {
                const cached = ctx.unfurlCache?.get(single);
                if (cached) {
                  cardHtml = renderCardHtml(cached as never);
                } else {
                  cardHtml = `<div class="unfurl-card unfurl-pending glass" data-unfurl="${escapeHtml(single)}"><a class="unfurl-link-hit" href="${escapeHtml(single)}" target="_blank" rel="noopener"><span class="unfurl-domain">加载卡片预览…</span><strong class="unfurl-title">${escapeHtml(single)}</strong></a></div>`;
                }
              }
              t.type = "html_block";
              t.content = cardHtml;
              tokens[i + 1].type = "html_block";
              tokens[i + 1].content = "";
              tokens[i + 1].children = [];
              tokens[i + 2].type = "html_block";
              tokens[i + 2].content = "";
            }
          }
        }
      }
    }

    // 7e. 文末自动拼接脚注区 <section data-footnotes class="footnotes">
    const order = env.__footnoteOrder || [];
    const defs = env.__footnotes || {};
    if (order.length > 0) {
      const itemsHtml = order
        .map((label) => {
          const safeId = escapeHtml(label);
          const bodyHtml = md.renderInline(defs[label] || "");
          return `<li id="preview-fn-${safeId}"><p>${bodyHtml} <a href="#preview-fnref-${safeId}" data-footnote-backref aria-label="回到正文" class="data-footnote-backref">↩</a></p></li>`;
        })
        .join("\n");
      const sec = new state.Token("html_block", "", 0);
      sec.content = `<section data-footnotes class="footnotes"><h2 class="sr-only" id="footnote-label">注</h2><ol>${itemsHtml}</ol></section>\n`;
      tokens.push(sec);
    }
  });

  // ──── 8. 自定义渲染器：表格包装、删除线统一 <del>、标题锚点、图片路径与图注、外链与增强代码块 ────
  md.renderer.rules.s_open = () => "<del>";
  md.renderer.rules.s_close = () => "</del>";
  md.renderer.rules.table_open = () => '<div class="table-wrap" tabindex="0"><table>\n';
  md.renderer.rules.table_close = () => "</table></div>\n";

  md.renderer.rules.heading_close = (tokens, idx, options, _env, self) => {
    const closeTok = tokens[idx];
    // 向上寻找配对的 heading_open
    let openTok = null;
    for (let j = idx - 1; j >= 0; j -= 1) {
      if (tokens[j].type === "heading_open") {
        openTok = tokens[j];
        break;
      }
    }
    const anchorId = openTok?.meta?.anchorId;
    const anchor = anchorId
      ? `<a class="heading-anchor" href="#${escapeHtml(anchorId)}" aria-label="本节链接" data-no-translate>#</a>`
      : "";
    return `${anchor}${self.renderToken(tokens, idx, options)}`;
  };

  const defaultLinkOpen = md.renderer.rules.link_open || ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const href = tokens[idx].attrGet("href") || "";
    if (/^https?:\/\//i.test(href)) {
      tokens[idx].attrSet("target", "_blank");
      tokens[idx].attrSet("rel", "noopener noreferrer");
    }
    return defaultLinkOpen(tokens, idx, options, env, self);
  };

  md.renderer.rules.image = (tokens, idx, _options, env) => {
    const tok = tokens[idx];
    const rawSrc = tok.attrGet("src") || "";
    const ctx = (env as { __previewCtx?: PreviewContext }).__previewCtx;
    const resolvedSrc = ctx?.resolveAssetUrl ? ctx.resolveAssetUrl(rawSrc) : rawSrc;
    const alt = tok.content || (tok.children || []).map((c) => c.content).join("");
    const title = tok.attrGet("title") || "";
    const imgHtml = `<img src="${escapeHtml(resolvedSrc)}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async" />`;
    if (title.trim()) {
      return `<figure>${imgHtml}<figcaption>${escapeHtml(title.trim())}</figcaption></figure>`;
    }
    return imgHtml;
  };

  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx];
    const info = token.info.trim();
    const spaceIdx = info.search(/\s/);
    const rawLang = (spaceIdx >= 0 ? info.slice(0, spaceIdx) : info).toLowerCase();
    const rawMeta = spaceIdx >= 0 ? info.slice(spaceIdx + 1).trim() : "";
    const rawCode = token.content.replace(/\n$/, "");

    // 块级公式围栏 ```math / ```latex
    if (rawLang === "math" || rawLang === "latex") {
      return `<div class="math-display" data-no-translate>${renderKatexHtml(rawCode, true)}</div>\n`;
    }

    // Mermaid 矢量图表围栏 ```mermaid
    if (rawLang === "mermaid") {
      const safeSrc = escapeHtml(rawCode.trim());
      return `<div class="mermaid-block" data-mermaid data-no-translate>
  <div class="codeblock-bar mermaid-bar">
    <span class="codeblock-lang">mermaid</span>
    <div class="mermaid-actions">
      <button type="button" class="mermaid-toggle" data-mermaid-toggle>源码</button>
      <button type="button" class="copy" data-copy-text="${safeSrc}"><span class="copy-label">复制</span><span class="copy-done">已复制</span></button>
    </div>
  </div>
  <div class="mermaid-stage" data-mermaid-stage><span class="mermaid-loading">图表渲染中…</span></div>
  <pre class="mermaid-source astro-code" hidden><code>${safeSrc}</code></pre>
</div>\n`;
    }

    const meta = parseCodeMeta(rawMeta);
    const sourceLines = rawCode.split("\n");
    const lineKinds = new Map<number, LineAnnotationKind>();
    let hasFocus = false;

    const cleanedLines = sourceLines.map((line, i) => {
      const lineNo = i + 1;
      const { cleanedLine, kind } = extractLineAnnotation(line);
      if (kind) {
        lineKinds.set(lineNo, kind);
        if (kind === "focus") hasFocus = true;
        return cleanedLine;
      }
      if (rawLang === "diff") {
        if (line.startsWith("+") && !line.startsWith("+++")) lineKinds.set(lineNo, "add");
        else if (line.startsWith("-") && !line.startsWith("---")) lineKinds.set(lineNo, "remove");
      }
      return line;
    });

    const cleanedCode = cleanedLines.join("\n");
    let highlightedHtml = "";
    try {
      if (rawLang && hljs.getLanguage(rawLang)) {
        highlightedHtml = hljs.highlight(cleanedCode, { language: rawLang, ignoreIllegals: true }).value;
      } else {
        highlightedHtml = escapeHtml(cleanedCode);
      }
    } catch {
      highlightedHtml = escapeHtml(cleanedCode);
    }

    const htmlLines = splitHighlightedHtmlLines(highlightedHtml);
    const renderedLines = htmlLines
      .map((lineHtml, i) => {
        const lineNo = i + 1;
        const cls = ["line"];
        if (meta.highlightLines.has(lineNo)) cls.push("is-highlighted");
        const kind = lineKinds.get(lineNo);
        if (kind === "add") cls.push("diff-add");
        else if (kind === "remove") cls.push("diff-remove");
        else if (kind === "highlight" && !cls.includes("is-highlighted")) cls.push("is-highlighted");
        else if (kind === "focus") cls.push("is-focused");
        else if (kind === "error") cls.push("is-error");
        else if (kind === "warning") cls.push("is-warning");
        return `<span class="${cls.join(" ")}">${lineHtml || " "}</span>`;
      })
      .join("\n");

    const preClasses = ["astro-code", "hljs"];
    if (meta.showLineNumbers) preClasses.push("has-ln");
    if (hasFocus) preClasses.push("has-focused");
    const preStyle = meta.showLineNumbers && meta.startLine > 1 ? ` style="--ln-start:${meta.startLine - 1};"` : "";

    const titlePart = meta.title
      ? `<span class="codeblock-title" data-no-translate>${FILE_ICON_SVG}${escapeHtml(meta.title)}</span>`
      : "";
    const langLabel = escapeHtml(rawLang || "text");
    const copyPayload = escapeHtml(cleanedCode);

    return `<div class="codeblock">
  <div class="codeblock-bar">
    <div class="codeblock-meta">${titlePart}<span class="codeblock-lang">${langLabel}</span></div>
    <button type="button" class="copy" data-copy-text="${copyPayload}"><span class="copy-label">复制</span><span class="copy-done">已复制</span></button>
  </div>
  <pre class="${preClasses.join(" ")}" data-language="${langLabel}"${preStyle}><code>${renderedLines}</code></pre>
</div>\n`;
  };

  return md;
}

let cachedEngine: MarkdownIt | null = null;

/** 供后台 /admin 双栏编辑器调用的全特性 Markdown 实时预览渲染函数 */
export function renderRichMarkdownPreview(rawMd: string, ctx: PreviewContext = {}): string {
  if (!cachedEngine) cachedEngine = createMarkdownPreviewEngine();
  const preprocessed = preprocessMdxForPreview(rawMd);
  const env = { __previewCtx: ctx };
  const html = cachedEngine.render(preprocessed, env);
  return sanitizePreviewHtml(html);
}
