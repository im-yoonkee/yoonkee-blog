import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import { satteri } from "@astrojs/markdown-satteri";
import { site } from "./src/config";
import {
  codeMetaTransformer,
  directiveMdastPlugin,
  highlightMarkHastPlugin,
  mathHastPlugin,
  mediaPlugin,
} from "./src/lib/markdown";
// @ts-expect-error 本地开发桥接脚本为纯 ESM 模块
import { localDevStudioPlugin } from "./scripts/astro-dev-bridge.mjs";

export default defineConfig({
  site: site.url,
  output: "static",
  compressHTML: true,
  trailingSlash: "never",
  prefetch: {
    prefetchAll: true,
    defaultStrategy: "hover",
  },
  build: {
    inlineStylesheets: "always",
  },
  integrations: [
    react(),
    mdx(),
    sitemap({
      filter: (page) => !/\/og\/|\/admin(?:\/|$)|search-index\.json|robots\.txt/.test(page),
    }),
  ],
  markdown: {
    processor: satteri({
      features: {
        smartPunctuation: false,
        gfm: {
          footnotes: {
            label: "注",
            backContent: "↩",
            backLabel: "回到正文 {reference}",
          },
        },
        math: true,
        directive: true,
        definitionList: true,
        superscript: true,
        subscript: true,
      },
      mdastPlugins: [directiveMdastPlugin()],
      hastPlugins: [mathHastPlugin(), highlightMarkHastPlugin(), mediaPlugin()],
    }),
    syntaxHighlight: {
      type: "shiki",
      excludeLangs: ["mermaid", "math", "latex"],
    },
    shikiConfig: {
      themes: {
        light: "github-light-high-contrast",
        dark: "github-dark-high-contrast",
      },
      defaultColor: false,
      wrap: false,
      transformers: [codeMetaTransformer()],
    },
  },
  server: {
    host: "127.0.0.1",
    port: 43123,
  },
  vite: {
    plugins: [localDevStudioPlugin()],
  },
});
