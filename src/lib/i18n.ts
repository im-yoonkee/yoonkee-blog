import { useEffect, useState } from "react";

export type SiteLang = "zh" | "en";

export const LANG_STORAGE_KEY = "yk-lang";

export function getSavedLang(): SiteLang {
  if (typeof window === "undefined") return "zh";
  try {
    const v = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (v === "en" || v === "zh") return v;
  } catch {
    /* ignore */
  }
  const rootLang = document.documentElement.dataset.lang;
  return rootLang === "en" ? "en" : "zh";
}

export function setSiteLang(next: SiteLang) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, next);
  } catch {
    /* ignore */
  }
  document.documentElement.dataset.lang = next;
  document.documentElement.lang = next === "en" ? "en" : "zh-CN";
  window.dispatchEvent(new CustomEvent("yk:langchange", { detail: { lang: next } }));
}

export function toggleSiteLang() {
  setSiteLang(getSavedLang() === "en" ? "zh" : "en");
}

export function useSiteLang(): [SiteLang, (next: SiteLang) => void, () => void] {
  const [lang, setLang] = useState<SiteLang>(() =>
    typeof document !== "undefined" && document.documentElement.dataset.lang === "en" ? "en" : "zh",
  );

  useEffect(() => {
    setLang(getSavedLang());
    const sync = () => setLang(getSavedLang());
    window.addEventListener("yk:langchange", sync);
    document.addEventListener("astro:page-load", sync);
    return () => {
      window.removeEventListener("yk:langchange", sync);
      document.removeEventListener("astro:page-load", sync);
    };
  }, []);

  return [lang, setSiteLang, toggleSiteLang];
}

// 导航与分类常用词汇精确英译表（保留自定义词原样回退）
export const TERM_EN_MAP: Record<string, string> = {
  首页: "Home",
  项目: "Projects",
  作品: "Projects",
  文章: "Posts",
  工具: "Tools",
  工具箱: "Tools",
  "IP 检测": "IP Inspector",
  关于: "About",
  简介: "About",
  归档: "Archive",
  分类: "Categories",
  标签: "Tags",
  搜索: "Search",
  全部: "All",
  视频: "Video",
  视频演示: "Demos",
  日常: "Notes",
  学习笔记: "Notes",
  "Agent 实验": "Agent Lab",
  项目记录: "Projects",
  网络诊断: "Network",
  "站内文章": "Internal Post",
  "工具 · 站内文章": "Tools · Post",
  "项目记录 · 站内文章": "Projects · Post",
  "日常 · 站内文章": "Notes · Post",
};

export function translateTerm(label: string, lang: SiteLang): string {
  const clean = (label || "").trim();
  if (lang === "zh") return clean;
  return TERM_EN_MAP[clean] || clean;
}

// 常见短句与描述精确英译表（用于首页、关于页、技术栈、项目简介等）
export const PHRASE_EN_MAP: Record<string, string> = {
  欢迎来到我的世界: "Welcome to my world.",
  "Welcome": "Welcome to my digital garden — notes on AI, agents, and web craft.",
  "我在大学里学着做软件。这里放我写的小工具，也记下把它们做出来的过程。":
    "I'm learning to build software in college. Here live the small tools I make, along with notes on how they came together.",
  "浏览项目 →": "Explore Projects →",
  读最新文章: "Read Latest Post",
  关于我: "About me",
  最近写的: "Recent Writing",
  项目与收藏: "Projects & Picks",
  精选项目: "Featured Projects",
  "全部项目 →": "All projects →",
  最新文章: "Latest Posts",
  "全部文章 →": "All posts →",
  "继续阅读 →": "Read post →",
  继续阅读: "Read post",
  本博客网站的开源地址: "Open-source repository of this blog.",
  专为实践而构建的教育多代理应用程序: "An educational multi-agent application built for practice.",
  "查看网络出口的归属地、运营商与时区。": "Check your egress IP's geolocation, carrier, and timezone.",
  "Astro 中文文档": "Astro Documentation",
  "搭建这个博客时，我常翻的框架文档。": "The framework docs I kept open while building this blog.",
  "看看当前网络出口的归属、纯净度，以及在 AI 网关眼里的样子。":
    "Inspect your current egress IP's ASN, WHOIS registry, residential purity, and AI gateway risk.",
  "平时顺手写的小工具，打开就能用。": "Small browser utilities built along the way — ready to use in one click.",
  "IP 纯净度与归属检测": "IP Purity & ASN Inspector",
  "并发查询多源 BGP / WHOIS / ASN 数据库，评估当前出口 IP 的原生属性与纯净度风险。":
    "Query multi-source BGP, WHOIS, and ASN databases concurrently to evaluate IP purity and risk.",
  "在读大学生": "Undergraduate",
  "AI & Agent 探索者": "AI & Agent Explorer",
  "Vibe Coding 实践": "Vibe Coding",
  中国: "China",
  "一名喜欢捣鼓新事物的在读大学生，正在从零系统学习 AI 与全栈开发。这里记录 LLM 与 Agent 实验、前后端折腾笔记，也放日常顺手造的小工具。":
    "An undergraduate student tinkering with AI and full-stack development — documenting LLM & Agent experiments, engineering notes, and small tools.",
  "我是一名程序员，正在从零学习 AI。这里记录 LLM 与 Agent 实验、TypeScript 与 Python 笔记，也放我在 GitHub 上做的小项目。":
    "A developer learning AI from the ground up — sharing LLM & Agent experiments, TypeScript & Python notes, and side projects.",
  "记录大学期间从零探索 AI 与全栈开发的过程，留存踩过的真坑、顺手造的小工具与日常思考。":
    "Notes from exploring AI and full-stack development in college — real pitfalls, handy tools, and quiet reflections.",
  "Web 与全栈主力": "Core Web & Full-stack",
  "AI 实验与脚本": "AI Experiments & Scripting",
  "现代前端与静态架构": "Frontend & Static Architecture",
  "核心探索方向": "Primary Research Focus",
  "边缘计算与部署": "Edge Computing & Deploy",
  "日常开发主力流": "Daily Coding Workflow",
  "日常开发主力流(我讨厌Anthropic)": "Daily Coding Workflow (I hate Anthropic)",
  日常使用: "Daily Use",
  "还没有公开的文章。": "No published posts yet.",
  "该分类下暂无已发布文章。": "No published posts in this category yet.",
  "还没有评论": "No comments yet",
  "这个博客是怎么搭起来的：从实时天色、液态玻璃到零数据库后台":
    "How This Blog Is Built: Live Sky Contrast, Liquid Glass, and a Zero-DB Studio",
  "记录 yoonkee.com 的技术选型与组件拆解：Astro 7 静态底座、全天候对比度天空、Glisse 折射透镜、双模播放器与基于 GitHub 的内容流。":
    "A technical breakdown of yoonkee.com — Astro 7 static generation, OKLab live sky contrast, Glisse refraction lenses, dual-engine audio player, and a GitHub-backed publishing flow.",
  我的第一条推特: "My First Post on X",
  "在 X 上发出的第一条动态，献给了带我推开 Vibe Coding 大门、又在两年后改名落幕的 Cursor。":
    "My very first post on X — dedicated to Cursor, the editor that opened the door to Vibe Coding for me before taking its final bow two years later.",
};

// 固定键值 UI 字典（对应 data-i18n="<key>"）
export const KEY_EN_MAP: Record<string, string> = {
  "hero.iam": ", I'm ",
  "home.readMore": "Read post",
  "home.aboutMe": "About me",
  "footer.bio":
    "Notes from exploring AI and full-stack development in college — real pitfalls, handy tools, and quiet reflections.",
  "footer.backTop": "Back to top",
  "post.backAll": "← All posts",
  "post.toc": "On this page",
  "post.comments": "Comments",
  "post.copyLink": "Copy link",
  "post.newer": "Newer",
  "post.older": "Older",
  "cat.backAll": "← All categories",
  "tag.backAll": "← All tags",
  "about.statPosts": "Posts",
  "about.statCats": "Categories",
  "about.statTags": "Tags",
  "about.statWords": "Words",
  "about.techHeading": "Tech Stack",
  "err.title": "Page Not Found",
  "err.backHome": "Back to Home →",
  "err.lead": "This page may have moved or never existed.",
  "ip.backTools": "← Tools",
  "ip.query": "Inspect",
  "ip.self": "My IP",
  "ip.mask": "Mask",
  "ip.refresh": "Refresh",
};
