import { SegmentedControl, Sheet, Slider } from "glisse";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSiteLang, type SiteLang } from "../lib/i18n";

interface SkyApi {
  state: () => { mode: string; minutes: number };
  setMode: (mode: string) => void;
  setTime: (minutes: number, live?: boolean) => void;
  flushSave: () => void;
}

const sky = (): SkyApi | undefined =>
  typeof window !== "undefined" ? (window as any).__sky : undefined;

const SKY_MODE_ITEMS_ZH = [
  { value: "auto", label: "实时" },
  { value: "noon", label: "正午" },
  { value: "midnight", label: "月夜" },
  { value: "custom", label: "自定" },
];

const SKY_MODE_ITEMS_EN = [
  { value: "auto", label: "Live" },
  { value: "noon", label: "Noon" },
  { value: "midnight", label: "Night" },
  { value: "custom", label: "Custom" },
];

function formatClockLabel(mins: number, lang: SiteLang): string {
  const engine = typeof window !== "undefined" ? (window as any).__SKY_ENGINE__ : undefined;
  const clean = ((Math.round(mins) % 1440) + 1440) % 1440;
  const info = engine?.chrome?.(clean, lang);
  if (info) return `${info.clock} · ${info.period}`;
  const hh = String(Math.floor(clean / 60)).padStart(2, "0");
  const mm = String(clean % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** 天光预演与时间调节抽屉：支持实时/固定模式切换、24 小时连续色温滑杆及五段代表性光影锚点一键预演。 */
export default function SkySheet() {
  const [lang] = useSiteLang();
  const [open, setOpen] = useState(false);
  const sheetRef = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<{ mode: string; minutes: number }>({
    mode: "auto",
    minutes: 720,
  });

  const syncFromEngine = useCallback(() => {
    const cur = sky()?.state?.();
    if (cur) {
      setState({ mode: cur.mode || "auto", minutes: Math.round(cur.minutes ?? 720) });
    }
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

  return (
    <Sheet
      ref={sheetRef}
      tabIndex={-1}
      className="yk-sky-sheet"
      aria-label={lang === "en" ? "Sky Light Preview" : "天光预演"}
      open={open}
      onOpenChange={setOpen}
    >
      <div className="yk-sky-seg" data-lg-no-drag>
        <SegmentedControl
          aria-label={lang === "en" ? "Sky Mode" : "天光模式"}
          size="md"
          value={state.mode}
          items={lang === "en" ? SKY_MODE_ITEMS_EN : SKY_MODE_ITEMS_ZH}
          onValueChange={(mode) => {
            setState((prev) => ({ ...prev, mode }));
            sky()?.setMode(mode);
            syncFromEngine();
          }}
        />
      </div>

      <div className="yk-sky-slider-block">
        <div className="yk-sky-head">
          <span>{lang === "en" ? "Drag to preview 24h sun & moon light" : "天光预演 · 拖动查看日月轮班光照"}</span>
          <strong className="yk-sky-readout">{formatClockLabel(state.minutes, lang)}</strong>
        </div>

        <Slider
          className="yk-sky-slider"
          aria-label={lang === "en" ? "Drag sky time" : "拖动天色时间"}
          min={0}
          max={1439}
          step={1}
          value={state.minutes}
          onValueChange={(v) => {
            setState({ mode: "custom", minutes: v });
            sky()?.setTime(v, true);
          }}
          onPointerUp={() => sky()?.flushSave()}
          onPointerCancel={() => sky()?.flushSave()}
        />

        <div className="yk-sky-ticks" aria-hidden="true">
          <span>00:00</span>
          <span>06:00</span>
          <span>12:00</span>
          <span>18:00</span>
          <span>24:00</span>
        </div>
      </div>
    </Sheet>
  );
}
