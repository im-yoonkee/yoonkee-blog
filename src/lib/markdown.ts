import fs from "node:fs";
import path from "node:path";
import { site } from "../config";
import { buildUnfurlHast, resolveUnfurl } from "./unfurl";
import {
  CALLOUT_META,
  FILE_ICON_SVG,
  extractLineAnnotation,
  isLikelyInlineMath,
  normalizeCalloutKind,
  parseCodeMeta,
  renderKatexHtml,
  type LineAnnotationKind,
} from "./markdown-shared";

function isExternalHref(href: string): boolean {
  if (!/^https?:\/\//i.test(href)) return false;
  try {
    const u = new URL(href);
    const siteHost = new URL(site.url).host;
    if (u.host === siteHost || u.hostname === "localhost" || u.hostname === "127.0.0.1") {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

interface MdChild {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: MdChild[];
}

// 递归提取 HAST 节点内的纯文本
function textOf(node: MdChild): string {
  if (node.type === "text") return node.value || "";
  if (!Array.isArray(node.children)) return "";
  return node.children.map(textOf).join("");
}

// 解码基础 HTML 实体（供 KaTeX / 图标 HTML 转标准 HAST 使用）
function decodeHtmlEntities(str: string): string {
  return str.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp|#39);/g, (full, code) => {
    if (code === "amp") return "&";
    if (code === "lt") return "<";
    if (code === "gt") return ">";
    if (code === "quot") return '"';
    if (code === "apos" || code === "#39") return "'";
    if (code === "nbsp") return "\u00a0";
    if (code.startsWith("#x") || code.startsWith("#X")) {
      const n = Number.parseInt(code.slice(2), 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : full;
    }
    if (code.startsWith("#")) {
      const n = Number.parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : full;
    }
    return full;
  });
}

const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

/**
 * 将规范 HTML 片段（如 KaTeX 渲染结果与内联 SVG 图标）转为纯 HAST 节点树，
 * 确保在 .md 与 .mdx 双管线下皆为合法一等节点，避免 MDX 对 raw HTML 报错。
 */
function htmlFragmentToHast(html: string): MdChild[] {
  const root: MdChild = { type: "root", children: [] };
  const stack: MdChild[] = [root];
  const tokenRe = /<!--[\s\S]*?-->|<\/([A-Za-z][A-Za-z0-9:-]*)\s*>|<([A-Za-z][A-Za-z0-9:-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|([^<]+)/g;

  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html)) !== null) {
    const [full, closeTag, openTag, rawAttrs, selfClose, textChunk] = m;
    if (full.startsWith("<!--")) continue;

    if (textChunk !== undefined) {
      const decoded = decodeHtmlEntities(textChunk);
      if (decoded) {
        stack[stack.length - 1].children!.push({ type: "text", value: decoded });
      }
      continue;
    }

    if (closeTag) {
      const lower = closeTag.toLowerCase();
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if ((stack[i].tagName || "").toLowerCase() === lower) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    if (openTag) {
      const properties: Record<string, unknown> = {};
      if (rawAttrs) {
        const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
        let am: RegExpExecArray | null;
        while ((am = attrRe.exec(rawAttrs)) !== null) {
          const attrName = am[1];
          const attrVal = am[2] ?? am[3] ?? am[4] ?? "";
          const decodedVal = decodeHtmlEntities(attrVal);
          if (attrName === "class") {
            properties.className = decodedVal.split(/\s+/).filter(Boolean);
          } else {
            properties[attrName] = decodedVal;
          }
        }
      }

      const el: MdChild = {
        type: "element",
        tagName: openTag,
        properties,
        children: [],
      };
      stack[stack.length - 1].children!.push(el);
      if (!selfClose && !VOID_HTML_TAGS.has(openTag.toLowerCase())) {
        stack.push(el);
      }
    }
  }

  return root.children || [];
}

function classListOf(properties: Record<string, unknown> | undefined): string[] {
  const raw = properties?.className ?? properties?.class;
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === "string");
  if (typeof raw === "string") return raw.split(/\s+/).filter(Boolean);
  return [];
}

// 识别单行独立链接段落（行内混排文字链接一律不展开）
function extractStandaloneUrl(node: { children?: MdChild[] }): string | null {
  const children = (node.children || []).filter(
    (child) => !(child.type === "text" && !child.value?.trim()),
  );
  if (children.length !== 1) return null;
  const only = children[0];

  if (only.type === "element" && only.tagName === "a") {
    const href = typeof only.properties?.href === "string" ? only.properties.href.trim() : "";
    if (!href || href.startsWith("#") || href.startsWith("mailto:")) return null;
    const label = textOf(only).trim();
    // 仅当链接显示文本本身就是 URL 或站内路径时才视作单行独立链接卡片
    if (
      label === href ||
      label.replace(/\/$/, "") === href.replace(/\/$/, "") ||
      /^https?:\/\/\S+$/i.test(label)
    ) {
      if (/^https?:\/\//i.test(href) || /^\/(?:posts|notes)\/[a-z0-9-]+\/?$/i.test(href)) {
        return href;
      }
    }
    return null;
  }

  if (only.type === "text") {
    const raw = (only.value || "").trim();
    if (/^(https?:\/\/\S+|\/(?:posts|notes)\/[a-z0-9-]+)\/?$/i.test(raw)) {
      return raw;
    }
  }
  return null;
}

function localSize(src: string) {
  if (!src.startsWith("/") || src.includes("..")) return null;
  const file = path.join(process.cwd(), "public", decodeURIComponent(src));
  if (!fs.existsSync(file)) return null;
  if (!file.endsWith(".svg")) return null;
  const text = fs.readFileSync(file, "utf8");
  const width = text.match(/\bwidth="([\d.]+)"/);
  const height = text.match(/\bheight="([\d.]+)"/);
  if (width && height) return { width: String(Math.round(Number(width[1]))), height: String(Math.round(Number(height[1]))) };
  const box = text.match(/viewBox="\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*"/);
  if (!box) return null;
  return { width: String(Math.round(Number(box[1]))), height: String(Math.round(Number(box[2]))) };
}

function langOf(node: MdChild): string {
  const properties = node.properties;
  if (properties) {
    const data = properties.dataLanguage ?? properties["data-language"];
    if (typeof data === "string" && data) return data.toLowerCase();
    const hit = classListOf(properties).find((item) => item.startsWith("language-"));
    if (hit) return hit.slice("language-".length).toLowerCase();
  }
  const firstCode = (node.children || []).find((c) => c.type === "element" && c.tagName === "code");
  if (firstCode) {
    const hit = classListOf(firstCode.properties).find((item) => item.startsWith("language-"));
    if (hit) return hit.slice("language-".length).toLowerCase();
  }
  return "";
}

function cloneHast(node: MdChild): MdChild {
  const next: MdChild = { type: node.type };
  if (node.tagName !== undefined) next.tagName = node.tagName;
  if (node.value !== undefined) next.value = node.value;
  if (node.properties !== undefined) next.properties = { ...node.properties };
  if (Array.isArray(node.children)) next.children = node.children.map(cloneHast);
  return next;
}

const SKIP_MARK_TAGS = new Set(["pre", "code", "kbd", "samp", "var", "script", "style", "svg", "math"]);

/** 递归将安全子树内文本节点中的 ==高亮片段== 拆分为 <mark> 节点，自动跳过代码与公式子树 */
function transformMarksRecursive(children: MdChild[]): { changed: boolean; next: MdChild[] } {
  let changed = false;
  const next: MdChild[] = [];
  for (const child of children) {
    if (child.type === "text" && typeof child.value === "string" && child.value.includes("==")) {
      const text = child.value;
      const re = /==([^=\r\n]+?)==/g;
      let last = 0;
      let hit = false;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        if (!m[1].trim()) continue;
        hit = true;
        if (m.index > last) {
          next.push({ type: "text", value: text.slice(last, m.index) });
        }
        next.push({
          type: "element",
          tagName: "mark",
          properties: {},
          children: [{ type: "text", value: m[1] }],
        });
        last = m.index + m[0].length;
      }
      if (hit) {
        changed = true;
        if (last < text.length) {
          next.push({ type: "text", value: text.slice(last) });
        }
        continue;
      }
    }

    if (
      child.type === "element" &&
      !SKIP_MARK_TAGS.has((child.tagName || "").toLowerCase()) &&
      !classListOf(child.properties).some((c) => c === "katex" || c === "math-inline-wrap" || c === "math-display") &&
      Array.isArray(child.children) &&
      child.children.length > 0
    ) {
      const sub = transformMarksRecursive(child.children);
      if (sub.changed) {
        changed = true;
        const cloned = cloneHast(child);
        cloned.children = sub.next;
        next.push(cloned);
        continue;
      }
    }

    next.push(cloneHast(child));
  }
  return { changed, next };
}

function buildCalloutTitleNode(kind: keyof typeof CALLOUT_META, customTitle?: string): MdChild {
  const meta = CALLOUT_META[kind];
  return {
    type: "element",
    tagName: "p",
    properties: { className: ["callout-title"], "data-callout-title": "" },
    children: [
      ...htmlFragmentToHast(meta.iconSvg),
      {
        type: "element",
        tagName: "span",
        properties: {},
        children: [{ type: "text", value: customTitle?.trim() || meta.defaultTitle }],
      },
    ],
  };
}

/**
 * MDAST 容器指令插件：支持 :::note[标题] / :::tip / :::warning / :::danger / :::details[标题]
 */
export function directiveMdastPlugin() {
  return {
    name: "blog-directives",
    containerDirective(
      node: {
        name: string;
        attributes?: Record<string, string | null | undefined> | null;
        children?: Array<{ type: string; data?: Record<string, unknown>; children?: MdChild[] }>;
      },
      ctx: {
        setField: (target: unknown, key: string, value: unknown) => void;
      },
    ) {
      const rawName = String(node.name || "").trim().toLowerCase();
      const firstChild = node.children?.[0];
      const hasLabel = Boolean(firstChild && firstChild.type === "paragraph" && firstChild.data?.directiveLabel);

      if (rawName === "details" || rawName === "collapse" || rawName === "fold") {
        const isOpen = node.attributes && Object.prototype.hasOwnProperty.call(node.attributes, "open");
        const props: Record<string, unknown> = {
          className: ["md-details"],
          "data-md-details": "",
        };
        if (isOpen) props.open = "";
        ctx.setField(node, "data", { hName: "details", hProperties: props });
        if (hasLabel && firstChild) {
          ctx.setField(firstChild, "data", {
            hName: "summary",
            hProperties: { className: ["md-details-summary"] },
          });
        }
        return;
      }

      const kind = normalizeCalloutKind(rawName);
      if (!kind) return;
      ctx.setField(node, "data", {
        hName: "aside",
        hProperties: {
          className: ["callout", `callout-${kind}`],
          "data-callout": kind,
        },
      });
      if (hasLabel && firstChild) {
        ctx.setField(firstChild, "data", {
          hName: "p",
          hProperties: {
            className: ["callout-title"],
            "data-directive-title": "1",
          },
        });
      }
    },
  };
}

/** 独立 HAST 插件 1：静态预渲染行内与块级 KaTeX 数学公式（含货币金额防误判保护），独立 Pass 杜绝与父块改写冲突 */
export function mathHastPlugin() {
  return {
    name: "blog-math",
    element: [
      {
        filter: ["code"],
        visit(
          node: MdChild,
          ctx: { parent: (node: unknown) => { tagName?: string } | undefined },
        ) {
          if (ctx.parent(node)?.tagName === "pre") return;
          const classes = classListOf(node.properties);
          if (!classes.includes("math-inline") && !classes.includes("language-math")) return;
          const tex = textOf(node);
          if (!isLikelyInlineMath(tex)) {
            return { type: "text", value: `$${tex}$` };
          }
          const html = renderKatexHtml(tex, false);
          return {
            type: "element",
            tagName: "span",
            properties: { className: ["math-inline-wrap"], "data-no-translate": "" },
            children: htmlFragmentToHast(html),
          };
        },
      },
      {
        filter: ["pre"],
        visit(node: MdChild) {
          const firstCode = (node.children || []).find((c) => c.type === "element" && c.tagName === "code");
          const codeClasses = classListOf(firstCode?.properties);
          const lang = langOf(node);
          if (!codeClasses.includes("math-display") && lang !== "math" && lang !== "latex") return;
          const tex = textOf(firstCode || node);
          const html = renderKatexHtml(tex, true);
          return {
            type: "element",
            tagName: "div",
            properties: { className: ["math-display"], "data-no-translate": "" },
            children: htmlFragmentToHast(html),
          };
        },
      },
    ],
  };
}

/** 独立 HAST 插件 2：将安全文本块中的 ==荧光高亮== 递归转换为 <mark> 节点 */
export function highlightMarkHastPlugin() {
  return {
    name: "blog-highlight-mark",
    element: [
      {
        filter: ["p", "td", "th", "dt", "dd", "figcaption", "summary", "li"],
        visit(
          node: MdChild,
          ctx: { setField: (node: unknown, key: string, value: unknown) => void },
        ) {
          if (!Array.isArray(node.children) || node.children.length === 0) return;
          // 列表项若内部包裹了 <p>，交给内部 <p> 处理，避免同一 Pass 重复改写父子两层
          if (node.tagName === "li" && node.children.some((c) => c.type === "element" && c.tagName === "p")) {
            return;
          }
          const { changed, next } = transformMarksRecursive(node.children);
          if (changed) ctx.setField(node, "children", next);
        },
      },
    ],
  };
}

/** 全特性 HAST 媒体与富排版插件（Alerts、容器、Mermaid、代码块、表格、图片、单行卡片） */
export function mediaPlugin() {
  const ALERT_HEAD_RE =
    /^\[!(NOTE|INFO|TIP|IMPORTANT|WARNING|CAUTION|DANGER)\](?:[ \t]+([^\r\n]+))?(?:\r?\n|$)/i;

  return {
    name: "blog-media",
    element: [
      // 1. 段落：单行链接展开为富媒体卡片
      {
        filter: ["p"],
        async visit(
          node: MdChild,
          ctx: {
            parent: (node: unknown) => { tagName?: string } | undefined;
          },
        ) {
          const parentTag = ctx.parent(node)?.tagName;
          if (parentTag === "li" || parentTag === "blockquote" || parentTag === "td") return;
          const url = extractStandaloneUrl(node);
          if (!url) return;
          const data = await resolveUnfurl(url);
          return buildUnfurlHast(url, data);
        },
      },
      // 2. GitHub Alerts 提示块（> [!NOTE] / [!TIP] / [!IMPORTANT] / [!WARNING] / [!CAUTION]）
      {
        filter: ["blockquote"],
        visit(node: MdChild) {
          const children = node.children || [];
          const firstIdx = children.findIndex((c) => !(c.type === "text" && !c.value?.trim()));
          if (firstIdx < 0) return;
          const first = children[firstIdx];
          if (first.type !== "element" || first.tagName !== "p" || !Array.isArray(first.children) || !first.children.length) {
            return;
          }
          const headNode = first.children[0];
          if (headNode.type !== "text" || typeof headNode.value !== "string") return;

          const m = ALERT_HEAD_RE.exec(headNode.value);
          if (!m) return;
          const kind = normalizeCalloutKind(m[1]);
          if (!kind) return;
          const customTitle = m[2]?.trim();

          // 从首段中剥离 [!TYPE] 标记与紧随的换行
          const clonedFirst = cloneHast(first);
          const restText = headNode.value.slice(m[0].length);
          const nextFirstChildren = clonedFirst.children || [];
          if (restText) {
            nextFirstChildren[0] = { type: "text", value: restText };
          } else {
            nextFirstChildren.shift();
            if (nextFirstChildren[0]?.type === "element" && nextFirstChildren[0]?.tagName === "br") {
              nextFirstChildren.shift();
            }
            if (nextFirstChildren[0]?.type === "text" && typeof nextFirstChildren[0].value === "string") {
              nextFirstChildren[0].value = nextFirstChildren[0].value.replace(/^\r?\n/, "");
            }
          }

          const bodyChildren: MdChild[] = [];
          const firstHasContent = nextFirstChildren.some((c) => c.type !== "text" || Boolean(c.value?.trim()));
          if (firstHasContent) {
            clonedFirst.children = nextFirstChildren;
            bodyChildren.push(clonedFirst);
          }
          for (let i = firstIdx + 1; i < children.length; i += 1) {
            bodyChildren.push(cloneHast(children[i]));
          }

          return {
            type: "element",
            tagName: "aside",
            properties: {
              className: ["callout", `callout-${kind}`],
              "data-callout": kind,
            },
            children: [
              buildCalloutTitleNode(kind, customTitle),
              {
                type: "element",
                tagName: "div",
                properties: { className: ["callout-body"] },
                children: bodyChildren,
              },
            ],
          };
        },
      },
      // 4. 容器指令生成的 <aside data-callout> 补齐图标、默认标题与正文容器
      {
        filter: ["aside"],
        visit(
          node: MdChild,
          ctx: { setField: (node: unknown, key: string, value: unknown) => void },
        ) {
          const rawKind = node.properties?.["data-callout"] ?? node.properties?.dataCallout;
          if (typeof rawKind !== "string") return;
          const kind = normalizeCalloutKind(rawKind);
          if (!kind) return;
          const children = node.children || [];
          // 已经由 GitHub Alerts 分支构造完成则跳过
          if (children.some((c) => classListOf(c.properties).includes("callout-body"))) return;

          const firstIdx = children.findIndex((c) => !(c.type === "text" && !c.value?.trim()));
          const first = firstIdx >= 0 ? children[firstIdx] : null;
          let customTitle = "";
          let startIdx = 0;

          if (first && first.type === "element" && first.properties?.["data-directive-title"]) {
            customTitle = textOf(first).trim();
            startIdx = firstIdx + 1;
          }

          const bodyChildren = children.slice(startIdx).map(cloneHast);
          ctx.setField(node, "children", [
            buildCalloutTitleNode(kind, customTitle),
            {
              type: "element",
              tagName: "div",
              properties: { className: ["callout-body"] },
              children: bodyChildren,
            },
          ]);
        },
      },
      // 5. :::details 容器补齐默认 <summary> 与正文包裹
      {
        filter: ["details"],
        visit(
          node: MdChild,
          ctx: { setField: (node: unknown, key: string, value: unknown) => void },
        ) {
          if (!node.properties?.["data-md-details"] && !classListOf(node.properties).includes("md-details")) return;
          const children = node.children || [];
          if (children.some((c) => classListOf(c.properties).includes("md-details-body"))) return;

          const firstIdx = children.findIndex((c) => !(c.type === "text" && !c.value?.trim()));
          const first = firstIdx >= 0 ? children[firstIdx] : null;
          let summaryNode: MdChild;
          let bodyStart = 0;

          if (first && first.type === "element" && first.tagName === "summary") {
            summaryNode = cloneHast(first);
            bodyStart = firstIdx + 1;
          } else {
            summaryNode = {
              type: "element",
              tagName: "summary",
              properties: { className: ["md-details-summary"] },
              children: [{ type: "text", value: "点击展开详情" }],
            };
          }

          const bodyChildren = children.slice(bodyStart).map(cloneHast);
          ctx.setField(node, "children", [
            summaryNode,
            {
              type: "element",
              tagName: "div",
              properties: { className: ["md-details-body"] },
              children: bodyChildren,
            },
          ]);
        },
      },
      // 7. 外链安全属性
      {
        filter: ["a"],
        visit(
          node: { properties?: Record<string, unknown> },
          ctx: { setProperty: (node: unknown, key: string, value: unknown) => void },
        ) {
          const props = node.properties ?? {};
          const href = typeof props.href === "string" ? props.href.trim() : "";
          if (href && isExternalHref(href)) {
            ctx.setProperty(node, "target", "_blank");
            ctx.setProperty(node, "rel", "noopener noreferrer");
          }
        },
      },
      // 9. 图片懒加载、SVG 尺寸补全与 title 自动转 figure/figcaption
      {
        filter: ["img"],
        visit(node: { properties?: Record<string, unknown> }, ctx: {
          setProperty: (node: unknown, key: string, value: unknown) => void;
          wrapNode: (node: unknown, wrapper: unknown) => void;
        }) {
          const props = node.properties ?? {};
          if (!props.loading) ctx.setProperty(node, "loading", "lazy");
          ctx.setProperty(node, "decoding", "async");
          const src = typeof props.src === "string" ? props.src : "";
          if (src && props.width == null) {
            const size = localSize(src);
            if (size) {
              ctx.setProperty(node, "width", size.width);
              ctx.setProperty(node, "height", size.height);
            }
          }
          const title = props.title;
          if (typeof title === "string" && title.trim()) {
            ctx.setProperty(node, "title", undefined);
            ctx.wrapNode(node, {
              type: "element",
              tagName: "figure",
              properties: {},
              children: [
                {
                  type: "element",
                  tagName: "figcaption",
                  properties: {},
                  children: [{ type: "text", value: title }],
                },
              ],
            });
          }
        },
      },
      // 10. 块级数学公式、Mermaid 图表与增强代码块顶栏（文件名 + 语言 + 复制按钮）
      {
        filter: ["pre"],
        visit(node: MdChild, ctx: {
          parent: (node: unknown) => { tagName?: string; properties?: Record<string, unknown> } | undefined;
          wrapNode: (node: unknown, wrapper: unknown) => void;
        }) {
          const parent = ctx.parent(node);
          const parentClasses = classListOf(parent?.properties);
          if (parent?.tagName === "div" && (parentClasses.includes("codeblock") || parentClasses.includes("mermaid-block"))) {
            return;
          }

          const firstCode = (node.children || []).find((c) => c.type === "element" && c.tagName === "code");
          const lang = langOf(node);

          // 10a. Mermaid 矢量图表块（前台按需懒加载渲染，附带 图表/源码 切换与复制栏）
          if (lang === "mermaid") {
            const src = textOf(firstCode || node).trim();
            return {
              type: "element",
              tagName: "div",
              properties: {
                className: ["mermaid-block"],
                "data-mermaid": "",
                "data-no-translate": "",
              },
              children: [
                {
                  type: "element",
                  tagName: "div",
                  properties: { className: ["codeblock-bar", "mermaid-bar"] },
                  children: [
                    {
                      type: "element",
                      tagName: "span",
                      properties: { className: ["codeblock-lang"] },
                      children: [{ type: "text", value: "mermaid" }],
                    },
                    {
                      type: "element",
                      tagName: "div",
                      properties: { className: ["mermaid-actions"] },
                      children: [
                        {
                          type: "element",
                          tagName: "button",
                          properties: {
                            type: "button",
                            className: ["mermaid-toggle"],
                            "data-mermaid-toggle": "",
                          },
                          children: [{ type: "text", value: "源码" }],
                        },
                        {
                          type: "element",
                          tagName: "button",
                          properties: {
                            type: "button",
                            className: ["copy"],
                            "data-copy-text": src,
                          },
                          children: [
                            {
                              type: "element",
                              tagName: "span",
                              properties: { className: ["copy-label"] },
                              children: [{ type: "text", value: "复制" }],
                            },
                            {
                              type: "element",
                              tagName: "span",
                              properties: { className: ["copy-done"] },
                              children: [{ type: "text", value: "已复制" }],
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
                {
                  type: "element",
                  tagName: "div",
                  properties: { className: ["mermaid-stage"], "data-mermaid-stage": "" },
                  children: [
                    {
                      type: "element",
                      tagName: "span",
                      properties: { className: ["mermaid-loading"] },
                      children: [{ type: "text", value: "图表渲染中…" }],
                    },
                  ],
                },
                {
                  type: "element",
                  tagName: "pre",
                  properties: { className: ["mermaid-source", "astro-code"], hidden: "" },
                  children: [
                    {
                      type: "element",
                      tagName: "code",
                      properties: {},
                      children: [{ type: "text", value: src }],
                    },
                  ],
                },
              ],
            };
          }

          // 10c. 普通代码块包装：顶栏支持自定义文件名 + 语言标签 + 一键复制
          const rawTitle = node.properties?.["data-title"] ?? node.properties?.dataTitle;
          const title = typeof rawTitle === "string" ? rawTitle.trim() : "";

          const leftItems: MdChild[] = [];
          if (title) {
            leftItems.push({
              type: "element",
              tagName: "span",
              properties: { className: ["codeblock-title"], "data-no-translate": "" },
              children: [...htmlFragmentToHast(FILE_ICON_SVG), { type: "text", value: title }],
            });
          }
          leftItems.push({
            type: "element",
            tagName: "span",
            properties: { className: ["codeblock-lang"] },
            children: [{ type: "text", value: lang || "text" }],
          });

          ctx.wrapNode(node, {
            type: "element",
            tagName: "div",
            properties: { className: ["codeblock"] },
            children: [
              {
                type: "element",
                tagName: "div",
                properties: { className: ["codeblock-bar"] },
                children: [
                  {
                    type: "element",
                    tagName: "div",
                    properties: { className: ["codeblock-meta"] },
                    children: leftItems,
                  },
                  {
                    type: "element",
                    tagName: "button",
                    properties: { type: "button", className: ["copy"] },
                    children: [
                      {
                        type: "element",
                        tagName: "span",
                        properties: { className: ["copy-label"] },
                        children: [{ type: "text", value: "复制" }],
                      },
                      {
                        type: "element",
                        tagName: "span",
                        properties: { className: ["copy-done"] },
                        children: [{ type: "text", value: "已复制" }],
                      },
                    ],
                  },
                ],
              },
            ],
          });
        },
      },
      // 11. 表格响应式滚动容器
      {
        filter: ["table"],
        visit(node: unknown, ctx: {
          parent: (node: unknown) => { properties?: Record<string, unknown> } | undefined;
          wrapNode: (node: unknown, wrapper: unknown) => void;
        }) {
          const parent = ctx.parent(node);
          if (classListOf(parent?.properties).includes("table-wrap")) return;
          ctx.wrapNode(node, {
            type: "element",
            tagName: "div",
            properties: { className: ["table-wrap"], tabindex: "0" },
            children: [],
          });
        },
      },
    ],
  };
}

interface ShikiTransformerThis {
  options: { lang?: string; meta?: { __raw?: string } };
  meta: Record<string, unknown>;
}

/**
 * 增强版 Shiki 代码块转换器：
 * 支持 title="file.ts"、ln、start=N、{1,3-5} 行高亮、
 * [!code ++/--/highlight/focus/error/warning] 行内注释指令，以及 diff 语言自动增删高亮。
 */
export function codeMetaTransformer() {
  return {
    name: "code-meta-enhanced",
    preprocess(this: ShikiTransformerThis, code: string) {
      this.meta._parsedMeta = parseCodeMeta(this.options.meta?.__raw ?? "");
      const lines = code.split(/\r?\n/);
      const lineKinds = new Map<number, LineAnnotationKind>();
      const lang = String(this.options.lang || "").toLowerCase();
      let hasFocus = false;

      const cleaned = lines.map((line, idx) => {
        const lineNo = idx + 1;
        const { cleanedLine, kind } = extractLineAnnotation(line);
        if (kind) {
          lineKinds.set(lineNo, kind);
          if (kind === "focus") hasFocus = true;
          return cleanedLine;
        }
        if (lang === "diff") {
          if (line.startsWith("+") && !line.startsWith("+++")) {
            lineKinds.set(lineNo, "add");
          } else if (line.startsWith("-") && !line.startsWith("---")) {
            lineKinds.set(lineNo, "remove");
          }
        }
        return line;
      });

      this.meta._lineKinds = lineKinds;
      this.meta._hasFocus = hasFocus;
      return cleaned.join("\n");
    },
    pre(this: ShikiTransformerThis, node: { properties: Record<string, unknown> }) {
      const parsed =
        (this.meta._parsedMeta as ReturnType<typeof parseCodeMeta> | undefined) ??
        parseCodeMeta(this.options.meta?.__raw ?? "");

      const extraClasses: string[] = [];
      if (parsed.showLineNumbers) extraClasses.push("has-ln");
      if (this.meta._hasFocus) extraClasses.push("has-focused");
      if (extraClasses.length > 0) {
        const cur = String(node.properties.class ?? "");
        node.properties.class = `${cur} ${extraClasses.join(" ")}`.trim();
      }
      if (parsed.title) {
        node.properties["data-title"] = parsed.title;
      }
      if (parsed.showLineNumbers && parsed.startLine > 1) {
        const curStyle = String(node.properties.style ?? "").trim();
        const sep = curStyle && !curStyle.endsWith(";") ? ";" : "";
        node.properties.style = `${curStyle}${sep}--ln-start:${parsed.startLine - 1};`;
      }
    },
    line(this: ShikiTransformerThis, node: { properties: Record<string, unknown> }, lineNo: number) {
      const parsed = this.meta._parsedMeta as ReturnType<typeof parseCodeMeta> | undefined;
      const lineKinds = this.meta._lineKinds as Map<number, LineAnnotationKind> | undefined;
      const classes: string[] = [];

      if (parsed?.highlightLines.has(lineNo)) {
        classes.push("is-highlighted");
      }
      const kind = lineKinds?.get(lineNo);
      if (kind === "add") classes.push("diff-add");
      else if (kind === "remove") classes.push("diff-remove");
      else if (kind === "highlight" && !classes.includes("is-highlighted")) classes.push("is-highlighted");
      else if (kind === "focus") classes.push("is-focused");
      else if (kind === "error") classes.push("is-error");
      else if (kind === "warning") classes.push("is-warning");

      if (classes.length > 0) {
        const existing = node.properties.class;
        if (Array.isArray(existing)) {
          existing.push(...classes);
        } else {
          node.properties.class = `${String(existing ?? "")} ${classes.join(" ")}`.trim();
        }
      }
    },
  };
}

/** 保持向后兼容导出旧别名 */
export const lineNumberTransformer = codeMetaTransformer;
