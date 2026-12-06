import { Button, Input, SearchField, Sheet, Slider } from "glisse";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSiteLang } from "../lib/i18n";

interface TrackRow {
  title: string;
  artist?: string;
  cover?: string;
  coverCss: string;
  uri?: string;
}

interface BgmSnapshot {
  open: boolean;
  engine: "local" | "spotify";
  playing: boolean;
  muted: boolean;
  volume: number;
  mode: "list" | "one" | "shuffle";
  lyricsEnabled: boolean;
  curSec: number;
  durSec: number;
  hasLocalTracks: boolean;
  hasSiteCid: boolean;
  storedCid: string;
  spAuthed: boolean;
  spStatus: string;
  spStatusErr: boolean;
  header: {
    title: string;
    artist: string;
    coverCss: string;
  };
  localTracks: TrackRow[];
  localIdx: number;
  spTracks: TrackRow[];
  spCurrentUri: string;
}

interface BgmApi {
  getSnapshot: () => BgmSnapshot;
  setOpen: (open: boolean) => void;
  togglePlay: () => void;
  prev: () => void;
  next: () => void;
  cycleMode: () => void;
  toggleLyrics: () => void;
  setScrubbing: (on: boolean) => void;
  previewSeek: (ratio0to1000: number) => void;
  commitSeek: (ratio0to1000: number) => void;
  setVolume: (vol0to100: number) => void;
  toggleMute: () => void;
  pickLocal: (idx: number) => void;
  setEngine: (eng: "local" | "spotify") => void;
  setManualCid: (cid: string) => void;
  loginSpotify: (manualCid: string) => void;
  logoutSpotify: () => void;
  searchSpotify: (q: string) => void;
  pickSpotify: (idx: number) => void;
}

const bgm = (): BgmApi | undefined =>
  typeof window !== "undefined" ? (window as any).__bgm : undefined;

const EMPTY_SNAP: BgmSnapshot = {
  open: false,
  engine: "local",
  playing: false,
  muted: false,
  volume: 0.65,
  mode: "list",
  lyricsEnabled: true,
  curSec: 0,
  durSec: 0,
  hasLocalTracks: false,
  hasSiteCid: false,
  storedCid: "",
  spAuthed: false,
  spStatus: "",
  spStatusErr: false,
  header: {
    title: "未选择曲目",
    artist: "—",
    coverCss: "linear-gradient(135deg, #8ec5fc 0%, #e0c3fc 100%)",
  },
  localTracks: [],
  localIdx: 0,
  spTracks: [],
  spCurrentUri: "",
};

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const total = Math.floor(sec);
  const mm = String(Math.floor(total / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

const MODE_LABELS: Record<string, string> = {
  list: "列表循环",
  one: "单曲循环",
  shuffle: "随机播放",
};

const MODE_LABELS_EN: Record<string, string> = {
  list: "Repeat All",
  one: "Repeat One",
  shuffle: "Shuffle",
};

function ModeGlyph({ mode }: { mode: "list" | "one" | "shuffle" }) {
  if (mode === "shuffle") {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polyline points="16 3 21 3 21 8" />
        <line x1="4" y1="20" x2="21" y2="3" />
        <polyline points="21 16 21 21 16 21" />
        <line x1="15" y1="15" x2="21" y2="21" />
        <line x1="4" y1="4" x2="9" y2="9" />
      </svg>
    );
  }
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="17 1 21 5 17 9" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <polyline points="7 23 3 19 7 15" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
      {mode === "one" && (
        <text x="12" y="14.5" textAnchor="middle" fontSize="7.5" fill="currentColor" stroke="none" fontWeight={800}>
          1
        </text>
      )}
    </svg>
  );
}

/** 音乐播放器控制抽屉。统一采用原生 Glisse Sheet、Slider 与 SearchField，支持本地歌单与 Spotify 双擎无缝切换。 */
export default function MusicSheet() {
  const [lang] = useSiteLang();
  const isEn = lang === "en";
  const [snap, setSnap] = useState<BgmSnapshot>(EMPTY_SNAP);
  const [spQuery, setSpQuery] = useState("");
  const [cidText, setCidText] = useState("");
  const sheetRef = useRef<HTMLDialogElement>(null);
  const seekValRef = useRef(0);
  const searchTimerRef = useRef(0);

  const sync = useCallback(() => {
    const cur = bgm()?.getSnapshot?.();
    if (cur) {
      setSnap(cur);
      if (!cidText && cur.storedCid) setCidText(cur.storedCid);
    }
  }, [cidText]);

  useEffect(() => {
    sync();
    const onBeforePrep = () => {
      if (sheetRef.current?.open) sheetRef.current.close();
    };
    window.addEventListener("bgmchange", sync);
    document.addEventListener("astro:page-load", sync);
    document.addEventListener("astro:before-preparation", onBeforePrep);
    return () => {
      window.removeEventListener("bgmchange", sync);
      document.removeEventListener("astro:page-load", sync);
      document.removeEventListener("astro:before-preparation", onBeforePrep);
    };
  }, [sync]);

  // Spotify 搜索输入时手机软键盘弹出避让，并将初始焦点落在抽屉容器自身避免首按钮黑框
  useEffect(() => {
    if (!snap.open) return;
    requestAnimationFrame(() => {
      sheetRef.current?.focus({ preventScroll: true });
    });
    const vv = window.visualViewport;
    const lift = () => {
      const kb = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
      document.documentElement.style.setProperty("--yk-kb", `${kb}px`);
    };
    lift();
    vv?.addEventListener("resize", lift);
    vv?.addEventListener("scroll", lift);
    return () => {
      vv?.removeEventListener("resize", lift);
      vv?.removeEventListener("scroll", lift);
      document.documentElement.style.setProperty("--yk-kb", "0px");
    };
  }, [snap.open]);

  const progressPermille =
    snap.durSec > 0 ? Math.min(1000, Math.max(0, Math.round((snap.curSec / snap.durSec) * 1000))) : 0;
  seekValRef.current = progressPermille;

  const volPercent = snap.muted ? 0 : Math.round(snap.volume * 100);

  const handleSpQueryChange = (val: string) => {
    setSpQuery(val);
    window.clearTimeout(searchTimerRef.current);
    searchTimerRef.current = window.setTimeout(() => {
      bgm()?.searchSpotify(val);
    }, val.trim() ? 360 : 60);
  };

  return (
    <Sheet
      ref={sheetRef}
      tabIndex={-1}
      className="yk-music-sheet"
      aria-label="背景音乐控制面板"
      open={snap.open}
      onOpenChange={(o) => bgm()?.setOpen(o)}
    >
      {/* 1. 顶部专辑封面、曲目信息与功能开关 */}
      <div className="yk-music-head">
        <div
          className="yk-music-art"
          style={{ backgroundImage: snap.header.coverCss }}
          aria-hidden="true"
        />
        <div className="yk-music-meta">
          <strong>{isEn && snap.header.title === "未选择曲目" ? "No track selected" : snap.header.title}</strong>
          <span>{snap.header.artist}</span>
        </div>
        <div className="yk-music-actions">
          <button
            type="button"
            className={`yk-music-ico${snap.lyricsEnabled ? " is-active" : ""}`}
            title={isEn ? "Toggle floating lyrics" : "开关袅袅炊烟歌词"}
            aria-label={isEn ? "Toggle floating lyrics" : "开关袅袅炊烟歌词"}
            aria-pressed={snap.lyricsEnabled}
            onClick={() => bgm()?.toggleLyrics()}
          >
            <span className="yk-music-lyric-char">{isEn ? "LRC" : "词"}</span>
          </button>

          {snap.engine === "local" && (
            <button
              type="button"
              className="yk-music-ico"
              title={isEn ? MODE_LABELS_EN[snap.mode] : MODE_LABELS[snap.mode]}
              aria-label={
                isEn
                  ? `Cycle repeat mode (${MODE_LABELS_EN[snap.mode]})`
                  : `切换循环模式（当前：${MODE_LABELS[snap.mode]}）`
              }
              onClick={() => bgm()?.cycleMode()}
            >
              <ModeGlyph mode={snap.mode} />
            </button>
          )}

          <button
            type="button"
            className={`yk-music-ico yk-music-sp-toggle${snap.engine === "spotify" ? " is-spotify" : ""}`}
            title={
              snap.engine === "spotify"
                ? snap.hasLocalTracks
                  ? isEn
                    ? "Back to local playlist"
                    : "切回本地歌单"
                  : "Spotify"
                : isEn
                  ? "Switch to Spotify"
                  : "切换 Spotify 播放器"
            }
            aria-label={isEn ? "Switch audio source" : "切换音源引擎"}
            onClick={() => {
              if (snap.engine === "spotify") {
                if (snap.hasLocalTracks) bgm()?.setEngine("local");
              } else {
                bgm()?.setEngine("spotify");
              }
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.59 14.42a.62.62 0 0 1-.86.2c-2.35-1.44-5.31-1.76-8.8-.96a.62.62 0 0 1-.28-1.22c3.82-.87 7.1-.5 9.73 1.11.3.19.39.57.21.87zm1.22-2.72a.78.78 0 0 1-1.07.26c-2.69-1.65-6.79-2.13-9.97-1.17a.78.78 0 1 1-.45-1.49c3.64-1.1 8.16-.57 11.24 1.33.36.22.48.7.25 1.07zm.11-2.84C14.7 8.95 9.38 8.77 6.3 9.71a.93.93 0 1 1-.54-1.79c3.54-1.07 9.42-.87 13.14 1.34a.93.93 0 0 1-.98 1.6z" />
            </svg>
          </button>
        </div>
      </div>

      {/* 2. 原生 Glisse 凸透镜播放进度滑块 */}
      <div className="yk-music-seek">
        <Slider
          className="yk-music-slider"
          aria-label="播放进度"
          min={0}
          max={1000}
          step={1}
          value={progressPermille}
          onPointerDown={() => bgm()?.setScrubbing(true)}
          onValueChange={(v) => {
            seekValRef.current = v;
            bgm()?.previewSeek(v);
          }}
          onPointerUp={() => bgm()?.commitSeek(seekValRef.current)}
          onPointerCancel={() => bgm()?.commitSeek(seekValRef.current)}
        />
        <div className="yk-music-times">
          <span>{fmtTime(snap.curSec)}</span>
          <span>{fmtTime(snap.durSec)}</span>
        </div>
      </div>

      {/* 3. 播放控制与原生 Glisse 音量滑块 */}
      <div className="yk-music-controls">
        <div className="yk-music-transport">
          <button
            type="button"
            className="yk-music-ico"
            aria-label="上一首"
            onClick={() => bgm()?.prev()}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" />
            </svg>
          </button>

          <button
            type="button"
            className="yk-music-play"
            aria-label={snap.playing ? "暂停" : "播放"}
            onClick={() => bgm()?.togglePlay()}
          >
            {snap.playing ? (
              <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M6.5 5.5h3.5v13H6.5zm7.5 0h3.5v13H14z" />
              </svg>
            ) : (
              <svg className="ico-play-offset" width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M8 5.5v13l10.5-6.5z" />
              </svg>
            )}
          </button>

          <button
            type="button"
            className="yk-music-ico"
            aria-label="下一首"
            onClick={() => bgm()?.next()}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" />
            </svg>
          </button>
        </div>

        <div className="yk-music-vol-wrap">
          <button
            type="button"
            className="yk-music-ico is-sm"
            aria-label={snap.muted ? "取消静音" : "静音"}
            onClick={() => bgm()?.toggleMute()}
          >
            {snap.muted || volPercent === 0 ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <line x1="23" y1="9" x2="17" y2="15" />
                <line x1="17" y1="9" x2="23" y2="15" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              </svg>
            )}
          </button>

          <Slider
            className="yk-music-vol-slider"
            aria-label="音量"
            min={0}
            max={100}
            step={1}
            value={volPercent}
            onValueChange={(v) => bgm()?.setVolume(v)}
          />
        </div>
      </div>

      {/* 4A. 本地歌单列表 */}
      {snap.engine === "local" && (
        <ol className="yk-music-list" aria-label="本地播放列表">
          {snap.localTracks.map((t, i) => (
            <li key={`${t.title}-${i}`}>
              <button
                type="button"
                className={`yk-music-row${i === snap.localIdx ? " is-current" : ""}`}
                onClick={() => bgm()?.pickLocal(i)}
              >
                <span className="yk-music-row-title">{t.title}</span>
                {t.artist && <span className="yk-music-row-artist">{t.artist}</span>}
              </button>
            </li>
          ))}
        </ol>
      )}

      {/* 4B. Spotify PKCE 登录与曲库搜索区 */}
      {snap.engine === "spotify" && (
        <div className="yk-music-sp">
          {!snap.spAuthed ? (
            <div className="yk-music-sp-guest">
              <p className={`yk-music-sp-hint${snap.spStatusErr ? " is-err" : ""}`}>
                {snap.spStatus ||
                  (isEn
                    ? "Connect Spotify Premium to search tracks and keep playing across pages."
                    : "连接 Spotify Premium 账号，即可在站内搜索曲库并跨页续播。")}
              </p>
              {!snap.hasSiteCid && (
                <div className="yk-music-sp-cid">
                  <Input
                    size="md"
                    placeholder={isEn ? "Enter Spotify Client ID" : "填入 Spotify Client ID"}
                    aria-label="Spotify Client ID"
                    value={cidText}
                    onValueChange={(v) => {
                      setCidText(v);
                      bgm()?.setManualCid(v);
                    }}
                  />
                </div>
              )}
              <div className="yk-music-sp-foot">
                <Button
                  variant="filled"
                  tint="#1db954"
                  size="md"
                  onClick={() => bgm()?.loginSpotify(cidText)}
                >
                  {isEn ? "Connect Spotify" : "登录 Spotify"}
                </Button>
                {snap.hasLocalTracks && (
                  <button
                    type="button"
                    className="yk-music-link-btn"
                    onClick={() => bgm()?.setEngine("local")}
                  >
                    {isEn ? "Local playlist" : "返回本地歌单"}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="yk-music-sp-authed">
              <div className="yk-music-sp-bar">
                <SearchField
                  size="md"
                  placeholder={isEn ? "Search Spotify songs or artists…" : "搜索 Spotify 歌曲或歌手…"}
                  aria-label={isEn ? "Search Spotify tracks" : "搜索 Spotify 曲目"}
                  value={spQuery}
                  onValueChange={handleSpQueryChange}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      window.clearTimeout(searchTimerRef.current);
                      bgm()?.searchSpotify(spQuery);
                    }
                  }}
                />
                <button
                  type="button"
                  className="yk-music-link-btn"
                  title={isEn ? "Disconnect Spotify" : "退出 Spotify 连接"}
                  onClick={() => {
                    setSpQuery("");
                    bgm()?.logoutSpotify();
                  }}
                >
                  {isEn ? "Log out" : "断开"}
                </button>
              </div>

              {snap.spStatus && (
                <div className={`yk-music-sp-status${snap.spStatusErr ? " is-err" : ""}`}>
                  {snap.spStatus}
                </div>
              )}

              <ol className="yk-music-list yk-music-sp-list" aria-label="Spotify 曲目">
                {snap.spTracks.length === 0 ? (
                  <li className="yk-music-empty">
                    {isEn ? "Type a song or artist to search Spotify" : "输入歌名或歌手即可搜索 Spotify 曲库"}
                  </li>
                ) : (
                  snap.spTracks.map((t, i) => (
                    <li key={t.uri || `${t.title}-${i}`}>
                      <button
                        type="button"
                        className={`yk-music-row${t.uri && t.uri === snap.spCurrentUri ? " is-current" : ""}`}
                        onClick={() => bgm()?.pickSpotify(i)}
                      >
                        {t.cover ? (
                          <img className="yk-music-thumb" src={t.cover} alt="" loading="lazy" />
                        ) : (
                          <span className="yk-music-thumb" style={{ background: t.coverCss }} />
                        )}
                        <span className="yk-music-row-title">{t.title}</span>
                        {t.artist && <span className="yk-music-row-artist">{t.artist}</span>}
                      </button>
                    </li>
                  ))
                )}
              </ol>
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
