// 全站跨页持久化音乐播放器核心状态机（统一驱动 /tools/music 独立页面与左下角迷你续播胶囊，共享单一 <audio> 实例）
// 严格遵循：点击音质按需取链 -> 强制通过 /api/music/proxy 流式代理转发 -> <audio> 播放。

import {
  getQualityBadge,
  getSourceLabel,
  normalizeQualities,
} from "../music/config.js";

const PREF_KEY = "yoonkee.bgm.prefs";

const COVER_GRADIENTS = [
  "linear-gradient(135deg, #8ec5fc 0%, #e0c3fc 100%)",
  "linear-gradient(135deg, #a1c4fd 0%, #c2e9fb 55%, #fbc2eb 100%)",
  "linear-gradient(135deg, #f6d365 0%, #fda085 100%)",
  "linear-gradient(135deg, #84fab0 0%, #8fd3f4 100%)",
  "linear-gradient(135deg, #a18cd1 0%, #fbc2eb 100%)",
];

function coverCssFor(seedStr = "") {
  const seed = [...String(seedStr || "music")].reduce((s, c) => s + c.charCodeAt(0), 0);
  return COVER_GRADIENTS[seed % COVER_GRADIENTS.length];
}

export function buildProxyStreamUrl(rawUrl) {
  const clean = String(rawUrl || "").trim();
  if (!clean) return "";
  if (clean.startsWith("/api/music/proxy?") || clean.includes("/api/music/proxy?url=")) {
    return clean;
  }
  return `/api/music/proxy?url=${encodeURIComponent(clean)}`;
}

function isOnMusicToolPage() {
  if (typeof window === "undefined") return false;
  const p = window.location.pathname.replace(/\/$/, "");
  return p === "/tools/music";
}

export function mountBgmPlayer() {
  const root = document.querySelector("[data-bgm-root]");
  if (!root) return;

  const syncRouteVisibility = () => {
    const onDedicatedPage = isOnMusicToolPage();
    root.dataset.onMusicPage = onDedicatedPage ? "1" : "0";
  };

  if (root.dataset.bgmBooted === "1") {
    syncRouteVisibility();
    return;
  }
  root.dataset.bgmBooted = "1";

  const controller = new AbortController();
  const { signal } = controller;

  /** @type {HTMLAudioElement} */
  const domAudio = root.querySelector("[data-bgm-audio]");
  const audio = domAudio || window.__yoonkeeBgmAudio || new Audio();
  window.__yoonkeeBgmAudio = audio;
  audio.preload = "none";

  const pill = root.querySelector("[data-bgm-pill]");
  const pillMain = root.querySelector("[data-bgm-pill-main]");
  const pillToggle = root.querySelector("[data-bgm-pill-toggle]");
  const pillArt = root.querySelector("[data-bgm-pill-art]");
  const pillTitle = root.querySelector("[data-bgm-pill-title]");
  const navLink = root.querySelector("[data-bgm-nav-link]");

  function navigateToMusicRoom() {
    if (isOnMusicToolPage()) return;
    if (navLink instanceof HTMLAnchorElement) {
      navLink.click();
      return;
    }
    window.location.href = "/tools/music";
  }

  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(PREF_KEY) || "{}");
  } catch {}

  const state = {
    keyword: "",
    searchStatus: "idle", // "idle" | "loading" | "success" | "empty" | "error"
    searchError: "",
    results: [],
    resolvingKey: "", // "${source}:${id}:${quality}"
    playError: "",
    loadingAudio: false,
    playing: false,
    volume: typeof saved.volume === "number" ? Math.min(1, Math.max(0.05, saved.volume)) : 0.75,
    muted: false,
    loopMode: saved.loopMode === "one" ? "one" : "list", // "list" | "one"
    curSec: 0,
    durSec: 0,
    hovering: false,
    scrubbing: false,
    pausedByVideo: false,
    collapseTimer: 0,
    fadeRaf: 0,
    searchAbort: null,
    urlReqSeq: 0,
    currentTrack: null, // { id, name, singer, albumName, interval, source, sourceLabel, quality, qualityBadge, streamUrl, rawUrl, coverCss }
    header: {
      title: "未选择曲目",
      artist: "—",
      coverCss: COVER_GRADIENTS[0],
    },
  };

  audio.volume = state.volume;

  function emitChange() {
    window.dispatchEvent(new CustomEvent("bgmchange"));
  }

  function savePrefs() {
    try {
      localStorage.setItem(
        PREF_KEY,
        JSON.stringify({
          volume: state.volume,
          loopMode: state.loopMode,
        }),
      );
    } catch {}
  }

  // ──── 左下角胶囊三态展开/轻收控制 ────
  function setPillExpanded() {
    window.clearTimeout(state.collapseTimer);
    root.dataset.state = "expanded";
  }

  function scheduleCompact(delayMs = 4000) {
    window.clearTimeout(state.collapseTimer);
    if (!state.playing && !state.currentTrack) {
      root.dataset.state = "idle";
      return;
    }
    if (state.hovering) return;
    state.collapseTimer = window.setTimeout(() => {
      if (!state.hovering) {
        root.dataset.state = state.playing ? "compact" : "idle";
      }
    }, delayMs);
  }

  function syncPillHeader() {
    const tr = state.currentTrack;
    if (!tr) {
      if (pillArt) pillArt.style.backgroundImage = COVER_GRADIENTS[0];
      if (pillTitle) pillTitle.textContent = "搜索音乐";
      state.header = {
        title: "未选择曲目",
        artist: "搜索并选择音质播放",
        coverCss: COVER_GRADIENTS[0],
      };
      return;
    }
    const label = `${tr.name} · ${tr.qualityBadge}`;
    if (pillArt) {
      const rawPic = typeof tr.pic === "string" ? tr.pic.trim() : "";
      const safePic =
        rawPic && window.location.protocol === "https:" && rawPic.startsWith("http://")
          ? `/api/music/proxy?url=${encodeURIComponent(rawPic)}`
          : rawPic;
      pillArt.style.backgroundImage = safePic
        ? `url(${JSON.stringify(safePic)}), ${tr.coverCss}`
        : tr.coverCss;
      pillArt.style.backgroundSize = "cover";
      pillArt.style.backgroundPosition = "center";
    }
    if (pillTitle) pillTitle.textContent = label;
    state.header = {
      title: tr.name,
      artist: `${tr.singer} · ${tr.qualityBadge}`,
      coverCss: tr.coverCss,
    };
  }

  function updateProgressUi(curSec, durSec) {
    if (state.scrubbing) return;
    state.curSec = Number.isFinite(curSec) && curSec >= 0 ? curSec : 0;
    state.durSec = Number.isFinite(durSec) && durSec >= 0 ? durSec : 0;
    const p = state.durSec > 0 ? Math.min(1, Math.max(0, state.curSec / state.durSec)) : 0;
    root.style.setProperty("--bgm-p", p.toFixed(4));
    // 仅当用户正停留在 /tools/music 独立页面时才派发进度事件更新大滑轨；浏览其它页面时零全局事件开销
    if (isOnMusicToolPage()) {
      emitChange();
    }
  }

  function syncMediaSession() {
    if (!("mediaSession" in navigator) || !state.currentTrack) return;
    const tr = state.currentTrack;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `${tr.name} (${tr.qualityBadge})`,
        artist: tr.singer || "",
        album: tr.albumName || "",
      });
      navigator.mediaSession.setActionHandler("play", () => resumeAudio());
      navigator.mediaSession.setActionHandler("pause", () => pauseAudio(false));
    } catch {}
  }

  function fadeAudioTo(targetVol, durationMs = 220, onDone) {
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

  async function resumeAudio() {
    state.pausedByVideo = false;
    if (!state.currentTrack || !audio.src) {
      navigateToMusicRoom();
      return;
    }
    state.playError = "";
    audio.muted = state.muted;
    try {
      await audio.play();
      state.playing = true;
      state.loadingAudio = false;
      root.dataset.hasStarted = "1";
      root.classList.add("is-playing");
      fadeAudioTo(state.muted ? 0 : state.volume, 200);
      setPillExpanded();
      scheduleCompact(4000);
      emitChange();
    } catch (err) {
      state.playing = false;
      state.loadingAudio = false;
      root.classList.remove("is-playing");
      state.playError = `播放启动失败：${err?.message || "音频流不可用"}`;
      emitChange();
    }
  }

  function pauseAudio(byVideo = false) {
    state.pausedByVideo = byVideo;
    state.playing = false;
    root.classList.remove("is-playing");
    emitChange();
    fadeAudioTo(0, 180, () => {
      audio.pause();
      if (!state.hovering) {
        scheduleCompact(byVideo ? 800 : 2200);
      }
    });
  }

  function togglePlay() {
    if (state.playing) pauseAudio(false);
    else resumeAudio();
  }

  // ──── 1. 后端并发聚合搜索调用：GET /api/music/search?keyword= ────
  async function searchTracks(customKeyword) {
    const nextKeyword = String(customKeyword ?? state.keyword ?? "").trim();
    state.keyword = nextKeyword;

    if (state.searchAbort) {
      state.searchAbort.abort();
      state.searchAbort = null;
    }

    if (!nextKeyword) {
      state.searchStatus = "idle";
      state.searchError = "";
      state.results = [];
      emitChange();
      return;
    }

    const ctl = new AbortController();
    state.searchAbort = ctl;
    state.searchStatus = "loading";
    state.searchError = "";
    emitChange();

    try {
      const qs = new URLSearchParams({ keyword: nextKeyword });
      const res = await fetch(`/api/music/search?${qs.toString()}`, {
        method: "GET",
        signal: ctl.signal,
        headers: { Accept: "application/json" },
      });
      const data = await res.json().catch(() => null);
      if (ctl.signal.aborted) return;

      if (!res.ok || (data && data.error && !Array.isArray(data.list))) {
        state.searchStatus = "error";
        state.searchError = data?.error || `搜索请求失败 (${res.status})`;
        state.results = [];
        emitChange();
        return;
      }

      if (data?.error && (!data.list || data.list.length === 0)) {
        state.searchStatus = "error";
        state.searchError = String(data.error);
        state.results = [];
        emitChange();
        return;
      }

      const list = Array.isArray(data?.list) ? data.list : [];
      state.results = list;
      state.searchStatus = list.length > 0 ? "success" : "empty";
      state.searchError = "";
      emitChange();
    } catch (err) {
      if (ctl.signal.aborted) return;
      state.searchStatus = "error";
      state.searchError = err?.message || "网络异常，无法连接音源搜索服务";
      state.results = [];
      emitChange();
    }
  }

  // ──── 2. 按需解析音质直链（原样透传完整 info 六字段）并通过 /api/music/proxy 流式转发播放 ────
  async function playTrackQuality(item, quality) {
    if (!item || !quality) return;
    const source = String(item.source ?? "");
    const id = String(item.id ?? "");
    const name = String(item.name ?? "");
    const singer = String(item.singer ?? "");
    const albumName = String(item.albumName ?? "");
    const interval = String(item.interval ?? "");
    const q = String(quality).trim();
    const actionKey = `${source}:${id}:${q}`;

    // 若点击的就是当前已加载的同一首歌 + 同一音质，直接切换播放/暂停
    if (
      state.currentTrack &&
      state.currentTrack.source === source &&
      state.currentTrack.id === id &&
      state.currentTrack.quality === q &&
      audio.src &&
      !state.playError
    ) {
      togglePlay();
      return;
    }

    const seq = ++state.urlReqSeq;
    state.resolvingKey = actionKey;
    state.playError = "";
    emitChange();

    try {
      // 原样透传 { id, name, singer, albumName, interval, source } + quality，严禁截断
      const qs = new URLSearchParams({
        source,
        id,
        quality: q,
        name,
        singer,
        albumName,
        interval,
      });
      const res = await fetch(`/api/music/url?${qs.toString()}`, {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      const data = await res.json().catch(() => null);
      if (seq !== state.urlReqSeq) return;

      if (!res.ok || !data || data.error || !data.url) {
        state.resolvingKey = "";
        state.playError = data?.error || `无法获取「${name}」(${getQualityBadge(q)}) 的音源地址`;
        emitChange();
        return;
      }

      // 强制经由 /api/music/proxy 流代理转发，规避 HTTP mixed content 与防盗链
      const actualQuality = typeof data.quality === "string" && data.quality.trim() ? data.quality.trim() : q;
      const streamUrl = buildProxyStreamUrl(data.url);
      const qualityBadge = getQualityBadge(actualQuality);
      const nextTrack = {
        id,
        name: name || "未知歌名",
        singer: singer || "未知歌手",
        albumName,
        interval,
        source,
        sourceLabel: getSourceLabel(source),
        pic: typeof item.pic === "string" ? item.pic : "",
        qualitys: item.qualitys ?? [actualQuality],
        quality: actualQuality,
        qualityBadge,
        rawUrl: String(data.url),
        streamUrl,
        coverCss: coverCssFor(`${name}-${singer}`),
      };

      cancelAnimationFrame(state.fadeRaf);
      audio.pause();
      state.currentTrack = nextTrack;
      state.resolvingKey = "";
      state.loadingAudio = true;
      state.curSec = 0;
      state.durSec = 0;
      root.style.setProperty("--bgm-p", "0");
      syncPillHeader();
      syncMediaSession();

      audio.src = streamUrl;
      audio.muted = state.muted;
      audio.volume = state.muted ? 0 : state.volume;
      emitChange();

      await audio.play();
      if (seq !== state.urlReqSeq) return;

      state.playing = true;
      state.loadingAudio = false;
      root.dataset.hasStarted = "1";
      root.classList.add("is-playing");
      setPillExpanded();
      scheduleCompact(4000);
      emitChange();
    } catch (err) {
      if (seq !== state.urlReqSeq) return;
      state.resolvingKey = "";
      state.loadingAudio = false;
      state.playing = false;
      root.classList.remove("is-playing");
      state.playError = `播放「${item.name}」失败：${err?.message || "音频流加载异常"}`;
      emitChange();
    }
  }

  function pickDefaultQualityFor(item, preferredQuality = "") {
    const list = normalizeQualities(item?.qualitys);
    if (!list.length) return "";
    if (preferredQuality && list.some((q) => q.type === preferredQuality)) {
      return preferredQuality;
    }
    // 默认优先选择高品/无损等较佳音质，否则取第一项
    const flac = list.find((q) => q.type === "flac");
    if (flac) return flac.type;
    const hq = list.find((q) => q.type === "320k");
    if (hq) return hq.type;
    return list[0].type;
  }

  function stepAdjacentTrack(delta) {
    const list = state.results;
    if (!Array.isArray(list) || list.length === 0) return;
    const cur = state.currentTrack;
    const curIdx = cur
      ? list.findIndex((it) => it.source === cur.source && it.id === cur.id)
      : -1;
    const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + list.length) % list.length;
    const target = list[nextIdx];
    if (!target) return;
    const q = pickDefaultQualityFor(target, cur?.quality || "");
    if (q) playTrackQuality(target, q);
  }
  // ──── 左下角胶囊交互事件（收起圆珠态点击展开胶囊；展开态/初始态点击直接前往 /tools/music 页面） ────
  pillMain?.addEventListener(
    "click",
    () => {
      if (root.dataset.state === "compact") {
        setPillExpanded();
        scheduleCompact(4000);
        return;
      }
      navigateToMusicRoom();
    },
    { signal },
  );

  pillToggle?.addEventListener(
    "click",
    (e) => {
      e.stopPropagation();
      togglePlay();
    },
    { signal },
  );

  pill?.addEventListener(
    "pointerenter",
    (e) => {
      if (e.pointerType !== "mouse") return;
      state.hovering = true;
      if (state.playing || state.currentTrack) setPillExpanded();
    },
    { signal },
  );

  pill?.addEventListener(
    "pointerleave",
    (e) => {
      if (e.pointerType !== "mouse") return;
      state.hovering = false;
      scheduleCompact(2400);
    },
    { signal },
  );

  // ──── 原生 <audio> 生命周期事件 ────
  audio.addEventListener(
    "loadedmetadata",
    () => {
      state.durSec = Number.isFinite(audio.duration) ? audio.duration : 0;
      state.loadingAudio = false;
      // 若搜索接口未返回曲目时长（如 "00:00"），在音频真实元数据就绪后自动回填时长
      if (state.durSec > 0 && state.currentTrack) {
        const total = Math.floor(state.durSec);
        const realInterval = `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
        if (!state.currentTrack.interval || state.currentTrack.interval === "00:00") {
          state.currentTrack.interval = realInterval;
        }
        for (const it of state.results) {
          if (it.source === state.currentTrack.source && it.id === state.currentTrack.id) {
            if (!it.interval || it.interval === "00:00") it.interval = realInterval;
          }
        }
      }
      emitChange();
    },
    { signal },
  );

  audio.addEventListener(
    "playing",
    () => {
      state.loadingAudio = false;
      state.playing = true;
      root.classList.add("is-playing");
      emitChange();
    },
    { signal },
  );

  audio.addEventListener(
    "waiting",
    () => {
      if (state.currentTrack) {
        state.loadingAudio = true;
        emitChange();
      }
    },
    { signal },
  );

  audio.addEventListener(
    "timeupdate",
    () => {
      if (state.scrubbing) return;
      updateProgressUi(audio.currentTime || 0, audio.duration || 0);
    },
    { signal },
  );

  audio.addEventListener(
    "ended",
    () => {
      if (state.loopMode === "one" && state.currentTrack && audio.src) {
        audio.currentTime = 0;
        resumeAudio();
        return;
      }
      if (state.loopMode === "list" && state.results.length > 1 && state.currentTrack) {
        const curIdx = state.results.findIndex(
          (it) => it.source === state.currentTrack.source && it.id === state.currentTrack.id,
        );
        if (curIdx >= 0 && curIdx + 1 < state.results.length) {
          stepAdjacentTrack(1);
          return;
        }
      }
      state.playing = false;
      state.loadingAudio = false;
      root.classList.remove("is-playing");
      updateProgressUi(0, audio.duration || 0);
      scheduleCompact(1800);
      emitChange();
    },
    { signal },
  );

  audio.addEventListener(
    "error",
    () => {
      if (!state.currentTrack) return;
      state.playing = false;
      state.loadingAudio = false;
      root.classList.remove("is-playing");
      state.playError = `音频流加载失败（${state.currentTrack.name} · ${state.currentTrack.qualityBadge}）`;
      emitChange();
    },
    { signal },
  );

  // ──── 视频播放礼貌避让 ────
  const hasActiveAudibleVideo = () =>
    [...document.querySelectorAll("video")].some((v) => !v.paused && !v.ended && !v.muted);

  document.addEventListener(
    "play",
    (e) => {
      if (e.target instanceof HTMLVideoElement && !e.target.muted && state.playing) {
        pauseAudio(true);
      }
    },
    { capture: true, signal },
  );

  const tryResumeAfterVideo = () => {
    if (state.pausedByVideo && !hasActiveAudibleVideo()) {
      resumeAudio();
    }
  };
  document.addEventListener(
    "pause",
    (e) => {
      if (e.target instanceof HTMLVideoElement) window.setTimeout(tryResumeAfterVideo, 150);
    },
    { capture: true, signal },
  );
  document.addEventListener(
    "ended",
    (e) => {
      if (e.target instanceof HTMLVideoElement) window.setTimeout(tryResumeAfterVideo, 150);
    },
    { capture: true, signal },
  );
  document.addEventListener(
    "astro:page-load",
    () => {
      syncRouteVisibility();
      tryResumeAfterVideo();
    },
    { signal },
  );

  // ──── 暴露全局桥接接口 window.__bgm ────
  window.__bgm = {
    getAudioElement: () => audio,
    getSnapshot() {
      return {
        keyword: state.keyword,
        searchStatus: state.searchStatus,
        searchError: state.searchError,
        results: state.results,
        resolvingKey: state.resolvingKey,
        playError: state.playError,
        loadingAudio: state.loadingAudio,
        playing: state.playing,
        muted: state.muted,
        volume: state.volume,
        loopMode: state.loopMode,
        curSec: state.curSec,
        durSec: state.durSec,
        currentTrack: state.currentTrack ? { ...state.currentTrack } : null,
        header: { ...state.header },
      };
    },
    setKeyword(nextKeyword) {
      state.keyword = String(nextKeyword ?? "");
      emitChange();
    },
    search: searchTracks,
    playQuality: playTrackQuality,
    playItemDefault(item) {
      if (!item) return;
      const q = pickDefaultQualityFor(item, state.currentTrack?.quality || "");
      if (q) playTrackQuality(item, q);
    },
    prev: () => stepAdjacentTrack(-1),
    next: () => stepAdjacentTrack(1),
    cycleLoopMode() {
      state.loopMode = state.loopMode === "one" ? "list" : "one";
      savePrefs();
      emitChange();
    },
    clearPlayError() {
      if (!state.playError) return;
      state.playError = "";
      emitChange();
    },
    togglePlay,
    setScrubbing(on) {
      state.scrubbing = Boolean(on);
    },
    previewSeek(ratio0to1000) {
      state.scrubbing = true;
      const p = Math.min(1, Math.max(0, Number(ratio0to1000) / 1000));
      root.style.setProperty("--bgm-p", p.toFixed(4));
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      state.curSec = dur > 0 ? p * dur : 0;
      state.durSec = dur;
      emitChange();
    },
    commitSeek(ratio0to1000) {
      const p = Math.min(1, Math.max(0, Number(ratio0to1000) / 1000));
      state.scrubbing = false;
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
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
      root.classList.toggle("is-muted", state.muted);
      savePrefs();
      emitChange();
    },
    toggleMute() {
      state.muted = !state.muted;
      audio.muted = state.muted;
      root.classList.toggle("is-muted", state.muted);
      emitChange();
    },
    notifyResolvedPic(source, id, resolvedUrl) {
      const cleanUrl = typeof resolvedUrl === "string" ? resolvedUrl.trim() : "";
      if (!source || !id) return;
      let changed = false;
      for (const item of state.results) {
        if (item.source === source && item.id === id && item.pic !== cleanUrl) {
          item.pic = cleanUrl;
          changed = true;
        }
      }
      if (state.currentTrack && state.currentTrack.source === source && state.currentTrack.id === id) {
        if (state.currentTrack.pic !== cleanUrl) {
          state.currentTrack.pic = cleanUrl;
          syncPillHeader();
          changed = true;
        }
      }
      if (changed) emitChange();
    },
  };

  syncPillHeader();
  syncRouteVisibility();
}
