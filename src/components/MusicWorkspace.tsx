import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useSiteLang } from "../lib/i18n";
import {
  getQualityBadge,
  normalizeQualities,
} from "../music/config.js";

export interface MusicSearchItem {
  id: string;
  name: string;
  singer: string;
  albumName: string;
  interval: string;
  source: string;
  pic: string;
  qualitys: unknown;
}

export interface ActiveMusicTrack {
  id: string;
  name: string;
  singer: string;
  albumName: string;
  interval: string;
  source: string;
  sourceLabel: string;
  pic: string;
  qualitys: unknown;
  quality: string;
  qualityBadge: string;
  rawUrl: string;
  streamUrl: string;
  coverCss: string;
}

export interface BgmSnapshot {
  keyword: string;
  searchStatus: "idle" | "loading" | "success" | "empty" | "error";
  searchError: string;
  results: MusicSearchItem[];
  resolvingKey: string;
  playError: string;
  loadingAudio: boolean;
  playing: boolean;
  muted: boolean;
  volume: number;
  loopMode: "list" | "one";
  curSec: number;
  durSec: number;
  currentTrack: ActiveMusicTrack | null;
  header: {
    title: string;
    artist: string;
    coverCss: string;
  };
}

interface BgmBridge {
  getSnapshot: () => BgmSnapshot;
  setKeyword: (keyword: string) => void;
  search: (keyword?: string) => Promise<void>;
  playQuality: (item: MusicSearchItem, quality: string) => Promise<void>;
  playItemDefault: (item: MusicSearchItem) => void;
  prev: () => void;
  next: () => void;
  cycleLoopMode: () => void;
  clearPlayError: () => void;
  togglePlay: () => void;
  setScrubbing: (on: boolean) => void;
  previewSeek: (ratio0to1000: number) => void;
  commitSeek: (ratio0to1000: number) => void;
  setVolume: (vol0to100: number) => void;
  toggleMute: () => void;
  notifyResolvedPic?: (source: string, id: string, resolvedUrl: string) => void;
}

export const getBgmBridge = (): BgmBridge | undefined =>
  typeof window !== "undefined" ? (window as any).__bgm : undefined;

export const INITIAL_BGM_SNAP: BgmSnapshot = {
  keyword: "",
  searchStatus: "idle",
  searchError: "",
  results: [],
  resolvingKey: "",
  playError: "",
  loadingAudio: false,
  playing: false,
  muted: false,
  volume: 0.75,
  loopMode: "list",
  curSec: 0,
  durSec: 0,
  currentTrack: null,
  header: {
    title: "未选择曲目",
    artist: "—",
    coverCss: "linear-gradient(135deg, #8ec5fc 0%, #e0c3fc 100%)",
  },
};

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const total = Math.floor(sec);
  const mm = String(Math.floor(total / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

/** 拆分曲目主标题与括号副标题，如 "晴空微风 (Liquid Chord)" -> { main: "晴空微风", sub: "Liquid Chord" } */
function splitSongTitle(raw: string): { main: string; sub: string } {
  const clean = String(raw || "").trim();
  const m = /^(.+?)\s*[（(]([^）)]+)[）)]\s*$/.exec(clean);
  if (m && m[1].trim()) {
    return { main: m[1].trim(), sub: m[2].trim() };
  }
  return { main: clean || "未知曲目", sub: "" };
}

/** 处理专辑图地址：HTTPS 下对 http:// 封面自动走同源 proxy 防止 Mixed Content 拦截 */
function resolveSafeCoverUrl(rawCover?: string): string {
  const url = String(rawCover || "").trim();
  if (!url) return "";
  if (
    typeof window !== "undefined" &&
    window.location.protocol === "https:" &&
    url.startsWith("http://")
  ) {
    return `/api/music/proxy?url=${encodeURIComponent(url)}`;
  }
  return url;
}

const FALLBACK_PALETTES = [
  "yk-sleeve-theme-sea",
  "yk-sleeve-theme-mist",
  "yk-sleeve-theme-dusk",
  "yk-sleeve-theme-nocturne",
];

function sleevePaletteClass(seedStr: string): string {
  const hash = [...String(seedStr || "vinyl")].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return FALLBACK_PALETTES[hash % FALLBACK_PALETTES.length];
}

export function useBgmSnapshot(): BgmSnapshot {
  const [snap, setSnap] = useState<BgmSnapshot>(INITIAL_BGM_SNAP);

  useEffect(() => {
    const sync = () => {
      const cur = getBgmBridge()?.getSnapshot?.();
      if (cur) setSnap(cur);
    };
    sync();
    const bootTimer = window.setTimeout(sync, 120);
    window.addEventListener("bgmchange", sync);
    return () => {
      window.clearTimeout(bootTimer);
      window.removeEventListener("bgmchange", sync);
    };
  }, []);

  return snap;
}

// 内存缓存二次解析过的专辑封面结果，避免同一首歌重复请求 /api/music/pic
const lazyPicCache = new Map<string, { url: string; failed: boolean }>();

/** 专辑封套组件：
 *  1. 优先使用 search 结果自带的 pic 字段；
 *  2. 若 pic 为空，自动按需调用 GET /api/music/pic（原样透传完整 info 六字段）二次解析；
 *  3. 若接口返回 { error } 或图片资源加载失败（onError），无缝展示莫奈石板艺术黑胶封套。 */
function AlbumSleeve({
  track,
  displayTitle,
  subTitle,
}: {
  track: MusicSearchItem | ActiveMusicTrack;
  displayTitle: string;
  subTitle: string;
}) {
  const { id: trackId, name: rawName, singer, albumName, interval, source } = track;
  const directPic = String(track.pic || "").trim();
  const cacheKey = `${source}:${trackId}`;
  const [resolvedLazyUrl, setResolvedLazyUrl] = useState<string>(() => {
    if (directPic) return "";
    return lazyPicCache.get(cacheKey)?.url || "";
  });
  const [failedUrl, setFailedUrl] = useState<string>("");

  useEffect(() => {
    setFailedUrl("");
    if (directPic) {
      setResolvedLazyUrl("");
      return;
    }
    if (!source || !trackId) {
      setResolvedLazyUrl("");
      return;
    }

    const cached = lazyPicCache.get(cacheKey);
    if (cached) {
      setResolvedLazyUrl(cached.failed ? "" : cached.url);
      return;
    }

    setResolvedLazyUrl("");
    const ctl = new AbortController();
    // 原样透传完整 info 六字段 { id, name, singer, albumName, interval, source }，不做截断
    const qs = new URLSearchParams({
      source: String(source ?? ""),
      id: String(trackId ?? ""),
      name: String(rawName ?? ""),
      singer: String(singer ?? ""),
      albumName: String(albumName ?? ""),
      interval: String(interval ?? ""),
    });
    fetch(`/api/music/pic?${qs.toString()}`, {
      method: "GET",
      signal: ctl.signal,
      headers: { Accept: "application/json" },
    })
      .then((r) => r.json().catch(() => null))
      .then((data) => {
        if (ctl.signal.aborted) return;
        const url = typeof data?.url === "string" ? data.url.trim() : "";
        if (url && !data?.error) {
          lazyPicCache.set(cacheKey, { url, failed: false });
          setResolvedLazyUrl(url);
          getBgmBridge()?.notifyResolvedPic?.(source, trackId, url);
        } else {
          lazyPicCache.set(cacheKey, { url: "", failed: true });
          setResolvedLazyUrl("");
        }
      })
      .catch(() => {
        if (ctl.signal.aborted) return;
        lazyPicCache.set(cacheKey, { url: "", failed: true });
        setResolvedLazyUrl("");
      });

    return () => ctl.abort();
  }, [albumName, cacheKey, directPic, interval, rawName, singer, source, trackId]);

  const finalPicUrl = resolveSafeCoverUrl(directPic || resolvedLazyUrl);
  const showImage = Boolean(finalPicUrl && failedUrl !== finalPicUrl);

  const displayPosterWord = (subTitle || displayTitle).toUpperCase();
  const paletteCls = sleevePaletteClass(`${displayTitle}-${singer}`);

  return (
    <div className={`yk-lr-sleeve ${paletteCls}`} data-cover-fallback={showImage ? "0" : "1"}>
      {showImage ? (
        <img
          src={finalPicUrl}
          alt={albumName || displayTitle}
          className="yk-lr-sleeve-img"
          referrerPolicy="no-referrer"
          decoding="async"
          onError={() => {
            lazyPicCache.set(cacheKey, { url: "", failed: true });
            setFailedUrl(finalPicUrl);
            getBgmBridge()?.notifyResolvedPic?.(source, trackId, "");
          }}
        />
      ) : (
        <div className="yk-lr-sleeve-art" aria-hidden="true">
          <div className="yk-lr-sleeve-sky" />
          <div className="yk-lr-sleeve-water" />
          <div className="yk-lr-sleeve-rings" />
          <div className="yk-lr-sleeve-typo">
            <span className="yk-lr-sleeve-stamp">{displayPosterWord}</span>
            <span className="yk-lr-sleeve-foot">
              {singer}
              {albumName ? `  ·  ${albumName}` : ""}
            </span>
          </div>
        </div>
      )}
      <span className="yk-lr-sleeve-sheen" aria-hidden="true" />
    </div>
  );
}

export default function MusicWorkspace() {
  const [lang] = useSiteLang();
  const isEn = lang === "en";
  const snap = useBgmSnapshot();
  const [inputVal, setInputVal] = useState(snap.keyword || "");
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);
  const [volOpen, setVolOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setInputVal(snap.keyword || "");
  }, [snap.keyword]);

  // 点击外部或按 Esc 自动关闭音质弹出菜单
  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest?.("[data-lr-popover]")) {
        setQualityMenuOpen(false);
        setOpenRowMenuId(null);
      }
      if (!target?.closest?.("[data-lr-vol]")) {
        setVolOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setQualityMenuOpen(false);
        setOpenRowMenuId(null);
        setVolOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const handleSubmit = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      const q = inputVal.trim();
      if (!q) {
        searchInputRef.current?.focus();
        return;
      }
      setOpenRowMenuId(null);
      setQualityMenuOpen(false);
      getBgmBridge()?.search(q);
    },
    [inputVal],
  );

  // 判断是否仍处于「图 1：首次进入静谧搜索态」（尚未发起过搜索、当前也无播放曲目）
  const isFirstEntryHero =
    snap.searchStatus === "idle" && !snap.currentTrack && snap.results.length === 0;

  // 黑胶主舞台当前聚焦的曲目：优先展示正在播放/已选曲目；若刚搜出列表尚未点播，则默认展示列表第 1 首待播唱片
  const stageTrack: MusicSearchItem | ActiveMusicTrack | null = useMemo(() => {
    if (snap.currentTrack) return snap.currentTrack;
    if (snap.results.length > 0) return snap.results[0];
    return null;
  }, [snap.currentTrack, snap.results]);

  const isStageCurrent = Boolean(
    snap.currentTrack &&
      stageTrack &&
      snap.currentTrack.source === stageTrack.source &&
      snap.currentTrack.id === stageTrack.id,
  );

  const stageQualities = useMemo(
    () => normalizeQualities(stageTrack?.qualitys),
    [stageTrack],
  );

  const currentQualityCode = isStageCurrent
    ? snap.currentTrack!.quality
    : stageQualities.find((q) => q.type === "flac")?.type ||
      stageQualities.find((q) => q.type === "320k")?.type ||
      stageQualities[0]?.type ||
      "";

  const currentQualityShort = useMemo(() => {
    if (!currentQualityCode) return "音质";
    const hit = stageQualities.find((q) => q.type === currentQualityCode);
    return hit ? hit.label : getQualityBadge(currentQualityCode);
  }, [currentQualityCode, stageQualities]);

  const seekPermille =
    isStageCurrent && snap.durSec > 0
      ? Math.min(1000, Math.max(0, Math.round((snap.curSec / snap.durSec) * 1000)))
      : 0;
  const volPercent = snap.muted ? 0 : Math.round(snap.volume * 100);
  const isResolvingAny = Boolean(snap.resolvingKey);

  // 搜索栏（圆胶囊搜索框 + 融合音源微选器 + 深墨色圆胶囊搜索按钮）
  const renderSearchBar = () => (
    <form className="yk-lr-search-form" onSubmit={handleSubmit}>
      <div className="yk-lr-search-pill">
        <svg
          className="yk-lr-search-ico"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="7.2" />
          <line x1="20" y1="20" x2="16.2" y2="16.2" />
        </svg>

        <input
          ref={searchInputRef}
          type="search"
          className="yk-lr-search-input"
          placeholder={isEn ? "Enter song or artist…" : "输入歌名或歌手…"}
          aria-label={isEn ? "Search songs or artists" : "输入歌名或歌手"}
          value={inputVal}
          onChange={(e) => setInputVal(e.currentTarget.value)}
        />

        {inputVal && (
          <button
            type="button"
            className="yk-lr-clear-btn"
            aria-label={isEn ? "Clear" : "清空"}
            onClick={() => {
              setInputVal("");
              getBgmBridge()?.setKeyword("");
            }}
          >
            ×
          </button>
        )}
      </div>

      <button
        type="submit"
        className="yk-lr-submit-btn"
        disabled={snap.searchStatus === "loading"}
      >
        {snap.searchStatus === "loading" ? (isEn ? "..." : "搜索中") : isEn ? "Search" : "搜索"}
      </button>
    </form>
  );

  // ──── 图 1：首次进入 / 静谧搜索着陆态 ────
  if (isFirstEntryHero) {
    return (
      <section ref={rootRef} className="yk-lr-landing" aria-label={isEn ? "Listening Room" : "在线音乐聆听室"}>
        <p className="yk-lr-kicker">
          <span>{isEn ? "ONLINE MUSIC" : "在线音乐"}</span>
          <span className="yk-lr-slash" aria-hidden="true">/</span>
          <span>LISTENING ROOM</span>
        </p>

        <h1 className="yk-lr-hero-title">
          {isEn ? "What would you like to hear today?" : "今天想听什么？"}
        </h1>

        <p className="yk-lr-hero-sub">
          {isEn ? "Search a song or artist, pick one and listen." : "搜歌名或歌手，选一首就能听。"}
        </p>

        <div className="yk-lr-landing-bar">{renderSearchBar()}</div>
      </section>
    );
  }

  // ──── 图 2：搜索结果与黑胶播放展开态 ────
  const parsedStage = splitSongTitle(stageTrack?.name || "");
  const isSpinning = isStageCurrent && snap.playing && !snap.loadingAudio;

  return (
    <div ref={rootRef} className="yk-lr-room">
      {/* 1. 顶部页头 */}
      <header className="yk-lr-top-head">
        <div className="yk-lr-brand-line">
          <h1 className="yk-lr-page-title">{isEn ? "Online Music" : "在线音乐"}</h1>
          <span className="yk-lr-room-tag">
            YOONKEE <i aria-hidden="true">/</i> LISTENING ROOM
          </span>
        </div>
        {renderSearchBar()}
      </header>

      {/* 错误状态非阻塞提示条 */}
      {snap.playError && (
        <div className="yk-lr-error-banner" role="alert">
          <span>{snap.playError}</span>
          <button
            type="button"
            aria-label={isEn ? "Dismiss" : "关闭提示"}
            onClick={() => getBgmBridge()?.clearPlayError()}
          >
            ×
          </button>
        </div>
      )}

      {/* 2. 黑胶唱片主舞台（Now Playing Hero Vinyl Stage） */}
      {stageTrack && (
        <section
          className="yk-lr-stage"
          aria-label={isEn ? "Now Playing" : "当前播放舞台"}
        >
          {/* 左侧：专辑封套（失败自动回退） + 右侧探出旋转黑胶圆盘 */}
          <div className={`yk-lr-turntable${isSpinning ? " is-spinning" : ""}`}>
            <AlbumSleeve
              track={stageTrack}
              displayTitle={parsedStage.main}
              subTitle={parsedStage.sub}
            />
            <div className="yk-lr-vinyl" aria-hidden="true">
              <div className="yk-lr-vinyl-grooves" />
              <div className="yk-lr-vinyl-label">
                <span className="yk-lr-vinyl-hole" />
              </div>
            </div>
          </div>

          {/* 右侧：状态微标 + 衬线主歌名 + 副歌名 + 歌手专辑 + 细线进度 + 播控与音质栏 */}
          <div className="yk-lr-console">
            <div className="yk-lr-status-line">
              {isResolvingAny || (isStageCurrent && snap.loadingAudio) ? (
                <>
                  <span className="yk-lr-spinner" aria-hidden="true" />
                  <span>{isEn ? "Loading stream…" : "正在加载音源…"}</span>
                </>
              ) : (
                <>
                  <span className={`yk-lr-dot${isSpinning ? " is-live" : ""}`} aria-hidden="true" />
                  <span>
                    {isSpinning
                      ? isEn
                        ? "Now Playing"
                        : "正在播放"
                      : isStageCurrent
                        ? isEn
                          ? "Paused"
                          : "已暂停"
                        : isEn
                          ? "Ready to Play"
                          : "待播放"}
                  </span>
                </>
              )}
            </div>

            <div className="yk-lr-song-heading">
              <h2 className="yk-lr-song-title" data-mp-current-title>
                {parsedStage.main}
              </h2>
              {parsedStage.sub && <p className="yk-lr-song-sub">{parsedStage.sub}</p>}
            </div>

            <p className="yk-lr-song-credits">
              <span>{stageTrack.singer}</span>
              {stageTrack.albumName && (
                <>
                  <i aria-hidden="true">·</i>
                  <span>{stageTrack.albumName}</span>
                </>
              )}
            </p>

            {/* 极简细线进度条 */}
            <div className="yk-lr-scrubber">
              <input
                type="range"
                className="yk-lr-seek-input"
                aria-label={isEn ? "Seek position" : "播放进度"}
                min={0}
                max={1000}
                step={1}
                disabled={!isStageCurrent || snap.durSec <= 0}
                value={seekPermille}
                style={{ "--lr-pct": `${(seekPermille / 10).toFixed(2)}%` } as React.CSSProperties}
                onPointerDown={() => getBgmBridge()?.setScrubbing(true)}
                onChange={(e) => getBgmBridge()?.previewSeek(Number(e.currentTarget.value))}
                onPointerUp={(e) => getBgmBridge()?.commitSeek(Number(e.currentTarget.value))}
                onKeyUp={(e) => getBgmBridge()?.commitSeek(Number(e.currentTarget.value))}
              />
              <div className="yk-lr-time-row">
                <span>{isStageCurrent ? fmtTime(snap.curSec) : "00:00"}</span>
                <span>
                  {isStageCurrent && snap.durSec > 0
                    ? fmtTime(snap.durSec)
                    : stageTrack.interval || "00:00"}
                </span>
              </div>
            </div>

            {/* 底部左右操控行 */}
            <div className="yk-lr-controls-row">
              <div className="yk-lr-transport">
                <button
                  type="button"
                  className="yk-lr-ghost-btn"
                  aria-label={isEn ? "Previous track" : "上一首"}
                  disabled={snap.results.length === 0}
                  onClick={() => getBgmBridge()?.prev()}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <line x1="6" y1="5" x2="6" y2="19" />
                    <polygon points="18 5 8.5 12 18 19 18 5" />
                  </svg>
                </button>

                <button
                  type="button"
                  className="yk-lr-main-play"
                  aria-label={isSpinning ? (isEn ? "Pause" : "暂停") : isEn ? "Play" : "播放"}
                  onClick={() => {
                    if (isStageCurrent) {
                      getBgmBridge()?.togglePlay();
                    } else if (stageTrack) {
                      getBgmBridge()?.playItemDefault(stageTrack);
                    }
                  }}
                >
                  {isSpinning ? (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.85} strokeLinejoin="round" aria-hidden="true">
                      <rect x="7" y="5.5" width="3.4" height="13" rx="0.8" />
                      <rect x="13.6" y="5.5" width="3.4" height="13" rx="0.8" />
                    </svg>
                  ) : (
                    <svg className="is-tri" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M8 5.5v13l10.5-6.5z" />
                    </svg>
                  )}
                </button>

                <button
                  type="button"
                  className="yk-lr-ghost-btn"
                  aria-label={isEn ? "Next track" : "下一首"}
                  disabled={snap.results.length === 0}
                  onClick={() => getBgmBridge()?.next()}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polygon points="6 5 15.5 12 6 19 6 5" />
                    <line x1="18" y1="5" x2="18" y2="19" />
                  </svg>
                </button>

                <button
                  type="button"
                  className={`yk-lr-ghost-btn is-sm${snap.loopMode === "one" ? " is-active" : ""}`}
                  title={snap.loopMode === "one" ? (isEn ? "Repeat One" : "单曲循环") : isEn ? "Repeat List" : "列表循环"}
                  aria-label={isEn ? "Toggle repeat mode" : "切换循环模式"}
                  onClick={() => getBgmBridge()?.cycleLoopMode()}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="17 2 21 6 17 10" />
                    <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                    <polyline points="7 22 3 18 7 14" />
                    <path d="M21 13v2a4 4 0 0 1-4 4H3" />
                    {snap.loopMode === "one" && (
                      <text x="12" y="14.5" textAnchor="middle" fontSize="7.5" fill="currentColor" stroke="none" fontWeight={700}>
                        1
                      </text>
                    )}
                  </svg>
                </button>
              </div>

              <div className="yk-lr-aux">
                {/* 音质下拉胶囊按钮（由该曲目 qualitys 字段动态渲染菜单） */}
                {stageQualities.length > 0 && (
                  <div className="yk-lr-quality-pop-wrap" data-lr-popover>
                    <button
                      type="button"
                      className="yk-lr-quality-pill"
                      data-mp-current-quality
                      aria-haspopup="listbox"
                      aria-expanded={qualityMenuOpen}
                      onClick={() => {
                        setOpenRowMenuId(null);
                        setQualityMenuOpen((o) => !o);
                      }}
                    >
                      <span>{currentQualityShort}</span>
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </button>

                    {qualityMenuOpen && (
                      <div className="yk-lr-popover-menu" role="listbox" aria-label={isEn ? "Select audio quality" : "选择播放音质"}>
                        {stageQualities.map((q) => {
                          const selected = isStageCurrent && snap.currentTrack?.quality === q.type;
                          return (
                            <button
                              key={q.type}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              className={`yk-lr-pop-item${selected ? " is-selected" : ""}`}
                              onClick={() => {
                                setQualityMenuOpen(false);
                                getBgmBridge()?.playQuality(stageTrack, q.type);
                              }}
                            >
                              <span>{q.badge}</span>
                              {selected && <span aria-hidden="true">✓</span>}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* 音量按钮与悬浮微调条 */}
                <div
                  className={`yk-lr-vol-box${volOpen ? " is-open" : ""}`}
                  data-lr-vol
                  onMouseEnter={() => setVolOpen(true)}
                  onMouseLeave={() => setVolOpen(false)}
                >
                  <button
                    type="button"
                    className="yk-lr-ghost-btn is-sm"
                    aria-label={snap.muted ? (isEn ? "Unmute" : "取消静音") : isEn ? "Mute or adjust volume" : "静音或调节音量"}
                    onClick={() => getBgmBridge()?.toggleMute()}
                  >
                    {snap.muted || volPercent === 0 ? (
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <line x1="22" y1="9" x2="16" y2="15" />
                        <line x1="16" y1="9" x2="22" y2="15" />
                      </svg>
                    ) : (
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                        <path d="M18.8 5.6a9 9 0 0 1 0 12.8" />
                      </svg>
                    )}
                  </button>

                  <div className="yk-lr-vol-popover">
                    <input
                      type="range"
                      className="yk-lr-vol-input"
                      aria-label={isEn ? "Volume" : "音量"}
                      min={0}
                      max={100}
                      step={1}
                      value={volPercent}
                      style={{ "--lr-pct": `${volPercent}%` } as React.CSSProperties}
                      onChange={(e) => getBgmBridge()?.setVolume(Number(e.currentTarget.value))}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* 3. 分割线与「搜索结果」无框列表区 */}
      <section className="yk-lr-results-sec" aria-label={isEn ? "Search Results" : "搜索结果"}>
        {snap.searchStatus !== "idle" && (
          <div className="yk-lr-results-head">
            <h3 className="yk-lr-results-title">{isEn ? "Search Results" : "搜索结果"}</h3>
            {snap.searchStatus === "success" && (
              <span className="yk-lr-results-count">
                {snap.keyword} · {snap.results.length} {isEn ? (snap.results.length === 1 ? "track" : "tracks") : "首"}
              </span>
            )}
          </div>
        )}

        {snap.searchStatus === "loading" && (
          <div className="yk-lr-feedback is-loading" aria-live="polite">
            <div className="yk-lr-feedback-line">
              <span className="yk-lr-spinner" aria-hidden="true" />
              <span>{isEn ? `Searching "${snap.keyword}"…` : `正在搜索「${snap.keyword}」…`}</span>
            </div>
            <div className="yk-lr-skel-list" aria-hidden="true">
              <div className="yk-lr-skel-item" />
              <div className="yk-lr-skel-item" />
            </div>
          </div>
        )}

        {snap.searchStatus === "error" && (
          <div className="yk-lr-feedback is-error" role="alert">
            <p className="yk-lr-feedback-title">{snap.searchError || (isEn ? "Search failed" : "搜索失败")}</p>
            <button
              type="button"
              className="yk-lr-retry-pill"
              onClick={() => getBgmBridge()?.search(inputVal.trim() || snap.keyword)}
            >
              {isEn ? "Try again" : "重新搜索"}
            </button>
          </div>
        )}

        {snap.searchStatus === "empty" && (
          <div className="yk-lr-feedback is-empty" aria-live="polite">
            <p className="yk-lr-feedback-title">
              {isEn ? `No matches for "${snap.keyword}".` : `未找到与「${snap.keyword}」相关的歌曲，换个词试试。`}
            </p>
          </div>
        )}

        {snap.searchStatus === "success" && snap.results.length > 0 && (
          <ol className="yk-lr-tracklist">
            {snap.results.map((item, idx) => {
              const rowKey = `${item.source}:${item.id}`;
              const isRowActive = Boolean(
                snap.currentTrack &&
                  snap.currentTrack.source === item.source &&
                  snap.currentTrack.id === item.id,
              );
              const parsed = splitSongTitle(item.name);
              const qualities = normalizeQualities(item.qualitys);
              const menuOpen = openRowMenuId === rowKey;
              const numStr = String(idx + 1).padStart(2, "0");

              return (
                <li
                  key={rowKey}
                  className={`yk-lr-track-row${isRowActive ? " is-active" : ""}`}
                >
                  <button
                    type="button"
                    className="yk-lr-track-hit"
                    onClick={() => getBgmBridge()?.playItemDefault(item)}
                  >
                    <span className="yk-lr-col-idx" aria-hidden="true">
                      {isRowActive ? (
                        <span className={`yk-lr-wave-glyph${snap.playing ? " is-anim" : ""}`}>
                          <i />
                          <i />
                          <i />
                          <i />
                          <i />
                        </span>
                      ) : (
                        numStr
                      )}
                    </span>

                    <span className="yk-lr-col-main">
                      <strong className="yk-lr-row-title">{parsed.main}</strong>
                      <span className="yk-lr-row-artist">{item.singer}</span>
                    </span>

                    <span className="yk-lr-col-album">{item.albumName}</span>

                    <span className="yk-lr-col-dur">
                      {item.interval && item.interval !== "00:00" ? item.interval : "--:--"}
                    </span>
                  </button>

                  {/* 最右侧 ··· 按钮：展开该条数据 qualitys 字段渲染的音质选择菜单 */}
                  <div className="yk-lr-col-more" data-lr-popover>
                    <button
                      type="button"
                      className="yk-lr-more-btn"
                      aria-label={`${parsed.main} 音质与播放选项`}
                      aria-expanded={menuOpen}
                      onClick={(e) => {
                        e.stopPropagation();
                        setQualityMenuOpen(false);
                        setOpenRowMenuId((prev) => (prev === rowKey ? null : rowKey));
                      }}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <circle cx="5.5" cy="12" r="1.6" />
                        <circle cx="12" cy="12" r="1.6" />
                        <circle cx="18.5" cy="12" r="1.6" />
                      </svg>
                    </button>

                    {menuOpen && qualities.length > 0 && (
                      <div className="yk-lr-popover-menu is-row-menu" role="menu">
                        <div className="yk-lr-pop-caption">{isEn ? "Select quality" : "选择音质播放"}</div>
                        {qualities.map((q) => {
                          const isCurrentQ = isRowActive && snap.currentTrack?.quality === q.type;
                          return (
                            <button
                              key={q.type}
                              type="button"
                              role="menuitem"
                              className={`yk-lr-pop-item${isCurrentQ ? " is-selected" : ""}`}
                              onClick={() => {
                                setOpenRowMenuId(null);
                                getBgmBridge()?.playQuality(item, q.type);
                              }}
                            >
                              <span>{q.badge}</span>
                              {isCurrentQ && <span aria-hidden="true">✓</span>}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
