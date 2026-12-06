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
  { value: "auto", label: "自动" },
  { value: "noon", label: "正午" },
  { value: "midnight", label: "午夜" },
  { value: "custom", label: "自定" },
];

const SKY_MODE_ITEMS_EN = [
  { value: "auto", label: "Auto" },
  { value: "noon", label: "Noon" },
  { value: "midnight", label: "Midnight" },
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

/** 天色调节抽屉。由顶部太阳/月亮按钮或首页时钟触发，内置 Glisse 分段器与折射放大天色渐变滑条。 */
export default function SkySheet() {
  const [lang] = useSiteLang();
  const [open, setOpen] = useState(false);
  const sheetRef = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<{ mode: string; minutes: number }>({
    mode: "auto",
    minutes: 724,
  });

  const syncFromEngine = useCallback(() => {
    const cur = sky()?.state?.();
    if (cur) {
      setState({ mode: cur.mode || "auto", minutes: Math.round(cur.minutes ?? 724) });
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

  // 打开抽屉时将初始焦点落在无描边的 dialog 容器自身，避免首个分段按钮出现多余焦点环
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
      aria-label={lang === "en" ? "Sky & Time" : "天空时间"}
      open={open}
      onOpenChange={setOpen}
    >
      <div className="yk-sky-seg" data-lg-no-drag>
        <SegmentedControl
          aria-label={lang === "en" ? "Sky Mode" : "天空模式"}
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
          <span>{lang === "en" ? "Drag to preview sky at any hour" : "自由拖动天色时间"}</span>
          <strong className="yk-sky-readout">{formatClockLabel(state.minutes, lang)}</strong>
        </div>

        <Slider
          className="yk-sky-slider"
          aria-label="拖动天色时间"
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
