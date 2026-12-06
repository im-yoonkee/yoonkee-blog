import "glisse/styles.css";
import { Glass, SegmentedControl, TabBar, Toolbar } from "glisse";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import MusicSheet from "./MusicSheet";
import SearchSheet from "./SearchSheet";
import SkySheet from "./SkySheet";
import { translateTerm, useSiteLang } from "../lib/i18n";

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
  // 优先匹配已配置的自定义导航路径（支持子路由最长前缀匹配）
  const sorted = [...navItems]
    .filter((i) => i.href && i.href !== "/" && !/^https?:\/\//i.test(i.href))
    .sort((a, b) => b.href.length - a.href.length);
  for (const item of sorted) {
    const base = item.href.replace(/\/$/, "");
    if (clean === base || clean.startsWith(`${base}/`)) {
      return item.href;
    }
  }
  // 文章衍生路由与工具衍生路由兜底归属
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

// iOS 风格低回弹收拢缓动曲线（起手敏捷，末端柔顺落定）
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
 * 手机端底部 Glisse TabBar（带 520ms JS 逐帧“卷铺盖”收起/展开动画）：
 * - 玻璃右边缘往左扫，经过的非选中标签被 clip-path 裁切进卷筒；
 * - 当前选中标签被卷筒拾起一路带到最左侧；
 * - 使用 offsetLeft 循环测量避免受 transform 干扰，并在每次重绘时清空非选中项残留位移防止图标重叠。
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
        // 清理曾被选中过的旧标签残留位移，杜绝选中项变化后图标叠在一起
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

  // 选中项在收起或展开态发生变化时立即重新测量并校准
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
          // 仅阻断向子级 Glisse TabBar 传播，切勿调用 preventDefault()，否则 iOS WebKit 会取消触屏 tap 的合成 click 事件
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
        value={value}
        items={tabItems}
        onValueChange={(nv) => onSelect(nv)}
      />
    </div>
  );
}

export default function SiteChrome({ siteTitle, siteLogo, navItems, initialPath }: SiteChromeProps) {
  const [lang, , toggleLang] = useSiteLang();
  const [activeHref, setActiveHref] = useState(() => resolveActiveNavHref(initialPath, navItems));
  const [isPhone, setIsPhone] = useState<boolean | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [isNight, setIsNight] = useState(false);

  const toolbarBoxRef = useRef<HTMLDivElement>(null);
  // 单一真实状态镜像供同步滚动监听读取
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
  }, []);

  // 程序化滚动保护期：只允许延长，绝不允许被后续较短时间截断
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

  // 同步视口断点（<768px 为手机底部 TabBar，≥768px 为桌面顶部 Toolbar）
  useLayoutEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const syncBreakpoint = () => {
      const phone = mq.matches;
      setIsPhone(phone);
      if (!phone) updateMinimized(false);
    };
    syncBreakpoint();
    mq.addEventListener("change", syncBreakpoint);
    return () => mq.removeEventListener("change", syncBreakpoint);
  }, [updateMinimized]);

  // 同步天色深浅图标状态
  useEffect(() => {
    const syncSky = () => {
      const root = document.documentElement;
      setIsNight(root.dataset.ink === "light" || root.dataset.theme === "dark");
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

  // 监听 Astro 页面切换与浏览器历史导航，同步当前选中项并展开栏体
  useEffect(() => {
    const syncRoute = () => {
      const next = resolveActiveNavHref(window.location.pathname, navItems);
      setActiveHref(next);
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

  // 手机端滚动监听：仅在用户真实向下累计滚动 >24px 时收起；上滑 >12px 或距顶部 <60px 展开；忽略 iOS 回弹
  useEffect(() => {
    const sc = scrollCtrlRef.current;
    const maxY = () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    sc.lastY = Math.min(Math.max(window.scrollY, 0), maxY());
    sc.acc = 0;

    const handleFrame = () => {
      sc.ticking = false;
      const y = Math.min(Math.max(window.scrollY, 0), maxY());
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

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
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
      holdScrollCollapse(1200);
      updateMinimized(false);

      const curClean = window.location.pathname.replace(/\/$/, "") || "/";
      const targetClean = targetHref.replace(/\/$/, "") || "/";
      if (curClean === targetClean) {
        const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
        return;
      }

      import("astro:transitions/client")
        .then((mod) => mod.navigate(targetHref))
        .catch(() => {
          window.location.href = targetHref;
        });
    },
    [holdScrollCollapse, updateMinimized],
  );

  const openSearch = useCallback(() => {
    window.dispatchEvent(new CustomEvent("yk:open-search"));
  }, []);

  const openSkyMenu = useCallback(() => {
    const anchor = toolbarBoxRef.current?.querySelector(".lg-toolbar") || null;
    window.dispatchEvent(new CustomEvent("yk:toggle-sky", { detail: { anchor } }));
  }, []);

  const mappedItems = navItems.map((n) => ({
    value: n.href,
    label: translateTerm(n.label, lang),
    icon: iconKeyForItem(n),
  }));

  // 同步手机端主导航数量至根 CSS 变量，使上方音乐圆珠与底部胶囊中轴线在任意导航个数下严格重合
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--yk-m-tabs", String(mappedItems.length || 5));
  }, [mappedItems.length]);

  return (
    <>
      {/* 顶部与底部滚动边缘柔化过渡带（桌面仅顶部，手机端仅底部） */}
      <div className="yk-edge yk-edge--top" aria-hidden="true" />
      <div className="yk-wash yk-wash--top" aria-hidden="true" />
      <div className="yk-edge yk-edge--bottom" aria-hidden="true" />
      <div className="yk-wash yk-wash--bottom" aria-hidden="true" />

      {/* 桌面端（≥768px）：顶部 Glisse Toolbar */}
      {isPhone === false && (
        <div className="yk-toolbar-host" ref={toolbarBoxRef}>
          <Toolbar
            aria-label="站点导航"
            items={[
              <button
                key="brand"
                type="button"
                className="yk-toolbar-brand"
                onClick={() => navigateTo("/")}
              >
                {siteLogo && (
                  <img
                    src={siteLogo}
                    alt=""
                    width={26}
                    height={26}
                    className="yk-toolbar-logo"
                    decoding="async"
                  />
                )}
                <span>{siteTitle}</span>
              </button>,
              "spacer",
              <SegmentedControl
                key="nav-seg"
                aria-label="页面"
                value={activeHref}
                items={mappedItems.map((i) => ({ value: i.value, label: i.label }))}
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

      {/* 手机端（<768px）：底部卷铺盖 Glisse TabBar + 右下天色与搜索双层对称玻璃圆钮 */}
      {isPhone === true && (
        <>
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
            className="yk-lang-fab"
            role="button"
            tabIndex={0}
            aria-label={lang === "en" ? "切换到中文" : "Switch to English"}
            onClick={(e) => {
              e.currentTarget.blur();
              toggleLang();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                toggleLang();
              }
            }}
          >
            <Glass variant="regular" interactive style={{ width: "100%", height: "100%", borderRadius: "50%" }}>
              <span className="yk-lang-fab__icon">{glyph(ICONS.translate)}</span>
            </Glass>
          </div>

          <div
            className="yk-sky-fab"
            role="button"
            tabIndex={0}
            aria-label="切换天色"
            onClick={(e) => {
              e.currentTarget.blur();
              openSkyMenu();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                openSkyMenu();
              }
            }}
          >
            <Glass variant="regular" interactive style={{ width: "100%", height: "100%", borderRadius: "50%" }}>
              <span className="yk-sky-fab__icon">{glyph(isNight ? ICONS.moon : ICONS.sun)}</span>
            </Glass>
          </div>

          <div
            className="yk-search-fab"
            role="button"
            tabIndex={0}
            aria-label="搜索文章与项目"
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
            <Glass variant="regular" interactive style={{ width: "100%", height: "100%", borderRadius: "50%" }}>
              <span className="yk-search-fab__icon">{glyph(ICONS.search)}</span>
            </Glass>
          </div>
        </>
      )}

      {/* 搜索、天色与背景音乐 Glisse Sheet 抽屉 */}
      <SearchSheet />
      <SkySheet />
      <MusicSheet />
    </>
  );
}
