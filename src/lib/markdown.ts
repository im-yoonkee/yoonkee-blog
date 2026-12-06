import fs from "node:fs";
import path from "node:path";
import { site } from "../config";
import { buildUnfurlHast, resolveUnfurl } from "./unfurl";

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

function langOf(properties: Record<string, unknown> | undefined) {
  if (!properties) return "";
  const data = properties.dataLanguage ?? properties["data-language"];
  if (typeof data === "string" && data) return data;
  const classes = properties.className;
  const list = Array.isArray(classes) ? classes : typeof classes === "string" ? classes.split(/\s+/) : [];
  const hit = list.find((item) => typeof item === "string" && item.startsWith("language-"));
  return typeof hit === "string" ? hit.slice("language-".length) : "";
}

/** 图片补尺寸和图注，代码块补复制栏，表格可横向滚动。 */
export function mediaPlugin() {
  return {
    name: "blog-media",
    element: [
      {
        filter: ["p"],
        async visit(
          node: { children?: MdChild[] },
          ctx: { parent: (node: unknown) => { tagName?: string } | undefined },
        ) {
          const parentTag = ctx.parent(node)?.tagName;
          if (parentTag === "li" || parentTag === "blockquote" || parentTag === "td") return;
          const url = extractStandaloneUrl(node);
          if (!url) return;
          const data = await resolveUnfurl(url);
          return buildUnfurlHast(url, data);
        },
      },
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
      {
        filter: ["pre"],
        visit(node: { properties?: Record<string, unknown> }, ctx: {
          parent: (node: unknown) => { tagName?: string; properties?: { className?: unknown } } | undefined;
          wrapNode: (node: unknown, wrapper: unknown) => void;
        }) {
          const parent = ctx.parent(node);
          const parentClass = parent?.properties?.className;
          const parentClasses = Array.isArray(parentClass) ? parentClass : [];
          if (parent?.tagName === "div" && parentClasses.includes("codeblock")) return;
          const lang = langOf(node.properties);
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
                    tagName: "span",
                    properties: { className: ["codeblock-lang"] },
                    children: [{ type: "text", value: lang || "text" }],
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
      {
        filter: ["table"],
        visit(node: unknown, ctx: {
          parent: (node: unknown) => { properties?: { className?: unknown } } | undefined;
          wrapNode: (node: unknown, wrapper: unknown) => void;
        }) {
          const parent = ctx.parent(node);
          const parentClass = parent?.properties?.className;
          const parentClasses = Array.isArray(parentClass) ? parentClass : [];
          if (parentClasses.includes("table-wrap")) return;
          ctx.wrapNode(node, {
            type: "element",
            tagName: "div",
            properties: { className: ["table-wrap"] },
            children: [],
          });
        },
      },
    ],
  };
}

export function lineNumberTransformer() {
  return {
    name: "line-numbers",
    pre(this: { options: { meta?: { __raw?: string } } }, node: { properties: Record<string, string> }) {
      const raw = this.options.meta?.__raw ?? "";
      if (!/(^|\s)ln(\s|$)/.test(raw)) return;
      node.properties.class = `${node.properties.class ?? ""} has-ln`.trim();
    },
  };
}
