// Spotify Web Playback SDK + 纯前端 PKCE OAuth 2.0 控制器（按需懒加载，零首屏负担）

const TOKEN_STORE_KEY = "yoonkee.spotify.tokens";
const PKCE_VERIFIER_KEY = "yoonkee.spotify.pkce_verifier";
const OAUTH_STATE_KEY = "yoonkee.spotify.oauth_state";
const CLIENT_ID_FALLBACK_KEY = "yoonkee.spotify.client_id";
const PENDING_OPEN_KEY = "yoonkee.spotify.open_after_auth";

const SCOPES = [
  "streaming",
  "user-read-email",
  "user-read-private",
  "user-read-playback-state",
  "user-modify-playback-state",
  "user-read-recently-played",
].join(" ");

let sdkLoadPromise = null;
let iframeGuardInstalled = false;

/**
 * Astro ClientRouter 站内跳转时会用新页面的 <body> 替换旧 document.body，
 * 若 Spotify SDK 将隐藏音频解码 <iframe> 插在 document.body 下，切页瞬间 iframe 会被销毁导致断音且无法再播。
 * 此守卫在 Spotify 音频 iframe 首次插入时直接将其挂载至永不销毁的 <html> (document.documentElement) 根节点下。
 */
function installSpotifyIframePersistenceGuard() {
  if (iframeGuardInstalled || typeof HTMLBodyElement === "undefined") return;
  iframeGuardInstalled = true;

  const isSpotifySdkIframe = (node) =>
    node instanceof HTMLIFrameElement &&
    (/sdk\.scdn\.co|spotify\.com/i.test(node.src || "") || node.getAttribute("alt") === "Audio Playback Container");

  const origAppend = HTMLBodyElement.prototype.appendChild;
  HTMLBodyElement.prototype.appendChild = function patchedAppendChild(node) {
    if (this === document.body && isSpotifySdkIframe(node)) {
      node.style.display = "none";
      return document.documentElement.appendChild(node);
    }
    return origAppend.call(this, node);
  };

  const origInsertBefore = HTMLBodyElement.prototype.insertBefore;
  HTMLBodyElement.prototype.insertBefore = function patchedInsertBefore(node, ref) {
    if (this === document.body && isSpotifySdkIframe(node)) {
      node.style.display = "none";
      return document.documentElement.appendChild(node);
    }
    return origInsertBefore.call(this, node, ref);
  };
}

function randomString(length) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
  if (globalThis.crypto?.getRandomValues) {
    const values = globalThis.crypto.getRandomValues(new Uint8Array(length));
    return Array.from(values, (x) => chars[x % chars.length]).join("");
  }
  return Array.from({ length }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
}

// 纯 JS 标准 SHA-256 兜底实现（防止部分移动端 WebView 或非安全上下文缺失 crypto.subtle）
function sha256Fallback(bytes) {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const rotr = (n, x) => (x >>> n) | (x << (32 - n));
  const l = bytes.length;
  const bitLen = l * 8;
  const padLen = ((l + 9 + 63) & ~63);
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[l] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(padLen - 4, bitLen >>> 0, false);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const W = new Uint32Array(64);

  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i += 1) W[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(7, W[i - 15]) ^ rotr(18, W[i - 15]) ^ (W[i - 15] >>> 3);
      const s1 = rotr(17, W[i - 2]) ^ rotr(19, W[i - 2]) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new ArrayBuffer(32);
  const outView = new DataView(out);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((v, idx) => outView.setUint32(idx * 4, v, false));
  return out;
}

async function sha256(text) {
  const data = new TextEncoder().encode(text);
  if (globalThis.crypto?.subtle?.digest) {
    return globalThis.crypto.subtle.digest("SHA-256", data);
  }
  return sha256Fallback(data);
}

function base64UrlEncode(buffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function getStoredClientId() {
  try {
    return (localStorage.getItem(CLIENT_ID_FALLBACK_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function setStoredClientId(id) {
  try {
    const clean = String(id || "").trim();
    if (clean) localStorage.setItem(CLIENT_ID_FALLBACK_KEY, clean);
    else localStorage.removeItem(CLIENT_ID_FALLBACK_KEY);
  } catch {}
}

export function getSpotifyRedirectUri() {
  if (location.hostname === "localhost" || location.hostname === "127.0.0.1") {
    const port = location.port ? `:${location.port}` : "";
    return `${location.protocol}//127.0.0.1${port}/`;
  }
  return `https://${location.host}/`;
}

function readTokens() {
  try {
    return JSON.parse(localStorage.getItem(TOKEN_STORE_KEY) || "null");
  } catch {
    return null;
  }
}

function saveTokens(data, prev = null) {
  const existing = prev || readTokens() || {};
  const next = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || existing.refresh_token || "",
    expires_at: Date.now() + Number(data.expires_in || 3600) * 1000,
  };
  try {
    localStorage.setItem(TOKEN_STORE_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

export function clearSpotifyTokens() {
  try {
    localStorage.removeItem(TOKEN_STORE_KEY);
    localStorage.removeItem(PKCE_VERIFIER_KEY);
    localStorage.removeItem(OAUTH_STATE_KEY);
    localStorage.removeItem(PENDING_OPEN_KEY);
  } catch {}
}

export function hasSpotifyTokens() {
  const t = readTokens();
  return Boolean(t?.access_token || t?.refresh_token);
}

function loadSpotifySdk() {
  installSpotifyIframePersistenceGuard();
  if (window.Spotify?.Player) return Promise.resolve();
  if (sdkLoadPromise) return sdkLoadPromise;

  sdkLoadPromise = new Promise((resolve, reject) => {
    const prevReady = window.onSpotifyWebPlaybackSDKReady;
    window.onSpotifyWebPlaybackSDKReady = () => {
      if (typeof prevReady === "function") prevReady();
      resolve();
    };
    const script = document.createElement("script");
    script.src = "https://sdk.scdn.co/spotify-player.js";
    script.async = true;
    script.dataset.astroExec = "";
    script.onerror = () => {
      sdkLoadPromise = null;
      reject(new Error("Spotify SDK 脚本加载失败，请检查网络连接"));
    };
    // 挂载于 <html> 根节点，避免随 <body> 路由交换被移除
    document.documentElement.appendChild(script);
  });

  return sdkLoadPromise;
}

function normalizeSpotifyTrack(t) {
  if (!t) return null;
  const images = t.album?.images || [];
  // 优先取中等高清封面（300px）兼顾清晰度与加载速度
  const cover = images[1]?.url || images[0]?.url || images[2]?.url || "";
  return {
    id: t.id || t.uri,
    uri: t.uri,
    title: t.name || "未知曲目",
    artist: (t.artists || []).map((a) => a.name).filter(Boolean).join(" / "),
    cover,
    durationMs: Number(t.duration_ms || 0),
  };
}

export function createSpotifyController({ getClientId, initialVolume = 0.65, onStatus, onReady, onState, onError }) {
  let player = null;
  let deviceId = null;
  let connecting = false;

  const resolveClientId = () => (getClientId?.() || getStoredClientId() || "").trim();

  async function startLogin(overrideClientId = "") {
    if (overrideClientId) setStoredClientId(overrideClientId);
    const clientId = resolveClientId();
    if (!clientId) {
      throw new Error("请先填入 Spotify Client ID");
    }

    // 1. 线上环境若误入 http:// 明文协议，先切换至 https:// 安全上下文再接力发起 PKCE（保障 Redirect URI 与 EME 解锁）
    const isLocalHost = location.hostname === "127.0.0.1" || location.hostname === "localhost";
    if (!isLocalHost && location.protocol === "http:") {
      const target = new URL(`https://${location.host}/`);
      target.searchParams.set("sp_start_login", "1");
      target.searchParams.set("sp_cid", clientId);
      location.href = target.href;
      return;
    }

    // 2. Spotify 本地回调要求使用 127.0.0.1 而非 localhost，自动在同端口切换至 127.0.0.1 发起授权
    if (location.hostname === "localhost") {
      const target = new URL(getSpotifyRedirectUri());
      target.searchParams.set("sp_start_login", "1");
      target.searchParams.set("sp_cid", clientId);
      location.href = target.href;
      return;
    }

    const verifier = randomString(64);
    const state = randomString(24);
    const challenge = base64UrlEncode(await sha256(verifier));

    localStorage.setItem(PKCE_VERIFIER_KEY, verifier);
    localStorage.setItem(OAUTH_STATE_KEY, state);
    localStorage.setItem(PENDING_OPEN_KEY, "1");

    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      scope: SCOPES,
      redirect_uri: getSpotifyRedirectUri(),
      state,
      code_challenge_method: "S256",
      code_challenge: challenge,
    });

    location.href = `https://accounts.spotify.com/authorize?${params.toString()}`;
  }

  async function handleUrlCallback() {
    const params = new URLSearchParams(location.search);

    // 从 localhost 自动跳转至 127.0.0.1 后接力发起 PKCE
    if (params.get("sp_start_login") === "1") {
      const cid = params.get("sp_cid") || "";
      if (cid) setStoredClientId(cid);
      params.delete("sp_start_login");
      params.delete("sp_cid");
      const cleanQ = params.toString();
      history.replaceState(null, "", `${location.pathname}${cleanQ ? `?${cleanQ}` : ""}${location.hash}`);
      await startLogin(cid);
      return { handled: true, shouldOpen: false };
    }

    const errParam = params.get("error");
    const stateParam = params.get("state");
    const expectedState = localStorage.getItem(OAUTH_STATE_KEY);
    if (errParam && stateParam && stateParam === expectedState) {
      localStorage.removeItem(OAUTH_STATE_KEY);
      params.delete("error");
      params.delete("state");
      const cleanQ = params.toString();
      history.replaceState(null, "", `${location.pathname}${cleanQ ? `?${cleanQ}` : ""}${location.hash}`);
      throw new Error(`Spotify 授权未完成：${errParam}`);
    }

    const code = params.get("code");
    if (!code || !expectedState || stateParam !== expectedState) {
      return { handled: false, shouldOpen: false };
    }

    const verifier = localStorage.getItem(PKCE_VERIFIER_KEY) || "";
    const clientId = resolveClientId();
    localStorage.removeItem(OAUTH_STATE_KEY);
    localStorage.removeItem(PKCE_VERIFIER_KEY);

    // 立即清理地址栏中的一次性授权参数
    params.delete("code");
    params.delete("state");
    const cleanQ = params.toString();
    history.replaceState(null, "", `${location.pathname}${cleanQ ? `?${cleanQ}` : ""}${location.hash}`);

    if (!clientId || !verifier) {
      throw new Error("缺少 PKCE 校验信息，请重新点击连接 Spotify");
    }

    const body = new URLSearchParams({
      client_id: clientId,
      grant_type: "authorization_code",
      code,
      redirect_uri: getSpotifyRedirectUri(),
      code_verifier: verifier,
    });

    const res = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });

    if (!res.ok) {
      const msg = await res.text();
      throw new Error(`Token 获取失败（请核对 Redirect URI）：${msg.slice(0, 120)}`);
    }

    saveTokens(await res.json());
    const shouldOpen = localStorage.getItem(PENDING_OPEN_KEY) === "1";
    localStorage.removeItem(PENDING_OPEN_KEY);
    return { handled: true, shouldOpen };
  }

  async function getValidToken() {
    const tokens = readTokens();
    if (!tokens) throw new Error("尚未登录 Spotify");

    if (tokens.access_token && Date.now() < Number(tokens.expires_at || 0) - 60_000) {
      return tokens.access_token;
    }

    if (!tokens.refresh_token) {
      clearSpotifyTokens();
      throw new Error("Spotify 会话已过期，请重新连接");
    }

    const clientId = resolveClientId();
    if (!clientId) throw new Error("缺少 Spotify Client ID");

    const body = new URLSearchParams({
      client_id: clientId,
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    });

    const res = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });

    if (!res.ok) {
      clearSpotifyTokens();
      throw new Error("Spotify 登录已失效，请重新连接");
    }

    const next = saveTokens(await res.json(), tokens);
    return next.access_token;
  }

  async function connectPlayer() {
    if (player && deviceId) return deviceId;
    if (connecting) return null;
    connecting = true;
    onStatus?.("正在连接 Spotify 播放器…");

    try {
      await getValidToken();
      await loadSpotifySdk();

      if (player) {
        try { player.disconnect(); } catch {}
      }

      player = new window.Spotify.Player({
        name: "Yoonkee Blog Player",
        volume: Math.max(0.01, Math.min(1, initialVolume)),
        getOAuthToken: async (cb) => {
          try {
            cb(await getValidToken());
          } catch (err) {
            onError?.(err?.message || "认证过期");
          }
        },
      });

      player.addListener("ready", ({ device_id }) => {
        deviceId = device_id;
        connecting = false;
        onStatus?.("Spotify 已就绪");
        onReady?.(device_id);
      });

      player.addListener("not_ready", () => {
        deviceId = null;
        onStatus?.("Spotify 设备离线");
      });

      player.addListener("player_state_changed", (st) => {
        if (!st) return;
        const cur = normalizeSpotifyTrack(st.track_window?.current_track);
        onState?.({
          paused: Boolean(st.paused),
          positionMs: Number(st.position || 0),
          durationMs: Number(st.duration || cur?.durationMs || 0),
          track: cur,
        });
      });

      player.addListener("initialization_error", ({ message }) => {
        connecting = false;
        onError?.(`浏览器不支持加密媒体播放：${message}`);
      });

      player.addListener("authentication_error", ({ message }) => {
        connecting = false;
        clearSpotifyTokens();
        deviceId = null;
        onError?.(`Spotify 认证失效，请重新登录（${message}）`);
      });

      player.addListener("account_error", () => {
        connecting = false;
        onError?.("需要 Spotify Premium 会员账号才能网页端完整播放");
      });

      const ok = await player.connect();
      if (!ok) {
        connecting = false;
        throw new Error("Spotify Player 连接失败");
      }
      return deviceId;
    } catch (err) {
      connecting = false;
      onError?.(err?.message || String(err));
      throw err;
    }
  }

  async function fetchRecentTracks() {
    const token = await getValidToken();
    const res = await fetch("https://api.spotify.com/v1/me/player/recently-played?limit=10", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const data = await res.json();
    const seen = new Set();
    const list = [];
    for (const item of data.items || []) {
      const norm = normalizeSpotifyTrack(item.track);
      if (norm?.uri && !seen.has(norm.uri)) {
        seen.add(norm.uri);
        list.push(norm);
      }
    }
    return list.slice(0, 10);
  }

  async function searchTracks(keyword) {
    const q = String(keyword || "").trim();
    if (!q) return [];
    const token = await getValidToken();
    // Spotify 2026 Web API 规范：开发模式下 /v1/search 的 limit 上限为 10（超过 10 会直接返回 400 Invalid limit）
    const params = new URLSearchParams({
      q,
      type: "track",
      limit: "10",
    });
    let res = await fetch(`https://api.spotify.com/v1/search?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errBody = await res.json();
        detail = errBody?.error?.message || detail;
      } catch {}
      if (res.status === 403) {
        throw new Error(`无访问权限 (${detail})：请确认当前登录的 Spotify 账号是该 App 创建者或已加入 Dashboard -> User Management 白名单`);
      }
      throw new Error(`Spotify 搜索失败：${detail}`);
    }
    const data = await res.json();
    return (data.tracks?.items || []).map(normalizeSpotifyTrack).filter(Boolean);
  }

  async function playUris(uris, offsetIndex = 0) {
    // iOS WebKit 必须在用户点击手势的第 0ms 同步栈内调用 activateElement 解锁音频流
    const actPromise = player?.activateElement?.();
    if (!deviceId) {
      await connectPlayer();
    }
    if (!deviceId) {
      throw new Error("Spotify 播放器正在连接中，请稍候一秒再点");
    }
    try { await (actPromise || player?.activateElement?.()); } catch {}
    const token = await getValidToken();
    const res = await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(deviceId)}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        uris,
        offset: { position: Math.max(0, offsetIndex) },
      }),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`播放请求失败：${txt.slice(0, 90)}`);
    }
  }

  function disconnect() {
    try { player?.disconnect(); } catch {}
    player = null;
    deviceId = null;
    connecting = false;
    clearSpotifyTokens();
  }

  return {
    resolveClientId,
    hasSession: hasSpotifyTokens,
    isReady: () => Boolean(player && deviceId),
    startLogin,
    handleUrlCallback,
    connectPlayer,
    disconnect,
    fetchRecentTracks,
    searchTracks,
    playUris,
    activate: () => player?.activateElement?.(),
    togglePlay: () => {
      try { player?.activateElement?.(); } catch {}
      return player?.togglePlay();
    },
    pause: () => player?.pause(),
    resume: () => {
      try { player?.activateElement?.(); } catch {}
      return player?.resume();
    },
    previousTrack: () => player?.previousTrack(),
    nextTrack: () => player?.nextTrack(),
    seek: (ms) => player?.seek(Math.max(0, Math.round(ms))),
    setVolume: (v) => player?.setVolume(Math.max(0, Math.min(1, v))),
  };
}
