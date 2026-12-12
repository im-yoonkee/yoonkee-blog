import katex from "katex";

export type CalloutKind = "note" | "info" | "tip" | "important" | "warning" | "caution" | "danger";

export interface CalloutMeta {
  kind: CalloutKind;
  defaultTitle: string;
  /** 16x16 极简线性矢量图标路径 */
  iconSvg: string;
}

const ICON_INFO =
  '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6.25"/><path d="M8 7.2v3.6"/><circle cx="8" cy="4.9" r="0.65" fill="currentColor" stroke="none"/></svg>';
const ICON_TIP =
  '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 12.2h4M6.6 14h2.8M5.8 10.2c-.3-1.1-1.8-2-1.8-4.1a4 4 0 1 1 8 0c0 2.1-1.5 3-1.8 4.1H5.8Z"/></svg>';
const ICON_IMPORTANT =
  '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 3.8A1.3 1.3 0 0 1 3.8 2.5h8.4a1.3 1.3 0 0 1 1.3 1.3v6.6a1.3 1.3 0 0 1-1.3 1.3H6.4L3.2 14v-2.3h-.7a1.3 1.3 0 0 1-1.3-1.3Z"/><path d="M8 5.2v2.9"/><circle cx="8" cy="9.9" r="0.65" fill="currentColor" stroke="none"/></svg>';
const ICON_WARNING =
  '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.14 2.55a1 1 0 0 1 1.72 0l5.45 9.45a1 1 0 0 1-.86 1.5H2.55a1 1 0 0 1-.86-1.5l5.45-9.45Z"/><path d="M8 6.1v3.1"/><circle cx="8" cy="11.2" r="0.65" fill="currentColor" stroke="none"/></svg>';
const ICON_CAUTION =
  '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5.3,1.8 10.7,1.8 14.2,5.3 14.2,10.7 10.7,14.2 5.3,14.2 1.8,10.7 1.8,5.3"/><path d="M8 5.2v3.6"/><circle cx="8" cy="11" r="0.65" fill="currentColor" stroke="none"/></svg>';

export const CALLOUT_META: Record<CalloutKind, CalloutMeta> = {
  note: { kind: "note", defaultTitle: "说明", iconSvg: ICON_INFO },
  info: { kind: "info", defaultTitle: "信息", iconSvg: ICON_INFO },
  tip: { kind: "tip", defaultTitle: "技巧", iconSvg: ICON_TIP },
  important: { kind: "important", defaultTitle: "重要", iconSvg: ICON_IMPORTANT },
  warning: { kind: "warning", defaultTitle: "注意", iconSvg: ICON_WARNING },
  caution: { kind: "caution", defaultTitle: "警告", iconSvg: ICON_CAUTION },
  danger: { kind: "danger", defaultTitle: "危险", iconSvg: ICON_CAUTION },
};

const CALLOUT_ALIAS: Record<string, CalloutKind> = {
  note: "note",
  info: "info",
  tip: "tip",
  hint: "tip",
  success: "tip",
  important: "important",
  abstract: "important",
  summary: "important",
  warning: "warning",
  warn: "warning",
  attention: "warning",
  caution: "caution",
  danger: "danger",
  error: "danger",
  bug: "danger",
};

export function normalizeCalloutKind(raw: string): CalloutKind | null {
  const key = String(raw || "").trim().toLowerCase();
  return CALLOUT_ALIAS[key] ?? null;
}

export interface CodeBlockMeta {
  title: string;
  showLineNumbers: boolean;
  startLine: number;
  highlightLines: Set<number>;
}

/**
 * 解析代码块元信息字符串，例如：
 * - `ts title="src/config.ts" ln start=10 {1,3-5}`
 * - `bash filename=deploy.sh showLineNumbers {2}`
 */
export function parseCodeMeta(rawMeta: string): CodeBlockMeta {
  const raw = String(rawMeta || "").trim();
  let title = "";
  const titleMatch = /(?:^|\s)(?:title|filename|file)=(?:"([^"]+)"|'([^']+)'|([^\s{]+))/i.exec(raw);
  if (titleMatch) {
    title = (titleMatch[1] || titleMatch[2] || titleMatch[3] || "").trim();
  }

  const showLineNumbers = /(?:^|\s)(?:ln|showLineNumbers|lineNumbers)(?=\s|=|$)/i.test(raw);
  let startLine = 1;
  const startMatch = /(?:^|\s)(?:start|startLine)=(\d+)/i.exec(raw);
  if (startMatch) {
    const parsed = Number.parseInt(startMatch[1], 10);
    if (Number.isFinite(parsed) && parsed >= 1) startLine = parsed;
  }

  const highlightLines = new Set<number>();
  const rangeBlocks = raw.matchAll(/\{([\d,\s-]+)\}/g);
  for (const m of rangeBlocks) {
    for (const seg of m[1].split(",")) {
      const part = seg.trim();
      if (!part) continue;
      const span = /^(\d+)\s*-\s*(\d+)$/.exec(part);
      if (span) {
        const a = Number.parseInt(span[1], 10);
        const b = Number.parseInt(span[2], 10);
        if (Number.isFinite(a) && Number.isFinite(b) && a <= b && b - a < 500) {
          for (let k = a; k <= b; k += 1) highlightLines.add(k);
        }
      } else {
        const n = Number.parseInt(part, 10);
        if (Number.isFinite(n) && n >= 1) highlightLines.add(n);
      }
    }
  }

  return { title, showLineNumbers, startLine, highlightLines };
}

export type LineAnnotationKind = "add" | "remove" | "highlight" | "focus" | "error" | "warning";

export interface ParsedLineAnnotation {
  cleanedLine: string;
  kind: LineAnnotationKind | null;
}

// 兼容 JS/TS/C/Rust (//, /* */)、Python/Shell/YAML (#)、SQL/Lua (--)、HTML (<!-- -->) 的行末指令注释
const ANNOTATION_RE =
  /\s*(?:\/\/|#|<!--|\/\*|--)\s*\[!code\s+(\+\+|--|highlight|hl|focus|error|warning|warn)\]\s*(?:\*\/|-->)?\s*$/i;

export function extractLineAnnotation(line: string): ParsedLineAnnotation {
  const m = ANNOTATION_RE.exec(line);
  if (!m) return { cleanedLine: line, kind: null };
  const token = m[1].toLowerCase();
  const kind: LineAnnotationKind =
    token === "++"
      ? "add"
      : token === "--"
        ? "remove"
        : token === "focus"
          ? "focus"
          : token === "error"
            ? "error"
            : token === "warning" || token === "warn"
              ? "warning"
              : "highlight";
  return {
    cleanedLine: line.slice(0, m.index),
    kind,
  };
}

/**
 * 启发式校验单美元行内数学公式，避免“每月 $5 到 $20 之间”之类的普通货币金额被误渲染成公式。
 */
export function isLikelyInlineMath(expr: string): boolean {
  const raw = String(expr || "");
  if (!raw || !raw.trim()) return false;
  // 按 Pandoc 规范，行内 $...$ 紧邻开头或结尾不可出现空白
  if (/^\s|\s$/.test(raw)) return false;
  // 若含中文汉字且未显式使用 LaTeX 文本命令（\text / \mathrm / \mbox），大概率是两个金额之间的普通中文句子
  if (/[\u4e00-\u9fff]/.test(raw) && !/\\(?:text|mathrm|mbox|textbf|operatorname)\s*\{/.test(raw)) {
    return false;
  }
  // 单独以纯数字+斜杠/汉字开头（如 "100/月"）不视为公式
  if (/^\d[\d,.]*(?:\s*\/|\s*[a-zA-Z]{2,}\b)/.test(raw) && !/[=<>^_\\+\-*()]/.test(raw)) {
    return false;
  }
  return true;
}

const KATEX_MACROS: Record<string, string> = {
  "\\RR": "\\mathbb{R}",
  "\\NN": "\\mathbb{N}",
  "\\ZZ": "\\mathbb{Z}",
  "\\QQ": "\\mathbb{Q}",
  "\\CC": "\\mathbb{C}",
  "\\EE": "\\mathbb{E}",
  "\\PP": "\\mathbb{P}",
};

/** 容错渲染 LaTeX 数学公式为 KaTeX HTML 字符串 */
export function renderKatexHtml(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(String(tex || "").trim(), {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: false,
      macros: { ...KATEX_MACROS },
    });
  } catch {
    const safe = String(tex || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    return `<span class="katex-error">${safe}</span>`;
  }
}

/** 生成代码块顶栏文件图标 SVG */
export const FILE_ICON_SVG =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 1.8H4.2a1.2 1.2 0 0 0-1.2 1.2v10a1.2 1.2 0 0 0 1.2 1.2h7.6a1.2 1.2 0 0 0 1.2-1.2V5.3L9.5 1.8Z"/><path d="M9.3 1.9v3.5h3.5"/></svg>';
