import "glisse/styles.css";
import { prefetch } from "astro:prefetch";
import { navigate } from "astro:transitions/client";
import { Glass, TabBar, Toolbar } from "glisse";
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { translateTerm, useSiteLang } from "../lib/i18n";

const LazySearchSheet = lazy(() => import("./SearchSheet"));
const LazySkySheet = lazy(() => import("./SkySheet"));

export interface NavItemConfig {
  href: string;
  label: string;
  icon?: string;
}

interface SiteChromeProps {
  siteTitle: string;
  siteLogo?: string;
  navItems: NavItemConfig[];
  initialPath: string;
}

interface BgmMenuSnapshot {
  playing: boolean;
  title: string;
  artist: string;
  coverCss: string;
}

const DEFAULT_BGM_SNAP: BgmMenuSnapshot = {
  playing: false,
  title: "",
  artist: "",
  coverCss: "linear-gradient(135deg, #8ec5fc 0%, #e0c3fc 100%)",
};

const glyph = (d: string) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
);

const ICONS: Record<string, string> = {
  home: "M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z",
  projects: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  posts: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6",
  tools: "M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z",
  about: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  archive: "M12 8v4l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  tags: "M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82zM7 7h.01",
  link: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
  search: "M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zm5-2 4 4",
  translate: "M4 5h7M7.5 3v2M5.5 5c.5 3.2 2.2 5.8 5 7.2M9.5 5c-.6 2.8-2.3 5.2-5.5 7M13 19l3.5-9 3.5 9M14.2 16h4.6",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  close: "M6 6l12 12M18 6 6 18",
  cloudBrand: "M17.5 18.5H7.2a4.2 4.2 0 0 1-.4-8.38A5.6 5.6 0 0 1 17.7 8.8a3.85 3.85 0 0 1-.2 9.7Z",
};

function iconKeyForItem(item: NavItemConfig): string {
  if (item.icon && item.icon !== "auto" && ICONS[item.icon]) return item.icon;
  const href = item.href || "/";
  if (href === "/") return "home";
  if (href.startsWith("/projects")) return "projects";
  if (href.startsWith("/posts")) return "posts";
  if (href.startsWith("/tools")) return "tools";
  if (href.startsWith("/about")) return "about";
  if (href.startsWith("/archive")) return "archive";
  if (href.startsWith("/tags") || href.startsWith("/categories")) return "tags";
  if (/^https?:\/\//i.test(href)) return "link";
  return "posts";
}

/** 根据当前 URL 路径归一化匹配主导航项的 href 值 */
export function resolveActiveNavHref(pathname: string, navItems: NavItemConfig[]): string {
  const clean = pathname.replace(/\/$/, "") || "/";
  if (clean === "/") {
    return navItems.find((i) => i.href === "/")?.href || navItems[0]?.href || "/";
  }
  const sorted = [...navItems]
    .filter((i) => i.href && i.href !== "/" && !/^https?:\/\//i.test(i.href))
    .sort((a, b) => b.href.length - a.href.length);
  for (const item of sorted) {
    const base = item.href.replace(/\/$/, "");
    if (clean === base || clean.startsWith(`${base}/`)) {
      return item.href;
    }
  }
  if (
    clean.startsWith("/posts") ||
    clean.startsWith("/archive") ||
    clean.startsWith("/tags") ||
    clean.startsWith("/categories")
  ) {
    const postNav = navItems.find((i) => i.href === "/posts");
    if (postNav) return postNav.href;
  }
  if (clean.startsWith("/tools") || clean === "/ip") {
    const toolNav = navItems.find((i) => i.href === "/tools");
    if (toolNav) return toolNav.href;
  }
  return navItems[0]?.href || "/";
}

const rollEase = (t: number) => 1 - Math.pow(1 - t, 3.2);

interface RollableTabBarProps {
  items: { value: string; label: string; icon: string }[];
  value: string;
  minimized: boolean;
  onMinimizedChange: (m: boolean) => void;
  onSelect: (value: string) => void;
  duration?: number;
}

/**
 * 手机端底部 Glisse TabBar（带 520ms JS 逐帧“卷铺盖”收起/展开动画）
 */
function RollableTabBar({
  items,
  value,
  minimized,
  onMinimizedChange,
  onSelect,
  duration = 520,
}: RollableTabBarProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const animRef = useRef({ p: 0, raf: 0 });

  const offsetIn = useCallback((node: HTMLElement, bar: HTMLElement) => {
    let x = 0;
    let n: HTMLElement | null = node;
    while (n && n !== bar) {
      x += n.offsetLeft;
      n = n.offsetParent as HTMLElement | null;
    }
    if (n !== bar) {
      x = node.getBoundingClientRect().left - bar.getBoundingClientRect().left;
    }
    return x;
  }, []);

  const applyRoll = useCallback(
    (p: number) => {
      const b = boxRef.current;
      if (!b) return;
      const bar = b.querySelector(".lg-tab-bar") as HTMLElement | null;
      if (!bar) return;
      const tabs = Array.from(bar.querySelectorAll(".lg-tab")) as HTMLElement[];
      const copies = Array.from(bar.querySelectorAll(".lg-tab-lensed .lg-tab-copy")) as HTMLElement[];
      const si = Math.max(0, tabs.findIndex((t) => t.hasAttribute("data-selected")));
      const sel = tabs[si];
      if (!sel) return;

      const inset = parseFloat(getComputedStyle(bar).paddingLeft) || 4;
      const full = bar.offsetWidth;
      const w = sel.offsetWidth + 2 * inset;
      const e = rollEase(p);
      const edge = full + (w - full) * e;
      const rollL = edge - w;

      if (p < 1) bar.setAttribute("data-lg-extent", "");
      else bar.removeAttribute("data-lg-extent");

      const glass = bar.querySelector(".lg-tab-bar-glass") as HTMLElement | null;
      if (glass) {
        glass.style.right = p <= 0 ? "" : "auto";
        glass.style.width = p <= 0 ? "" : `${edge}px`;
      }

      const selX = offsetIn(sel, bar) - inset;
      const dx = p <= 0 ? 0 : Math.min(0, rollL - selX);
      const ride = dx ? `${dx}px 0` : "";
      sel.style.translate = ride;
      if (copies[si]) copies[si].style.translate = ride;
      bar.querySelectorAll<HTMLElement>(".lg-tab-tint, .lg-tab-lens").forEach((n) => {
        n.style.translate = ride;
      });

      tabs.forEach((t, i) => {
        if (i === si) {
          t.style.clipPath = "";
          if (copies[i]) copies[i].style.clipPath = "";
          t.style.visibility = "";
          return;
        }
        t.style.translate = "";
        if (copies[i]) copies[i].style.translate = "";
        let cp = "";
        if (p > 0) {
          const L = offsetIn(t, bar);
          const W = t.offsetWidth;
          const cut = Math.max(0, Math.min(W, L + W - rollL));
          cp = cut >= W ? "inset(0 100% 0 0)" : cut > 0 ? `inset(-20px ${cut}px -20px -20px)` : "";
        }
        t.style.clipPath = cp;
        if (copies[i]) copies[i].style.clipPath = cp;
        t.style.visibility = cp === "inset(0 100% 0 0)" ? "hidden" : "";
      });
    },
    [offsetIn],
  );

  useEffect(() => {
    const S = animRef.current;
    cancelAnimationFrame(S.raf);
    const to = minimized ? 1 : 0;
    const reduce = window.matchMedia?.("(forced-colors: active)").matches;
    const from = S.p;
    if (reduce || from === to) {
      S.p = to;
      applyRoll(to);
      return;
    }
    const t0 = performance.now();
    const dur = duration * Math.abs(to - from);
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / dur);
      S.p = from + (to - from) * k;
      applyRoll(S.p);
      if (k < 1) S.raf = requestAnimationFrame(step);
    };
    S.raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(S.raf);
  }, [minimized, duration, applyRoll]);

  useLayoutEffect(() => {
    applyRoll(animRef.current.p);
    const r = requestAnimationFrame(() => applyRoll(animRef.current.p));
    return () => cancelAnimationFrame(r);
  }, [value, applyRoll]);

  useEffect(() => {
    const onResize = () => applyRoll(animRef.current.p);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [applyRoll]);

  const tabItems = items.map((i) => ({
    value: i.value,
    label: i.label,
    icon: glyph(ICONS[i.icon] || ICONS.posts),
  }));

  return (
    <div
      ref={boxRef}
      className="yk-tb"
      data-min={minimized ? "" : undefined}
      onPointerDownCapture={(e) => {
        if (minimized) {
          e.stopPropagation();
        }
      }}
      onClickCapture={(e) => {
        if (minimized) {
          e.stopPropagation();
          e.preventDefault();
          onMinimizedChange(false);
        }
      }}
    >
      <TabBar
        aria-label="主导航"
        data-lg-extent={!minimized ? "" : undefined}
        value={value}
        items={tabItems}
        onValueChange={(nv) => onSelect(nv)}
      />
    </div>
  );
}

function skyModeLabel(mode: string, lang: "zh" | "en"): string {
  if (lang === "en") {
    if (mode === "noon") return "Noon";
    if (mode === "midnight") return "Night";
    if (mode === "custom") return "Custom";
    return "Live";
  }
  if (mode === "noon") return "正午";
  if (mode === "midnight") return "月夜";
  if (mode === "custom") return "自定";
  return "实时";
}

export default function SiteChrome({ siteTitle, navItems, initialPath }: SiteChromeProps) {
  const [lang, , toggleLang] = useSiteLang();
  const [activeHref, setActiveHref] = useState(() => resolveActiveNavHref(initialPath, navItems));
  const [isPhone, setIsPhone] = useState<boolean | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [isNight, setIsNight] = useState(false);
  const [skyMode, setSkyMode] = useState("auto");
  const [moreOpen, setMoreOpen] = useState(false);
  const [bgmSnap, setBgmSnap] = useState<BgmMenuSnapshot>(DEFAULT_BGM_SNAP);
  const [edgeMask, setEdgeMask] = useState<{ top: boolean; bottom: boolean }>({
    top: false,
    bottom: true,
  });
  const [searchBooted, setSearchBooted] = useState(false);
  const [skyBooted, setSkyBooted] = useState(false);

  const toolbarBoxRef = useRef<HTMLDivElement>(null);
  const moreHostRef = useRef<HTMLDivElement>(null);
  const minRef = useRef(false);
  const scrollCtrlRef = useRef({
    holding: false,
    holdUntil: 0,
    holdTimer: 0,
    lastY: 0,
    acc: 0,
    ticking: false,
  });

  const updateMinimized = useCallback((next: boolean) => {
    if (minRef.current === next) return;
    minRef.current = next;
    setMinimized(next);
    if (next) setMoreOpen(false);
  }, []);

  const holdScrollCollapse = useCallback((ms = 1200) => {
    const sc = scrollCtrlRef.current;
    sc.holding = true;
    sc.holdUntil = Math.max(sc.holdUntil, performance.now() + ms);
    window.clearTimeout(sc.holdTimer);
    const release = () => {
      const left = sc.holdUntil - performance.now();
      if (left > 0) {
        sc.holdTimer = window.setTimeout(release, left);
        return;
      }
      sc.holding = false;
      const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      sc.lastY = Math.min(Math.max(window.scrollY, 0), maxY);
      sc.acc = 0;
    };
    sc.holdTimer = window.setTimeout(release, Math.max(0, sc.holdUntil - performance.now()));
  }, []);

  // 同步视口断点（<768px 为手机底部 TabBar + 右上收纳菜单，≥768px 为桌面顶部 Toolbar）
  useLayoutEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const syncBreakpoint = () => {
      const phone = mq.matches;
      setIsPhone(phone);
      if (!phone) {
        updateMinimized(false);
        setMoreOpen(false);
      }
    };
    syncBreakpoint();
    mq.addEventListener("change", syncBreakpoint);
    return () => mq.removeEventListener("change", syncBreakpoint);
  }, [updateMinimized]);

  // 同步当值光源天体（sun / moon）与天色模式标签（加相等性短路，杜绝拖动天色滑块期间每帧触发整条顶栏 React 重渲染）
  useEffect(() => {
    const syncSky = () => {
      const root = document.documentElement;
      const duty = root.dataset.skyDuty;
      const nextNight = duty ? duty === "moon" : root.dataset.ink === "light";
      const nextMode = (window as any).__sky?.state?.()?.mode || root.dataset.skyMode || "auto";
      setIsNight((prev) => (prev === nextNight ? prev : nextNight));
      setSkyMode((prev) => (prev === nextMode ? prev : nextMode));
    };
    syncSky();
    window.addEventListener("inkchange", syncSky);
    window.addEventListener("skychange", syncSky);
    document.addEventListener("astro:page-load", syncSky);
    return () => {
      window.removeEventListener("inkchange", syncSky);
      window.removeEventListener("skychange", syncSky);
      document.removeEventListener("astro:page-load", syncSky);
    };
  }, []);

  // 同步后台播放器状态供手机端右上菜单展示（加严格值相等性短路，杜绝播放期间高频触发顶栏 React 重渲染）
  useEffect(() => {
    const syncBgm = () => {
      const api = (window as any).__bgm;
      const s = api?.getSnapshot?.();
      if (!s) return;
      const nextPlaying = Boolean(s.playing);
      const nextTitle = String(s.header?.title || "");
      const nextArtist = String(s.header?.artist || "");
      const nextCover = String(s.header?.coverCss || DEFAULT_BGM_SNAP.coverCss);
      setBgmSnap((prev) =>
        prev.playing === nextPlaying &&
        prev.title === nextTitle &&
        prev.artist === nextArtist &&
        prev.coverCss === nextCover
          ? prev
          : {
              playing: nextPlaying,
              title: nextTitle,
              artist: nextArtist,
              coverCss: nextCover,
            },
      );
    };
    syncBgm();
    window.addEventListener("bgmchange", syncBgm);
    document.addEventListener("astro:page-load", syncBgm);
    return () => {
      window.removeEventListener("bgmchange", syncBgm);
      document.removeEventListener("astro:page-load", syncBgm);
    };
  }, []);

  // 首屏零抽屉水合负担：捕获首次搜索 / 天光触发信号后再按需加载对应抽屉
  useEffect(() => {
    if (searchBooted) return;
    const bootSearch = () => setSearchBooted(true);
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        bootSearch();
      }
    };
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.("[data-search-open]")) {
        e.preventDefault();
        bootSearch();
      }
    };
    const checkAuto = () => {
      if (document.querySelector("[data-open-search]")) bootSearch();
    };
    checkAuto();
    window.addEventListener("yk:open-search", bootSearch);
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onDocClick);
    document.addEventListener("astro:page-load", checkAuto);
    return () => {
      window.removeEventListener("yk:open-search", bootSearch);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("astro:page-load", checkAuto);
    };
  }, [searchBooted]);

  useEffect(() => {
    if (skyBooted) return;
    const bootSky = () => setSkyBooted(true);
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.("[data-sky-open]")) {
        e.preventDefault();
        bootSky();
      }
    };
    const onDocKey = (e: KeyboardEvent) => {
      const target = e.target as Element | null;
      if ((e.key === "Enter" || e.key === " ") && target?.closest?.("[data-sky-open]")) {
        e.preventDefault();
        bootSky();
      }
    };
    window.addEventListener("yk:toggle-sky", bootSky);
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onDocKey);
    return () => {
      window.removeEventListener("yk:toggle-sky", bootSky);
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onDocKey);
    };
  }, [skyBooted]);

  // 空闲期预热主导航板块 HTML 缓存，实现点击切换不同板块 0ms 秒开
  useEffect(() => {
    const conn = (navigator as any).connection;
    if (conn?.saveData) return;
    const run = () => {
      for (const item of navItems) {
        if (item.href && item.href.startsWith("/") && item.href !== window.location.pathname) {
          try {
            prefetch(item.href);
          } catch {
            /* 忽略本地开发或重复预取异常 */
          }
        }
      }
    };
    if ("requestIdleCallback" in window) {
      const id = (window as any).requestIdleCallback(run, { timeout: 1800 });
      return () => (window as any).cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(run, 800);
    return () => window.clearTimeout(timer);
  }, [navItems]);

  // 点击外部或按 Escape 收起手机端展开菜单
  useEffect(() => {
    if (!moreOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const host = moreHostRef.current;
      if (host && !host.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [moreOpen]);

  // 监听 Astro 页面切换与浏览器历史导航
  useEffect(() => {
    const syncRoute = () => {
      const next = resolveActiveNavHref(window.location.pathname, navItems);
      setActiveHref(next);
      setMoreOpen(false);
      holdScrollCollapse(800);
      updateMinimized(false);
    };
    document.addEventListener("astro:page-load", syncRoute);
    window.addEventListener("popstate", syncRoute);
    return () => {
      document.removeEventListener("astro:page-load", syncRoute);
      window.removeEventListener("popstate", syncRoute);
    };
  }, [navItems, holdScrollCollapse, updateMinimized]);

  // 同步视口上下边缘渐进模糊遮罩显隐，并驱动手机端向下阅读自动收起导航
  useEffect(() => {
    const sc = scrollCtrlRef.current;
    const maxY = () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

    const syncEdges = (y: number, mY: number) => {
      const nextTop = y > 10;
      const nextBottom = mY > 12 && y < mY - 12;
      setEdgeMask((prev) =>
        prev.top === nextTop && prev.bottom === nextBottom
          ? prev
          : { top: nextTop, bottom: nextBottom },
      );
    };

    const initMax = maxY();
    const initY = Math.min(Math.max(window.scrollY, 0), initMax);
    sc.lastY = initY;
    sc.acc = 0;
    syncEdges(initY, initMax);

    const handleFrame = () => {
      sc.ticking = false;
      const mY = maxY();
      const y = Math.min(Math.max(window.scrollY, 0), mY);
      syncEdges(y, mY);
      if (!isPhone) {
        sc.lastY = y;
        sc.acc = 0;
        return;
      }
      if (sc.holding) {
        sc.lastY = y;
        sc.acc = 0;
        updateMinimized(false);
        return;
      }
      const dy = y - sc.lastY;
      sc.lastY = y;
      if (y < 60) {
        sc.acc = 0;
        updateMinimized(false);
        return;
      }
      if (dy === 0) return;
      if (dy > 0 !== sc.acc > 0) sc.acc = 0;
      sc.acc += dy;
      if (sc.acc > 24) updateMinimized(true);
      else if (sc.acc < -12) updateMinimized(false);
    };

    const onScroll = () => {
      if (sc.holding) {
        holdScrollCollapse(240);
      }
      if (!sc.ticking) {
        sc.ticking = true;
        requestAnimationFrame(handleFrame);
      }
    };

    const onLayoutChange = () => {
      const mY = maxY();
      const y = Math.min(Math.max(window.scrollY, 0), mY);
      syncEdges(y, mY);
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onLayoutChange, { passive: true });
    document.addEventListener("astro:page-load", onLayoutChange);

    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onLayoutChange);
      document.removeEventListener("astro:page-load", onLayoutChange);
      window.clearTimeout(sc.holdTimer);
    };
  }, [isPhone, holdScrollCollapse, updateMinimized]);

  const navigateTo = useCallback(
    (targetHref: string) => {
      if (/^https?:\/\//i.test(targetHref)) {
        window.open(targetHref, "_blank", "noopener,noreferrer");
        return;
      }
      setActiveHref(targetHref);
      setMoreOpen(false);
      holdScrollCollapse(1200);
      updateMinimized(false);

      const curClean = window.location.pathname.replace(/\/$/, "") || "/";
      const targetClean = targetHref.replace(/\/$/, "") || "/";
      if (curClean === targetClean) {
        const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
        return;
      }

      try {
        navigate(targetHref);
      } catch {
        window.location.href = targetHref;
      }
    },
    [holdScrollCollapse, updateMinimized],
  );

  const openSearch = useCallback(() => {
    setMoreOpen(false);
    if (!searchBooted) {
      setSearchBooted(true);
      return;
    }
    window.dispatchEvent(new CustomEvent("yk:open-search"));
  }, [searchBooted]);

  const openSkyMenu = useCallback(() => {
    setMoreOpen(false);
    if (!skyBooted) {
      setSkyBooted(true);
      return;
    }
    const anchor = toolbarBoxRef.current?.querySelector(".lg-toolbar") || null;
    window.dispatchEvent(new CustomEvent("yk:toggle-sky", { detail: { anchor } }));
  }, [skyBooted]);

  const goToMusicPage = useCallback(() => {
    setMoreOpen(false);
    navigateTo("/tools/music");
  }, [navigateTo]);

  const toggleMusicPlay = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    (window as any).__bgm?.togglePlay?.();
  }, []);

  const mappedItems = navItems.map((n) => ({
    value: n.href,
    label: translateTerm(n.label, lang),
    icon: iconKeyForItem(n),
  }));

  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--yk-m-tabs", String(mappedItems.length || 5));
  }, [mappedItems.length]);

  const hasTrackTitle = bgmSnap.title && bgmSnap.title !== "未选择曲目";
  const musicPrimaryText = hasTrackTitle
    ? bgmSnap.title
    : lang === "en"
      ? "Background Music"
      : "背景音乐";
  const musicSubText = bgmSnap.playing
    ? lang === "en"
      ? "Playing · Tap for Listening Room"
      : "正在播放 · 点此前往在线音乐"
    : lang === "en"
      ? "Tap to open Listening Room"
      : "点此前往在线音乐";

  return (
    <>
      {/* 视口上下边缘单层高效渐进模糊与实时天色柔化过渡带（防止滚动时正文与悬浮导航栏重叠打架） */}
      <div
        className="yk-edge-guard yk-edge-guard--top"
        data-active={edgeMask.top ? "1" : undefined}
        aria-hidden="true"
      >
        <i className="yk-edge-blur" />
        <span className="yk-edge-wash" />
      </div>
      <div
        className="yk-edge-guard yk-edge-guard--bottom"
        data-active={edgeMask.bottom ? "1" : undefined}
        aria-hidden="true"
      >
        <i className="yk-edge-blur" />
        <span className="yk-edge-wash" />
      </div>

      {/* 桌面端（≥768px）：顶部 Glisse Toolbar */}
      {isPhone === false && (
        <div className="yk-toolbar-host" ref={toolbarBoxRef}>
          <Toolbar
            aria-label="站点导航"
            items={[
              <Glass
                key="brand"
                variant="clear"
                interactive
                className="yk-toolbar-brand-glass"
              >
                <button
                  type="button"
                  className="yk-toolbar-brand"
                  onClick={() => navigateTo("/")}
                >
                  <span className="yk-toolbar-cloud" aria-hidden="true">
                    {glyph(ICONS.cloudBrand)}
                  </span>
                  <span>{siteTitle}</span>
                </button>
              </Glass>,
              "spacer",
              <TabBar
                key="nav-tabs"
                aria-label="页面"
                value={activeHref}
                items={mappedItems.map((i) => ({
                  value: i.value,
                  label: i.label,
                  icon: glyph(ICONS[i.icon] || ICONS.posts),
                }))}
                onValueChange={navigateTo}
              />,
              "spacer",
              [
                {
                  label: lang === "en" ? "Search (⌘K)" : "搜索 (⌘K)",
                  icon: glyph(ICONS.search),
                  onSelect: openSearch,
                },
                {
                  label: lang === "en" ? "切换到中文" : "Switch to English",
                  icon: <span className="yk-lang-glyph">{glyph(ICONS.translate)}</span>,
                  onSelect: toggleLang,
                },
                {
                  label: lang === "en" ? "Sky & Theme" : "切换天色",
                  icon: glyph(isNight ? ICONS.moon : ICONS.sun),
                  onSelect: openSkyMenu,
                },
              ],
            ]}
          />
        </div>
      )}

      {/* 手机端（<768px）：底部仅保留五项导航 + 搜索圆钮；音乐/语言/天色收纳进右上角可展开液态玻璃菜单 */}
      {isPhone === true && (
        <>
          <div
            ref={moreHostRef}
            className="yk-more-host"
            data-open={moreOpen ? "1" : undefined}
            data-hidden={minimized && !moreOpen ? "1" : undefined}
          >
            <button
              type="button"
              className="yk-more-fab"
              aria-label={
                moreOpen
                  ? lang === "en"
                    ? "Close quick controls"
                    : "收起快捷控制菜单"
                  : lang === "en"
                    ? "Music, language & theme"
                    : "音乐、语言与天色菜单"
              }
              aria-expanded={moreOpen}
              aria-haspopup="menu"
              onClick={(e) => {
                e.currentTarget.blur();
                setMoreOpen((o) => !o);
              }}
            >
              <Glass variant="clear" interactive style={{ width: "100%", height: "100%", borderRadius: "50%" }}>
                <span className="yk-more-fab__icon">
                  {moreOpen ? (
                    glyph(ICONS.close)
                  ) : bgmSnap.playing ? (
                    <span className="yk-more-eq" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <circle cx="5.5" cy="12" r="1.75" />
                      <circle cx="12" cy="12" r="1.75" />
                      <circle cx="18.5" cy="12" r="1.75" />
                    </svg>
                  )}
                </span>
              </Glass>
            </button>

            <Glass
              variant="clear"
              className="yk-more-popover"
              role="menu"
              aria-hidden={!moreOpen}
            >
              {/* 1. 音乐控制双触控行：左区跳转在线音乐页面，右圆钮一键播放/暂停 */}
              <div className="yk-menu-music-row">
                <button
                  type="button"
                  role="menuitem"
                  className="yk-menu-music-main"
                  tabIndex={moreOpen ? 0 : -1}
                  onClick={goToMusicPage}
                >
                  <span
                    className={`yk-menu-disc ${bgmSnap.playing ? "is-playing" : ""}`}
                    style={{ backgroundImage: bgmSnap.coverCss }}
                    aria-hidden="true"
                  >
                    <span className="yk-menu-disc-hole" />
                  </span>
                  <span className="yk-menu-copy">
                    <strong className="yk-menu-title">{musicPrimaryText}</strong>
                    <span className="yk-menu-sub">{musicSubText}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="yk-menu-play-btn"
                  tabIndex={moreOpen ? 0 : -1}
                  aria-label={
                    bgmSnap.playing
                      ? lang === "en"
                        ? "Pause music"
                        : "暂停音乐"
                      : lang === "en"
                        ? "Play music"
                        : "播放音乐"
                  }
                  onClick={toggleMusicPlay}
                >
                  {bgmSnap.playing ? (
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
                      <rect x="6.5" y="5" width="3.8" height="14" rx="1.2" />
                      <rect x="13.7" y="5" width="3.8" height="14" rx="1.2" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
                      <path d="M8 5.5v13l10.5-6.5L8 5.5z" />
                    </svg>
                  )}
                </button>
              </div>

              <div className="yk-menu-sep" aria-hidden="true" />

              {/* 2. 语言一键切换行 */}
              <button
                type="button"
                role="menuitem"
                className="yk-menu-row"
                tabIndex={moreOpen ? 0 : -1}
                onClick={() => toggleLang()}
              >
                <span className="yk-menu-ico yk-lang-glyph">{glyph(ICONS.translate)}</span>
                <span className="yk-menu-label">{lang === "en" ? "Language" : "界面与文章语言"}</span>
                <span className="yk-menu-pill" aria-hidden="true">
                  <em className={lang === "zh" ? "is-on" : ""}>中</em>
                  <i>/</i>
                  <em className={lang === "en" ? "is-on" : ""}>EN</em>
                </span>
              </button>

              {/* 3. 天色与明暗主题行 */}
              <button
                type="button"
                role="menuitem"
                className="yk-menu-row"
                tabIndex={moreOpen ? 0 : -1}
                onClick={openSkyMenu}
              >
                <span className="yk-menu-ico">{glyph(isNight ? ICONS.moon : ICONS.sun)}</span>
                <span className="yk-menu-label">{lang === "en" ? "Sky & Theme" : "天色与主题"}</span>
                <span className="yk-menu-value">
                  {skyModeLabel(skyMode, lang)}
                  <i aria-hidden="true">›</i>
                </span>
              </button>
            </Glass>
          </div>

          <div className="yk-tabbar-host">
            <RollableTabBar
              items={mappedItems}
              value={activeHref}
              minimized={minimized}
              onMinimizedChange={updateMinimized}
              onSelect={navigateTo}
            />
          </div>

          <div
            className="yk-search-fab"
            role="button"
            tabIndex={0}
            aria-label={lang === "en" ? "Search posts & projects" : "搜索文章与项目"}
            onClick={(e) => {
              e.currentTarget.blur();
              openSearch();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                openSearch();
              }
            }}
          >
            <Glass variant="clear" interactive style={{ width: "100%", height: "100%", borderRadius: "50%" }}>
              <span className="yk-search-fab__icon">{glyph(ICONS.search)}</span>
            </Glass>
          </div>
        </>
      )}

      {/* 搜索与天色 Glisse Sheet 抽屉（首屏零水合负担，首次唤起时按需异步挂载） */}
      <Suspense fallback={null}>
        {searchBooted && <LazySearchSheet initialOpen />}
        {skyBooted && <LazySkySheet initialOpen />}
      </Suspense>
    </>
  );
}
