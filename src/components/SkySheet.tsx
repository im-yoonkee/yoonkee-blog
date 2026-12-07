import { Sheet } from "glisse";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSiteLang, type SiteLang } from "../lib/i18n";

interface SkyApi {
  state: () => { mode: string; minutes: number; orbit?: { duty?: "sun" | "moon" } };
  setMode: (mode: string) => void;
  setTime: (minutes: number, live?: boolean) => void;
  flushSave: () => void;
}

const sky = (): SkyApi | undefined =>
  typeof window !== "undefined" ? (window as any).__sky : undefined;

const SKY_MODES_ZH = [
  { value: "auto", label: "实时" },
  { value: "noon", label: "正午" },
  { value: "midnight", label: "月夜" },
  { value: "custom", label: "自定" },
] as const;

const SKY_MODES_EN = [
  { value: "auto", label: "Live" },
  { value: "noon", label: "Noon" },
  { value: "midnight", label: "Night" },
  { value: "custom", label: "Custom" },
] as const;

function parseClockParts(mins: number, lang: SiteLang): { clock: string; period: string; isSun: boolean } {
  const clean = ((Math.round(mins) % 1440) + 1440) % 1440;
  const engine = typeof window !== "undefined" ? (window as any).__SKY_ENGINE__ : undefined;
  const info = engine?.chrome?.(clean, lang);
  const isSun = clean >= 330 && clean < 1110;
  if (info) {
    return { clock: info.clock, period: info.period, isSun };
  }
  const hh = String(Math.floor(clean / 60)).padStart(2, "0");
  const mm = String(clean % 60).padStart(2, "0");
  return { clock: `${hh}:${mm}`, period: isSun ? "晴空" : "月光", isSun };
}

/** 天光预演与时间调节液态玻璃面板：iOS 26 光影控制中心美学 + 零 SVG 重建 120fps 水晶水滴时间轨。 */
export default function SkySheet({ initialOpen = false }: { initialOpen?: boolean }) {
  const [lang] = useSiteLang();
  const isEn = lang === "en";
  const [open, setOpen] = useState(initialOpen);
  const [scrubbing, setScrubbing] = useState(false);
  const sheetRef = useRef<HTMLDialogElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const trackRectRef = useRef<{ left: number; width: number } | null>(null);
  const dragIdRef = useRef<number | null>(null);
  const [state, setState] = useState<{ mode: string; minutes: number }>({
    mode: "auto",
    minutes: 720,
  });

  const syncFromEngine = useCallback(() => {
    const cur = sky()?.state?.();
    if (!cur) return;
    const nextMode = cur.mode || "auto";
    const nextMins = Math.round(cur.minutes ?? 720);
    setState((prev) =>
      prev.mode === nextMode && prev.minutes === nextMins ? prev : { mode: nextMode, minutes: nextMins },
    );
  }, []);

  useEffect(() => {
    syncFromEngine();
    const toggle = () => {
      syncFromEngine();
      setOpen((o) => !o);
    };
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.("[data-sky-open]")) {
        e.preventDefault();
        syncFromEngine();
        setOpen(true);
      }
    };
    const onDocKey = (e: KeyboardEvent) => {
      const target = e.target as Element | null;
      if ((e.key === "Enter" || e.key === " ") && target?.closest?.("[data-sky-open]")) {
        e.preventDefault();
        syncFromEngine();
        setOpen(true);
      }
    };
    const onBeforePrep = () => {
      if (sheetRef.current?.open) sheetRef.current.close();
    };
    window.addEventListener("yk:toggle-sky", toggle);
    window.addEventListener("skychange", syncFromEngine);
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onDocKey);
    document.addEventListener("astro:before-preparation", onBeforePrep);
    return () => {
      window.removeEventListener("yk:toggle-sky", toggle);
      window.removeEventListener("skychange", syncFromEngine);
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onDocKey);
      document.removeEventListener("astro:before-preparation", onBeforePrep);
    };
  }, [syncFromEngine]);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => {
      sheetRef.current?.focus({ preventScroll: true });
    });
  }, [open]);

  const measureTrackRect = useCallback(() => {
    const el = trackRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0) return null;
    const cached = { left: r.left, width: r.width };
    trackRectRef.current = cached;
    return cached;
  }, []);

  const applyPointerX = useCallback(
    (clientX: number, rectOverride?: { left: number; width: number } | null) => {
      const rect = rectOverride || trackRectRef.current || measureTrackRect();
      if (!rect || rect.width <= 24) return;
      // 圆珠半径 12px：按圆心有效行程 [left + 12, right - 12] 精确映射 00:00 ~ 23:59
      const usable = rect.width - 24;
      const ratio = Math.min(1, Math.max(0, (clientX - (rect.left + 12)) / usable));
      const mins = Math.min(1439, Math.max(0, Math.round(ratio * 1439)));
      setState((prev) => (prev.mode === "custom" && prev.minutes === mins ? prev : { mode: "custom", minutes: mins }));
      sky()?.setTime(mins, true);
    },
    [measureTrackRect],
  );

  const { clock, period, isSun } = parseClockParts(state.minutes, lang);
  const modes = isEn ? SKY_MODES_EN : SKY_MODES_ZH;
  const ratio = Math.min(1, Math.max(0, state.minutes / 1439));

  return (
    <Sheet
      ref={sheetRef}
      tabIndex={-1}
      handle={false}
      className="yk-sky-sheet"
      aria-label={isEn ? "Sky Light Studio" : "天光与日月光照"}
      open={open}
      onOpenChange={setOpen}
    >
      <div className="yk-sky-studio" data-lg-no-drag>
        {/* 1. 顶部天体时刻仪盘 + 轻透四档模式胶囊组 */}
        <div className="yk-sky-top">
          <div className="yk-sky-status">
            <span className={`yk-sky-orb-badge ${isSun ? "is-sun" : "is-moon"}`} aria-hidden="true">
              {isSun ? (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                  <circle cx="12" cy="12" r="4.2" fill="currentColor" fillOpacity="0.24" />
                  <path d="M12 2.5v2.3M12 19.2v2.3M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.3M19.2 12h2.3M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20.2 14.6A8.4 8.4 0 0 1 9.4 3.8a8.5 8.5 0 1 0 10.8 10.8Z" fill="currentColor" fillOpacity="0.20" />
                </svg>
              )}
            </span>
            <div className="yk-sky-clock-group">
              <strong className="yk-sky-clock">{clock}</strong>
              <span className="yk-sky-period-pill">{period}</span>
            </div>
          </div>

          <div className="yk-sky-modes" role="radiogroup" aria-label={isEn ? "Sky Mode" : "天光模式"}>
            {modes.map((m) => {
              const active = state.mode === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`yk-sky-mode-btn${active ? " is-active" : ""}`}
                  onClick={() => {
                    setState((prev) => ({ ...prev, mode: m.value }));
                    sky()?.setMode(m.value);
                    syncFromEngine();
                  }}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. 24 小时昼夜真实天光光谱轨 + 晶透液态水晶水滴圆滑块 */}
        <div className="yk-sky-scrubber-wrap">
          <div
            ref={trackRef}
            role="slider"
            tabIndex={0}
            aria-label={isEn ? "Drag 24-hour sun and moon light" : "拖动调节 24 小时日月光照"}
            aria-valuemin={0}
            aria-valuemax={1439}
            aria-valuenow={state.minutes}
            aria-valuetext={`${clock} ${period}`}
            className={`yk-sky-scrubber${scrubbing ? " is-scrubbing" : ""}`}
            style={{ "--sky-ratio": ratio.toFixed(5) } as React.CSSProperties}
            onPointerDown={(e) => {
              if (e.button !== 0 && e.pointerType === "mouse") return;
              e.preventDefault();
              dragIdRef.current = e.pointerId;
              e.currentTarget.setPointerCapture(e.pointerId);
              const rect = measureTrackRect();
              setScrubbing(true);
              applyPointerX(e.clientX, rect);
            }}
            onPointerMove={(e) => {
              if (dragIdRef.current !== e.pointerId) return;
              applyPointerX(e.clientX);
            }}
            onPointerUp={(e) => {
              if (dragIdRef.current !== e.pointerId) return;
              dragIdRef.current = null;
              trackRectRef.current = null;
              setScrubbing(false);
              sky()?.flushSave();
            }}
            onPointerCancel={(e) => {
              if (dragIdRef.current !== e.pointerId) return;
              dragIdRef.current = null;
              trackRectRef.current = null;
              setScrubbing(false);
              sky()?.flushSave();
            }}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 60 : 15;
              if (e.key === "ArrowRight" || e.key === "ArrowUp") {
                e.preventDefault();
                const next = (state.minutes + step) % 1440;
                setState({ mode: "custom", minutes: next });
                sky()?.setTime(next, true);
                sky()?.flushSave();
              } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
                e.preventDefault();
                const next = (state.minutes - step + 1440) % 1440;
                setState({ mode: "custom", minutes: next });
                sky()?.setTime(next, true);
                sky()?.flushSave();
              }
            }}
          >
            <div className="yk-sky-track">
              <span className="yk-sky-track-shine" aria-hidden="true" />
            </div>
            <span className="yk-sky-thumb" aria-hidden="true">
              <i className="yk-sky-thumb-rim" />
            </span>
          </div>

          <div className="yk-sky-ticks" aria-hidden="true">
            <span><i></i>00:00</span>
            <span><i></i>06:00</span>
            <span><i></i>12:00</span>
            <span><i></i>18:00</span>
            <span><i></i>24:00</span>
          </div>
        </div>
      </div>
    </Sheet>
  );
}
