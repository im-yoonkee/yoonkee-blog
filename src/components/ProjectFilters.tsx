import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { translateTerm, useSiteLang } from "../lib/i18n";

export interface FilterOption {
  id: string;
  label: string;
  count: number;
}

interface ProjectFiltersProps {
  items: FilterOption[];
}

const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

/** 项目页极简策展流光索引（方案 C）：
 *  - 默认自动隐藏数量为 0 的空分类（后台新增对应类别项目后自动浮现）；
 *  - 零外框干扰，采用防抖字重锁定排版 + 右上角等宽微上标计数 + 底部 2.2px 微棱镜弹性流光游标。 */
export default function ProjectFilters({ items }: ProjectFiltersProps) {
  const [lang] = useSiteLang();
  const [active, setActive] = useState("all");
  const barRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLSpanElement>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const prevLeftRef = useRef<number | null>(null);
  const stretchTimerRef = useRef<number>(0);
  const hasInteractedRef = useRef(false);

  const visibleItems = useMemo(
    () => items.filter((item) => item.id === "all" || item.count > 0),
    [items],
  );

  useEffect(() => {
    if (!visibleItems.some((item) => item.id === active)) {
      setActive("all");
    }
  }, [visibleItems, active]);

  // 同步控制下方项目卡片显隐，并在用户点击切换分类时赋予极轻盈的合成层策展淡入反馈
  useEffect(() => {
    const cards = document.querySelectorAll<HTMLElement>("[data-project]");
    cards.forEach((card) => {
      const show = active === "all" || card.dataset.category === active;
      card.classList.toggle("is-out", !show);
      if (!show) {
        card.setAttribute("hidden", "");
        card.classList.remove("is-filter-enter");
      } else {
        card.removeAttribute("hidden");
        if (hasInteractedRef.current) {
          card.classList.remove("is-filter-enter");
          // 仅重置单个合成层动画类名，不阻塞主线程
          void card.offsetWidth;
          card.classList.add("is-filter-enter");
        }
      }
    });
  }, [active]);

  // 测量当前选中标签几何并驱动底部微棱镜流光游标弹性滑行
  const syncInkBar = useCallback(
    (animateStretch = false) => {
      const btn = tabRefs.current[active];
      const ink = inkRef.current;
      const bar = barRef.current;
      if (!btn || !ink || !bar) return;

      const nextLeft = btn.offsetLeft;
      const nextWidth = btn.offsetWidth;
      if (nextWidth <= 0) return;

      window.clearTimeout(stretchTimerRef.current);

      if (!animateStretch) {
        ink.classList.remove("is-animated");
        ink.style.width = `${nextWidth.toFixed(1)}px`;
        ink.style.transform = `translate3d(${nextLeft.toFixed(1)}px, 0, 0)`;
        ink.style.opacity = "1";
        bar.dataset.inkReady = "1";
        prevLeftRef.current = nextLeft;
        return;
      }

      ink.classList.add("is-animated");
      if (prevLeftRef.current !== null && prevLeftRef.current !== nextLeft) {
        const travel = Math.abs(nextLeft - prevLeftRef.current);
        const extra = Math.min(18, travel * 0.16);
        const dir = nextLeft > prevLeftRef.current ? 1 : -1;
        ink.style.width = `${(nextWidth + extra).toFixed(1)}px`;
        ink.style.transform = `translate3d(${(nextLeft - (dir > 0 ? extra * 0.35 : extra * 0.65)).toFixed(1)}px, 0, 0)`;
        stretchTimerRef.current = window.setTimeout(() => {
          ink.style.width = `${nextWidth.toFixed(1)}px`;
          ink.style.transform = `translate3d(${nextLeft.toFixed(1)}px, 0, 0)`;
        }, 115);
      } else {
        ink.style.width = `${nextWidth.toFixed(1)}px`;
        ink.style.transform = `translate3d(${nextLeft.toFixed(1)}px, 0, 0)`;
      }

      ink.style.opacity = "1";
      bar.dataset.inkReady = "1";
      prevLeftRef.current = nextLeft;
    },
    [active],
  );

  useIsoLayoutEffect(() => {
    syncInkBar(hasInteractedRef.current);
  }, [syncInkBar, lang, visibleItems]);

  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const onResize = () => syncInkBar(false);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onResize) : null;
    ro?.observe(bar);
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      window.clearTimeout(stretchTimerRef.current);
      ro?.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [syncInkBar]);

  const selectTab = (id: string) => {
    if (id === active) return;
    hasInteractedRef.current = true;
    setActive(id);
  };

  return (
    <div className="yk-project-filters">
      <div
        ref={barRef}
        role="tablist"
        aria-label={lang === "en" ? "Filter by category" : "按类别筛选"}
        className="yk-editorial-tabs"
      >
        {visibleItems.map((item, idx) => {
          const isSelected = item.id === active;
          const displayLabel = translateTerm(item.label, lang);
          return (
            <button
              key={item.id}
              ref={(el) => {
                tabRefs.current[item.id] = el;
              }}
              type="button"
              role="tab"
              aria-selected={isSelected}
              tabIndex={isSelected ? 0 : -1}
              className={`yk-editorial-tab${isSelected ? " is-active" : ""}`}
              onClick={() => selectTab(item.id)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
                e.preventDefault();
                let nextIdx = idx;
                if (e.key === "ArrowRight") nextIdx = (idx + 1) % visibleItems.length;
                else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + visibleItems.length) % visibleItems.length;
                else if (e.key === "Home") nextIdx = 0;
                else if (e.key === "End") nextIdx = visibleItems.length - 1;
                const target = visibleItems[nextIdx];
                if (target) {
                  selectTab(target.id);
                  tabRefs.current[target.id]?.focus();
                }
              }}
            >
              <span className="yk-editorial-label" data-label={displayLabel}>
                <span>{displayLabel}</span>
              </span>
              <sup className="yk-editorial-sup">{item.count}</sup>
            </button>
          );
        })}
        <span ref={inkRef} className="yk-editorial-inkbar" aria-hidden="true" />
      </div>
    </div>
  );
}
