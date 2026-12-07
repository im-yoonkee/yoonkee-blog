// 常驻液态玻璃双模播放器桥接引擎（本地歌单 + Spotify Web Playback SDK PKCE 双擎 · 对接原生 Glisse MusicSheet）

import { createBubbleLyricStage, fetchSyncedLyrics } from "./lyrics.js";
import { createSpotifyController, getStoredClientId, setStoredClientId } from "./spotify-sdk.js";

const PREF_KEY = "yoonkee.bgm.prefs";

const COVER_GRADIENTS = [
  "linear-gradient(135deg, #8ec5fc 0%, #e0c3fc 100%)",
  "linear-gradient(135deg, #a1c4fd 0%, #c2e9fb 55%, #fbc2eb 100%)",
  "linear-gradient(135deg, #f6d365 0%, #fda085 100%)",
  "linear-gradient(135deg, #84fab0 0%, #8fd3f4 100%)",
  "linear-gradient(135deg, #a18cd1 0%, #fbc2eb 100%)",
];

function coverCssFor(track, idx = 0) {
  if (track?.cover?.trim()) {
    return `url("${track.cover.trim().replace(/"/g, "%22")}")`;
  }
  const seed = [...String(track?.title || idx)].reduce((s, c) => s + c.charCodeAt(0), 0);
  return COVER_GRADIENTS[seed % COVER_GRADIENTS.length];
}

export function mountBgmPlayer() {
  const root = document.querySelector("[data-bgm-root]");
  if (!root) return;
  if (root.dataset.bgmBooted === "1") {
    root._syncFromSeed?.();
    return;
  }
  root.dataset.bgmBooted = "1";

  const readSeed = () => {
    try {
      const raw = JSON.parse(document.getElementById("bgm-tracks-seed")?.textContent || "{}");
      if (Array.isArray(raw)) {
        return { tracks: raw.filter((t) => Boolean(t?.src?.trim())), spotifyClientId: "" };
      }
      const tracks = Array.isArray(raw?.tracks) ? raw.tracks.filter((t) => Boolean(t?.src?.trim())) : [];
      return { tracks, spotifyClientId: String(raw?.spotifyClientId || "").trim() };
    } catch {
      return { tracks: [], spotifyClientId: "" };
    }
  };

  let seed = readSeed();
  let tracks = seed.tracks;
  let siteSpotifyCid = seed.spotifyClientId;

  const controller = new AbortController();
  const { signal } = controller;

  // 使用独立于 <body> DOM 树的常驻 Audio 单例，避免跨页交换 <body> 时中断音频；首屏不抢占带宽预拉音频流
  const audio = window.__yoonkeeBgmAudio || (window.__yoonkeeBgmAudio = new Audio());
  audio.preload = "none";

  function ensureLyricFont() {
    if (document.getElementById("yk-lyric-font")) return;
    const link = document.createElement("link");
    link.id = "yk-lyric-font";
    link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?family=LXGW+WenKai+TC:wght@400;700&family=Ma+Shan+Zheng&display=swap";
    document.head.appendChild(link);
  }

  const pill = root.querySelector("[data-bgm-pill]");
  const pillMain = root.querySelector("[data-bgm-pill-main]");
  const pillToggle = root.querySelector("[data-bgm-pill-toggle]");
  const pillArt = root.querySelector("[data-bgm-pill-art]");
  const pillTitle = root.querySelector("[data-bgm-pill-title]");
  const lyricStageEl = root.querySelector("[data-bgm-lyric-stage]");

  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(PREF_KEY) || "{}"); } catch {}

  const state = {
    engine: tracks.length > 0 ? "local" : "spotify",
    idx: tracks.length ? Math.min(Math.max(0, Number(saved.idx) || 0), tracks.length - 1) : 0,
    volume: typeof saved.volume === "number" ? Math.min(1, Math.max(0.05, saved.volume)) : 0.65,
    muted: false,
    mode: ["list", "one", "shuffle"].includes(saved.mode) ? saved.mode : "list",
    lyricsEnabled: saved.lyrics !== false,
    lyricKey: "",
    lyricReqId: 0,
    lyricTimer: 0,
    playing: false,
    open: false,
    hovering: false,
    scrubbing: false,
    pausedByVideo: false,
    collapseTimer: 0,
    fadeRaf: 0,
    curSec: 0,
    durSec: 0,
    header: {
      title: "未选择曲目",
      artist: "—",
      coverCss: COVER_GRADIENTS[0],
    },
    spTracks: [],
    spCurrentTrack: null,
    spPosMs: 0,
    spDurMs: 0,
    spSyncedAt: 0,
    spTickTimer: 0,
    spStatus: "",
    spStatusErr: false,
  };

  function emitChange() {
    window.dispatchEvent(new CustomEvent("bgmchange"));
  }

  function hasUrlAuthParams() {
    const p = new URLSearchParams(location.search);
    return p.has("code") || p.has("sp_start_login") || p.has("error");
  }

  function refreshVisibility() {
    const anyAvailable =
      tracks.length > 0 ||
      Boolean(siteSpotifyCid) ||
      Boolean(getStoredClientId()) ||
      sp.hasSession() ||
      hasUrlAuthParams();
    root.hidden = !anyAvailable;
  }

  function savePrefs() {
    try {
      localStorage.setItem(
        PREF_KEY,
        JSON.stringify({ idx: state.idx, volume: state.volume, mode: state.mode, lyrics: state.lyricsEnabled }),
      );
    } catch {}
  }

  // ──── 袅袅炊烟歌词舞台与同步时钟 ────
  const lyricStage = lyricStageEl ? createBubbleLyricStage(lyricStageEl) : null;
  lyricStage?.setEnabled(state.lyricsEnabled);

  function currentPlaybackPosMs() {
    if (state.engine === "spotify") {
      if (!state.spCurrentTrack) return 0;
      const extra = state.playing ? performance.now() - state.spSyncedAt : 0;
      return Math.min(state.spDurMs || Infinity, Math.max(0, state.spPosMs + extra));
    }
    return Math.max(0, (audio.currentTime || 0) * 1000);
  }

  function syncLyricClock() {
    window.clearInterval(state.lyricTimer);
    if (state.playing && state.lyricsEnabled) {
      lyricStage?.tick(currentPlaybackPosMs());
      state.lyricTimer = window.setInterval(() => {
        if (!state.playing || !state.lyricsEnabled) return;
        lyricStage?.tick(currentPlaybackPosMs());
      }, 60);
    }
  }

  async function ensureLyricsLoaded(forceReload = false) {
    if (!lyricStage || !state.lyricsEnabled || !state.playing) return;
    ensureLyricFont();

    let title = "";
    let artist = "";
    let durationSec = 0;

    if (state.engine === "spotify") {
      if (!state.spCurrentTrack) {
        state.lyricKey = "";
        lyricStage.clearAll(false);
        return;
      }
      title = state.spCurrentTrack.title || "";
      artist = state.spCurrentTrack.artist || "";
      durationSec = (state.spDurMs || state.spCurrentTrack.durationMs || 0) / 1000;
    } else {
      const t = tracks[state.idx];
      if (!t) {
        state.lyricKey = "";
        lyricStage.clearAll(false);
        return;
      }
      title = t.title || "";
      artist = t.artist || "";
      durationSec = Number.isFinite(audio.duration) ? audio.duration : 0;
    }

    const key = `${state.engine}:${title}|${artist}`;
    if (!forceReload && key === state.lyricKey && lyricStage.hasLyrics()) return;
    state.lyricKey = key;
    const reqId = ++state.lyricReqId;

    const lines = await fetchSyncedLyrics({ title, artist, durationSec });
    if (reqId !== state.lyricReqId) return;
    lyricStage.setLyrics(lines);
    if (state.playing) {
      lyricStage.tick(currentPlaybackPosMs());
      syncLyricClock();
    }
  }

  // ──── 4 秒自动轻收圆珠控制 ────
  function setPillExpanded() {
    window.clearTimeout(state.collapseTimer);
    root.dataset.state = "expanded";
  }

  function scheduleCompact(delayMs = 4000) {
    window.clearTimeout(state.collapseTimer);
    if (!state.playing && !root.dataset.hasStarted) {
      root.dataset.state = "idle";
      return;
    }
    if (state.open || state.hovering) return;
    state.collapseTimer = window.setTimeout(() => {
      if (!state.open && !state.hovering) {
        root.dataset.state = state.playing ? "compact" : "idle";
      }
    }, delayMs);
  }

  function updateProgressUi(curSec, durSec) {
    if (state.scrubbing) return;
    state.curSec = Number.isFinite(curSec) && curSec >= 0 ? curSec : 0;
    state.durSec = Number.isFinite(durSec) && durSec >= 0 ? durSec : 0;
    const p = state.durSec > 0 ? Math.min(1, Math.max(0, state.curSec / state.durSec)) : 0;
    root.style.setProperty("--bgm-p", p.toFixed(4));
    if (state.open) emitChange();
  }

  function setHeaderMeta(track, fallbackIdx = 0, fallbackArtist = "纯音乐") {
    const bg = coverCssFor(track, fallbackIdx);
    if (pillArt) pillArt.style.backgroundImage = bg;
    if (pillTitle) pillTitle.textContent = track?.title || "播放音乐";
    state.header = {
      title: track?.title || "未选择曲目",
      artist: track?.artist || fallbackArtist,
      coverCss: bg,
    };
  }

  function setSpNotice(msg, isErr = false) {
    state.spStatus = msg || "";
    state.spStatusErr = Boolean(isErr);
    emitChange();
  }

  function syncSpotifyTick() {
    window.clearInterval(state.spTickTimer);
    if (state.engine === "spotify" && state.playing) {
      state.spTickTimer = window.setInterval(() => {
        if (state.engine !== "spotify" || !state.playing || state.scrubbing) return;
        const elapsed = performance.now() - state.spSyncedAt;
        const curMs = Math.min(state.spDurMs || 0, state.spPosMs + elapsed);
        updateProgressUi(curMs / 1000, (state.spDurMs || 0) / 1000);
      }, 250);
    }
  }

  const sp = createSpotifyController({
    getClientId: () => siteSpotifyCid,
    initialVolume: state.muted ? 0 : state.volume,
    onStatus: (msg) => {
      if (msg === "Spotify 已就绪") setSpNotice("", false);
      else setSpNotice(msg, false);
    },
    onReady: async () => {
      setSpNotice("", false);
      if (!state.spTracks.length) {
        try {
          const recent = await sp.fetchRecentTracks();
          if (recent.length && !state.spTracks.length) {
            state.spTracks = recent;
            if (state.engine === "spotify" && !state.spCurrentTrack) {
              setHeaderMeta(recent[0], 0, recent[0].artist || "Spotify");
            }
            emitChange();
          }
        } catch {}
      }
    },
    onState: ({ paused, positionMs, durationMs, track }) => {
      state.spCurrentTrack = track;
      state.spPosMs = positionMs;
      state.spDurMs = durationMs;
      state.spSyncedAt = performance.now();

      if (state.engine !== "spotify" && !paused) {
        audio.pause();
        setEngine("spotify", false);
      }

      if (state.engine === "spotify") {
        root.dataset.hasStarted = "1";
        const wasPlaying = state.playing;
        state.playing = !paused;
        root.classList.toggle("is-playing", state.playing);
        if (track) setHeaderMeta(track, 0, track.artist || "Spotify");
        updateProgressUi(positionMs / 1000, durationMs / 1000);
        syncSpotifyTick();
        ensureLyricsLoaded(false);
        syncLyricClock();
        if (state.playing && !wasPlaying) {
          setPillExpanded();
          scheduleCompact(4000);
        } else if (!state.playing && wasPlaying) {
          scheduleCompact(2200);
        }
        emitChange();
      }
    },
    onError: (msg) => {
      setSpNotice(msg, true);
    },
  });

  // ──── 本地音频控制 ────
  function fadeAudioTo(targetVol, durationMs = 280, onDone) {
    cancelAnimationFrame(state.fadeRaf);
    const startVol = audio.volume;
    const diff = targetVol - startVol;
    if (Math.abs(diff) < 0.01 || durationMs <= 0) {
      audio.volume = Math.max(0, Math.min(1, targetVol));
      onDone?.();
      return;
    }
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / durationMs);
      const eased = 1 - Math.pow(1 - p, 2);
      audio.volume = Math.max(0, Math.min(1, startVol + diff * eased));
      if (p < 1) state.fadeRaf = requestAnimationFrame(step);
      else onDone?.();
    };
    state.fadeRaf = requestAnimationFrame(step);
  }

  function syncMediaSession() {
    if (!("mediaSession" in navigator) || state.engine !== "local") return;
    const t = tracks[state.idx];
    if (!t) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title || "背景音乐",
        artist: t.artist || "",
        artwork: t.cover ? [{ src: t.cover, sizes: "512x512" }] : [],
      });
      navigator.mediaSession.setActionHandler("play", () => playCurrent());
      navigator.mediaSession.setActionHandler("pause", () => pauseCurrent());
      navigator.mediaSession.setActionHandler("previoustrack", () => switchTrack(-1));
      navigator.mediaSession.setActionHandler("nexttrack", () => switchTrack(1));
    } catch {}
  }

  function applyLocalTrackMeta(loadSrc = false) {
    const t = tracks[state.idx];
    if (!t) return;
    if (state.engine === "local") {
      setHeaderMeta(t, state.idx, "本地歌单");
    }
    if (loadSrc) {
      const targetUrl = new URL(t.src, location.origin).href;
      if (audio.src !== targetUrl) {
        audio.src = t.src;
        if (state.engine === "local") updateProgressUi(0, 0);
      }
    }
    syncMediaSession();
    emitChange();
  }

  function setEngine(nextEngine, pauseOther = true) {
    if (nextEngine === "local" && !tracks.length) return;
    state.engine = nextEngine;
    root.dataset.engine = nextEngine;

    if (nextEngine === "spotify") {
      if (pauseOther && !audio.paused) {
        fadeAudioTo(0, 180, () => audio.pause());
      }
      if (state.spCurrentTrack) {
        setHeaderMeta(state.spCurrentTrack, 0, state.spCurrentTrack.artist || "Spotify");
        updateProgressUi(state.spPosMs / 1000, state.spDurMs / 1000);
      } else {
        state.playing = false;
        root.classList.remove("is-playing");
        setHeaderMeta(
          { title: "Spotify", artist: sp.hasSession() ? "选择曲目或搜索播放" : "未连接账号", cover: "" },
          1,
          "Spotify",
        );
        updateProgressUi(0, 0);
      }
      if (sp.hasSession() && !sp.isReady()) {
        sp.connectPlayer().catch(() => {});
      }
      syncSpotifyTick();
      ensureLyricsLoaded(true);
      syncLyricClock();
    } else {
      if (pauseOther) {
        try { sp.pause(); } catch {}
      }
      window.clearInterval(state.spTickTimer);
      state.playing = !audio.paused;
      root.classList.toggle("is-playing", state.playing);
      applyLocalTrackMeta(state.playing);
      updateProgressUi(audio.currentTime || 0, audio.duration || 0);
      if (state.playing) ensureLyricsLoaded(true);
      syncLyricClock();
    }
    emitChange();
  }

  function setSheetOpen(nextOpen) {
    if (state.open === nextOpen) return;
    state.open = nextOpen;
    root.classList.toggle("is-open", nextOpen);
    pillMain?.setAttribute("aria-expanded", nextOpen ? "true" : "false");
    if (nextOpen) {
      setPillExpanded();
    } else {
      scheduleCompact(state.playing ? 3200 : 800);
    }
    emitChange();
  }

  async function playCurrent() {
    state.pausedByVideo = false;
    if (state.engine === "spotify") {
      if (!sp.hasSession()) {
        setSheetOpen(true);
        return;
      }
      await sp.activate();
      if (state.spCurrentTrack) {
        await sp.resume();
      } else if (state.spTracks.length) {
        await sp.playUris(state.spTracks.map((t) => t.uri), 0);
      } else {
        setSheetOpen(true);
      }
      return;
    }

    if (!tracks.length) {
      setEngine("spotify");
      setSheetOpen(true);
      return;
    }

    applyLocalTrackMeta(true);
    root.dataset.hasStarted = "1";
    audio.muted = state.muted;
    audio.volume = 0.01;
    try {
      await audio.play();
      state.playing = true;
      root.classList.add("is-playing");
      setPillExpanded();
      fadeAudioTo(state.muted ? 0 : state.volume, 300);
      ensureLyricsLoaded(false);
      syncLyricClock();
      scheduleCompact(4000);
      emitChange();
    } catch {
      state.playing = false;
      root.classList.remove("is-playing");
      emitChange();
    }
  }

  function pauseCurrent(byVideo = false) {
    state.pausedByVideo = byVideo;
    if (state.engine === "spotify") {
      state.playing = false;
      root.classList.remove("is-playing");
      syncSpotifyTick();
      syncLyricClock();
      sp.pause();
      if (!state.open && !state.hovering) scheduleCompact(byVideo ? 800 : 2200);
      emitChange();
      return;
    }

    state.playing = false;
    root.classList.remove("is-playing");
    syncLyricClock();
    emitChange();
    fadeAudioTo(0, 240, () => {
      audio.pause();
      if (!state.open && !state.hovering) {
        scheduleCompact(byVideo ? 800 : 2200);
      }
    });
  }

  function togglePlay() {
    if (state.playing) pauseCurrent(false);
    else playCurrent();
  }

  function switchTrack(delta, explicitIdx = null) {
    if (state.engine === "spotify") {
      if (delta < 0) sp.previousTrack();
      else sp.nextTrack();
      return;
    }
    if (!tracks.length) return;
    let next = explicitIdx;
    if (next === null) {
      if (state.mode === "shuffle" && tracks.length > 1) {
        do { next = Math.floor(Math.random() * tracks.length); } while (next === state.idx);
      } else {
        next = (state.idx + delta + tracks.length) % tracks.length;
      }
    }
    state.idx = next;
    savePrefs();
    if (state.playing) {
      fadeAudioTo(0, 160, () => {
        applyLocalTrackMeta(true);
        playCurrent();
      });
    } else {
      applyLocalTrackMeta(true);
      playCurrent();
    }
  }

  // ──── 左下角胶囊三态交互 ────
  pillMain?.addEventListener("click", () => {
    if (!state.playing && !root.dataset.hasStarted) {
      if (tracks.length > 0 && state.engine === "local") {
        playCurrent();
      } else {
        setSheetOpen(true);
      }
      return;
    }
    if (root.dataset.state === "compact" && !state.open) {
      setPillExpanded();
      scheduleCompact(4000);
      return;
    }
    setSheetOpen(!state.open);
  }, { signal });

  pillToggle?.addEventListener("click", (e) => {
    e.stopPropagation();
    togglePlay();
  }, { signal });

  pill?.addEventListener("pointerenter", (e) => {
    if (e.pointerType !== "mouse") return;
    state.hovering = true;
    if (state.playing || root.dataset.hasStarted) setPillExpanded();
  }, { signal });

  pill?.addEventListener("pointerleave", (e) => {
    if (e.pointerType !== "mouse") return;
    state.hovering = false;
    scheduleCompact(2400);
  }, { signal });

  // ──── 原生音频进度与结束事件 ────
  audio.addEventListener("loadedmetadata", () => {
    if (state.engine === "local") {
      state.durSec = Number.isFinite(audio.duration) ? audio.duration : 0;
      if (!lyricStage?.hasLyrics()) ensureLyricsLoaded(true);
      if (state.open) emitChange();
    }
  }, { signal });

  audio.addEventListener("timeupdate", () => {
    if (state.engine !== "local" || state.scrubbing) return;
    updateProgressUi(audio.currentTime || 0, audio.duration || 0);
  }, { signal });

  audio.addEventListener("ended", () => {
    if (state.engine !== "local") return;
    if (state.mode === "one" || tracks.length === 1) {
      audio.currentTime = 0;
      playCurrent();
    } else {
      switchTrack(1);
    }
  }, { signal });

  // ──── 全站视频播放自动礼貌避让 ────
  const hasActiveAudibleVideo = () =>
    [...document.querySelectorAll("video")].some((v) => !v.paused && !v.ended && !v.muted);

  document.addEventListener("play", (e) => {
    if (e.target instanceof HTMLVideoElement && !e.target.muted && state.playing) {
      pauseCurrent(true);
    }
  }, { capture: true, signal });

  const tryResumeAfterVideo = () => {
    if (state.pausedByVideo && !hasActiveAudibleVideo()) {
      playCurrent();
    }
  };
  document.addEventListener("pause", (e) => {
    if (e.target instanceof HTMLVideoElement) window.setTimeout(tryResumeAfterVideo, 150);
  }, { capture: true, signal });
  document.addEventListener("ended", (e) => {
    if (e.target instanceof HTMLVideoElement) window.setTimeout(tryResumeAfterVideo, 150);
  }, { capture: true, signal });
  document.addEventListener("astro:after-swap", tryResumeAfterVideo, { signal });

  // ──── 暴露给 Glisse MusicSheet 的控制与快照桥接接口 ────
  window.__bgm = {
    getSnapshot() {
      return {
        open: state.open,
        engine: state.engine,
        playing: state.playing,
        muted: state.muted,
        volume: state.volume,
        mode: state.mode,
        lyricsEnabled: state.lyricsEnabled,
        curSec: state.curSec,
        durSec: state.durSec,
        hasLocalTracks: tracks.length > 0,
        hasSiteCid: Boolean(siteSpotifyCid),
        storedCid: getStoredClientId(),
        spAuthed: sp.hasSession(),
        spStatus: state.spStatus,
        spStatusErr: state.spStatusErr,
        header: { ...state.header },
        localTracks: tracks.map((t, i) => ({
          title: t.title || `曲目 ${i + 1}`,
          artist: t.artist || "",
          cover: t.cover || "",
          coverCss: coverCssFor(t, i),
        })),
        localIdx: state.idx,
        spTracks: state.spTracks.map((t, i) => ({
          title: t.title || `Track ${i + 1}`,
          artist: t.artist || "",
          cover: t.cover || "",
          coverCss: coverCssFor(t, i),
          uri: t.uri || "",
        })),
        spCurrentUri: state.spCurrentTrack?.uri || "",
      };
    },
    setOpen: setSheetOpen,
    togglePlay,
    prev: () => switchTrack(-1),
    next: () => switchTrack(1),
    cycleMode() {
      const order = ["list", "one", "shuffle"];
      state.mode = order[(order.indexOf(state.mode) + 1) % order.length];
      savePrefs();
      emitChange();
    },
    toggleLyrics() {
      state.lyricsEnabled = !state.lyricsEnabled;
      lyricStage?.setEnabled(state.lyricsEnabled);
      savePrefs();
      if (state.lyricsEnabled) {
        ensureLyricsLoaded(true);
        syncLyricClock();
      } else {
        window.clearInterval(state.lyricTimer);
      }
      emitChange();
    },
    setScrubbing(on) {
      state.scrubbing = Boolean(on);
    },
    previewSeek(ratio0to1000) {
      state.scrubbing = true;
      const p = Math.min(1, Math.max(0, Number(ratio0to1000) / 1000));
      root.style.setProperty("--bgm-p", p.toFixed(4));
      const dur = state.engine === "spotify" ? (state.spDurMs || 0) / 1000 : audio.duration || 0;
      state.curSec = dur > 0 ? p * dur : 0;
      state.durSec = dur;
      emitChange();
    },
    commitSeek(ratio0to1000) {
      const p = Math.min(1, Math.max(0, Number(ratio0to1000) / 1000));
      state.scrubbing = false;
      if (state.engine === "spotify") {
        if (state.spDurMs > 0) {
          const targetMs = p * state.spDurMs;
          state.spPosMs = targetMs;
          state.spSyncedAt = performance.now();
          state.curSec = targetMs / 1000;
          sp.seek(targetMs);
        }
        emitChange();
        return;
      }
      const dur = audio.duration || 0;
      if (dur > 0) {
        audio.currentTime = p * dur;
        state.curSec = audio.currentTime;
      }
      emitChange();
    },
    setVolume(vol0to100) {
      state.volume = Math.min(1, Math.max(0, Number(vol0to100) / 100));
      state.muted = state.volume === 0;
      audio.muted = state.muted;
      audio.volume = state.volume;
      sp.setVolume(state.muted ? 0 : state.volume);
      root.classList.toggle("is-muted", state.muted);
      savePrefs();
      emitChange();
    },
    toggleMute() {
      state.muted = !state.muted;
      audio.muted = state.muted;
      sp.setVolume(state.muted ? 0 : state.volume);
      root.classList.toggle("is-muted", state.muted);
      emitChange();
    },
    pickLocal(idx) {
      if (state.engine !== "local") setEngine("local");
      if (idx === state.idx) togglePlay();
      else switchTrack(0, idx);
    },
    setEngine(eng) {
      setEngine(eng);
    },
    setManualCid(cid) {
      setStoredClientId(cid);
    },
    async loginSpotify(manualCid = "") {
      try {
        setSpNotice("正在跳转至 Spotify 授权…", false);
        await sp.startLogin(manualCid.trim());
      } catch (err) {
        setSpNotice(err?.message || "登录发起失败", true);
      }
    },
    logoutSpotify() {
      sp.disconnect();
      state.spCurrentTrack = null;
      state.spTracks = [];
      state.playing = false;
      root.classList.remove("is-playing");
      window.clearInterval(state.spTickTimer);
      setSpNotice("已断开 Spotify 连接", false);
      if (tracks.length > 0) setEngine("local", false);
      else refreshVisibility();
      emitChange();
    },
    async searchSpotify(query) {
      const q = String(query || "").trim();
      if (!q) {
        try {
          const recent = await sp.fetchRecentTracks();
          state.spTracks = recent;
          setSpNotice("", false);
        } catch {}
        return;
      }
      setSpNotice(`正在搜索「${q}」…`, false);
      try {
        const items = await sp.searchTracks(q);
        state.spTracks = items;
        setSpNotice(items.length ? "" : "未找到匹配的 Spotify 歌曲", false);
      } catch (err) {
        setSpNotice(err?.message || "搜索失败", true);
      }
    },
    async pickSpotify(idx) {
      const chosen = state.spTracks[idx];
      if (!chosen) return;
      if (!audio.paused) fadeAudioTo(0, 150, () => audio.pause());
      if (chosen.uri === state.spCurrentTrack?.uri) {
        togglePlay();
        return;
      }
      setSpNotice(`正在播放 ${chosen.title}…`, false);
      try {
        await sp.playUris(state.spTracks.map((t) => t.uri), idx);
        setSpNotice("", false);
      } catch (err) {
        setSpNotice(err?.message || "播放失败", true);
      }
    },
  };

  // ──── 跨页路由更新歌单与配置同步 ────
  root._syncFromSeed = () => {
    const fresh = readSeed();
    siteSpotifyCid = fresh.spotifyClientId;
    const curSrc = tracks[state.idx]?.src;
    tracks = fresh.tracks;
    refreshVisibility();
    if (tracks.length) {
      const hitIdx = curSrc ? tracks.findIndex((t) => t.src === curSrc) : -1;
      state.idx = hitIdx >= 0 ? hitIdx : Math.min(state.idx, tracks.length - 1);
      if (state.engine === "local") applyLocalTrackMeta(!state.playing);
    } else if (state.engine === "local") {
      if (!audio.paused) audio.pause();
      setEngine("spotify", false);
    }
    emitChange();
  };

  // ──── 启动初始化与 PKCE 授权回调拦截 ────
  refreshVisibility();
  if (tracks.length > 0) {
    setEngine("local", false);
  } else {
    setEngine("spotify", false);
  }

  sp.handleUrlCallback()
    .then(({ handled, shouldOpen }) => {
      refreshVisibility();
      if (handled) {
        setEngine("spotify", true);
        if (shouldOpen) setSheetOpen(true);
      }
    })
    .catch((err) => {
      refreshVisibility();
      setEngine("spotify", false);
      setSheetOpen(true);
      setSpNotice(err?.message || "Spotify 授权失败", true);
    });
}
