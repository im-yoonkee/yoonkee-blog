// 烟囱袅袅炊烟歌词引擎：自动匹配同步 LRC + 60fps 连续流体风场驱动纯裸艺术字垂直升腾消散

const LYRIC_CACHE_PREFIX = "yoonkee.lrc.v1:";
const memCache = new Map();

// 过滤作词/作曲/编曲/混音等职员表元数据行，只保留真正的演唱歌词
const META_CREDIT_RE =
  /^(?:作词|作曲|编曲|词|曲|混音|母带|制作人?|监制|录音|和声|吉他|贝斯|弦乐|鼓|统筹|出品|企划|发行|OP|SP|Lyricist|Composer|Arranger|Producer|Mixed\s*by)\s*[:：]/i;

function parseTimeTagMs(minStr, secStr, fracStr = "") {
  const min = Number(minStr || 0);
  const sec = Number(secStr || 0);
  let ms = 0;
  if (fracStr) {
    if (fracStr.length === 1) ms = Number(fracStr) * 100;
    else if (fracStr.length === 2) ms = Number(fracStr) * 10;
    else ms = Number(fracStr.slice(0, 3));
  }
  return min * 60_000 + sec * 1000 + ms;
}

/**
 * 将单句歌词切分为炊烟字符单元：
 * - 中日韩文字：一字一缕烟
 * - 英文与数字：一词一缕烟
 */
export function tokenizeLyricLine(rawText) {
  const cleaned = String(rawText || "")
    .replace(/^[【〖(\[（]+|[】〗)\]）]+$/g, "")
    .trim();
  if (!cleaned) return [];

  const tokens = [];
  const tokenRe = /[A-Za-z0-9]+(?:'[A-Za-z0-9]+)?|[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g;
  let m;
  while ((m = tokenRe.exec(cleaned)) !== null) {
    const text = m[0];
    const isWord = /^[A-Za-z0-9]/.test(text);
    tokens.push({ text, isWord });
  }
  return tokens;
}

/**
 * 解析标准 LRC 或增强型逐字 LRC，生成按句归组的逐字吐烟时间序列
 */
export function parseSyncedLrc(rawLrc) {
  if (!rawLrc || typeof rawLrc !== "string") return [];
  const rawLines = rawLrc.replace(/\r\n/g, "\n").split("\n");
  const parsed = [];

  const lineTagRe = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  const wordTagRe = /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>([^<]+)/g;

  for (const line of rawLines) {
    lineTagRe.lastIndex = 0;
    const times = [];
    let tm;
    while ((tm = lineTagRe.exec(line)) !== null) {
      times.push(parseTimeTagMs(tm[1], tm[2], tm[3]));
    }
    if (!times.length) continue;

    const body = line.replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, "").trim();
    if (!body || META_CREDIT_RE.test(body) || /^\/\/+$/.test(body)) continue;

    wordTagRe.lastIndex = 0;
    const explicitChars = [];
    let wm;
    while ((wm = wordTagRe.exec(body)) !== null) {
      const tMs = parseTimeTagMs(wm[1], wm[2], wm[3]);
      const subTokens = tokenizeLyricLine(wm[4]);
      subTokens.forEach((st, idx) => {
        explicitChars.push({ ...st, timeMs: tMs + idx * 120 });
      });
    }

    const plainBody = body.replace(/<\d{1,2}:\d{2}(?:[.:]\d{1,3})?>/g, "").trim();
    if (!plainBody || META_CREDIT_RE.test(plainBody)) continue;

    for (const startMs of times) {
      parsed.push({
        startMs,
        text: plainBody,
        explicitChars: explicitChars.length ? explicitChars : null,
      });
    }
  }

  parsed.sort((a, b) => a.startMs - b.startMs);

  // 去重同一时间戳的双语翻译副行
  const deduped = [];
  for (const item of parsed) {
    const prev = deduped[deduped.length - 1];
    if (prev && Math.abs(item.startMs - prev.startMs) < 80) continue;
    deduped.push(item);
  }

  return deduped
    .map((item, lineIdx) => {
      const nextStart = deduped[lineIdx + 1]?.startMs ?? item.startMs + 4500;
      const gap = Math.max(420, nextStart - item.startMs);

      let chars = [];
      if (item.explicitChars) {
        chars = item.explicitChars;
      } else {
        const baseTokens = tokenizeLyricLine(item.text);
        const n = baseTokens.length;
        // 将单句吐字节奏均匀铺展在句长的 80%（每字间隔约 220ms~340ms），像炊烟一缕接一缕从容吐出
        const singSpan = Math.min(gap * 0.8, Math.max(600, n * 310));
        chars = baseTokens.map((tk, i) => ({
          ...tk,
          timeMs: item.startMs + (n <= 1 ? 0 : (i / n) * singSpan),
        }));
      }

      if (!chars.length) return null;
      return {
        lineIdx,
        startMs: item.startMs,
        nextStartMs: nextStart,
        chars,
      };
    })
    .filter(Boolean);
}

/**
 * 自动联网匹配同步 LRC（同域 /api/lyrics 双源聚合 + LRCLIB 直连兜底）
 */
export async function fetchSyncedLyrics({ title, artist = "", durationSec = 0 }) {
  const cleanTitle = String(title || "").trim();
  if (!cleanTitle || cleanTitle === "Spotify" || cleanTitle === "未选择曲目") return [];

  const cacheKey = `${cleanTitle.toLowerCase()}|${String(artist || "").toLowerCase()}|${Math.round(durationSec || 0)}`;
  if (memCache.has(cacheKey)) return memCache.get(cacheKey);

  try {
    const cachedRaw = sessionStorage.getItem(LYRIC_CACHE_PREFIX + cacheKey);
    if (cachedRaw !== null) {
      const lines = parseSyncedLrc(cachedRaw);
      memCache.set(cacheKey, lines);
      return lines;
    }
  } catch {}

  let rawLrc = "";

  try {
    const qs = new URLSearchParams({
      title: cleanTitle,
      artist: String(artist || ""),
      duration: String(Math.round(durationSec || 0)),
    });
    const res = await fetch(`/api/lyrics?${qs.toString()}`);
    if (res.ok) {
      const data = await res.json();
      if (data?.lrc) rawLrc = data.lrc;
    }
  } catch {}

  if (!rawLrc) {
    try {
      const strippedTitle = cleanTitle.replace(/\s*\([^)]*示例[^)]*\)/g, "").trim() || cleanTitle;
      const cleanArtist = String(artist || "").replace(/^(?:纯音乐|本地歌单|Spotify|可在后台.*)$/i, "").trim();
      const q = cleanArtist ? `${strippedTitle} ${cleanArtist}` : strippedTitle;
      const res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        const list = await res.json();
        if (Array.isArray(list) && list.length) {
          const candidates = list.filter((i) => /\[\d{1,2}:\d{2}/.test(i?.syncedLyrics || ""));
          if (candidates.length) {
            if (durationSec > 5) {
              candidates.sort((a, b) => Math.abs((a.duration || 0) - durationSec) - Math.abs((b.duration || 0) - durationSec));
            }
            rawLrc = candidates[0].syncedLyrics || "";
          }
        }
      }
    } catch {}
  }

  const lines = parseSyncedLrc(rawLrc);
  memCache.set(cacheKey, lines);
  if (rawLrc) {
    try { sessionStorage.setItem(LYRIC_CACHE_PREFIX + cacheKey, rawLrc); } catch {}
  }
  return lines;
}

/**
 * 烟囱袅袅炊烟舞台渲染器（Continuous Fluid Plume Engine）：
 * - 所有字均从左下角旋转唱片正上方的“烟囱口”逐字吐出，全程连续垂直升起；
 * - 连续二维正弦微风场驱动整条烟柱呈 S 型柔美袅袅摇曳，高处渐扩、柔焦、水墨化烟消融；
 * - 热浮力间距自适应托举：快歌自动温和加快上方字上升速度保持字距，换句时自动拉开“断云留白”并将旧句柔化远送。
 */
export function createBubbleLyricStage(stageEl) {
  const plumeEl = stageEl.querySelector("[data-bgm-lyric-plume]") || stageEl;

  const MAX_RISE_PX = 252; // 炊烟升空消散高度
  const BASE_UP_SPEED = 36; // 基础垂直上升速度 (px/s)，约 6 秒走完一缕青烟
  const CHAR_MIN_GAP = 27; // 同句相邻两字最小垂直呼吸间距 (px)
  const LINE_MIN_GAP = 54; // 相邻两句之间的“断云留白”最小垂直间距 (px)
  const MAX_WISPS = 34; // 同屏最大炊烟字数上限

  let enabled = true;
  let lines = [];
  let flatStream = []; // 展平后的全曲逐字发射表
  let nextEmitCursor = 0;
  let currentLineIdx = -1;
  let lastTrackPosMs = -1;

  // 正在空中袅袅升腾的炊烟字粒子（按诞生先后排列：索引 0 在最高处，末尾刚出烟囱口）
  let wisps = [];
  let rafId = 0;
  let lastFrameTs = 0;

  function buildFlatStream(parsedLines) {
    const out = [];
    for (const ln of parsedLines) {
      // 奇偶句赋予轻微交替的微风偏向与相位（略偏内侧防贴屏幕左缘），让相邻两缕青烟自然区分又有呼应
      const breezeBias = ln.lineIdx % 2 === 0 ? -2.5 : 7.5;
      const linePhase = ln.lineIdx * 1.15;
      ln.chars.forEach((ch, idxInLine) => {
        out.push({
          timeMs: ch.timeMs,
          text: ch.text,
          isWord: ch.isWord,
          lineIdx: ln.lineIdx,
          idxInLine,
          breezeBias,
          linePhase,
        });
      });
    }
    return out;
  }

  function clearPlumeNodes() {
    for (const w of wisps) w.el.remove();
    wisps = [];
    plumeEl.innerHTML = "";
  }

  function spawnWisp(token) {
    if (!enabled || document.hidden) return;

    if (wisps.length >= MAX_WISPS) {
      const oldest = wisps.shift();
      oldest?.el.remove();
    }

    currentLineIdx = token.lineIdx;

    const el = document.createElement("span");
    el.className = `bgm-smoke-glyph${token.isWord ? " is-word" : ""}`;
    el.textContent = token.text;
    el.style.opacity = "0";
    plumeEl.appendChild(el);

    wisps.push({
      el,
      lineIdx: token.lineIdx,
      h: 0, // 当前离烟囱口的垂直高度 (px >= 0)
      vy: BASE_UP_SPEED,
      linePhase: token.linePhase,
      // 同一缕炊烟共享主风向，每个字仅带极细微的 1.5px 丝缕扰动，保证整串烟迹连贯柔顺
      breezeBias: token.breezeBias + (Math.random() - 0.5) * 3,
      fadeMul: 1, // 当下一句开始冒出后，旧句渐渐变淡如远烟
    });

    ensureRafRunning();
  }

  function stepPhysics(nowTs) {
    if (!wisps.length || !enabled) {
      rafId = 0;
      lastFrameTs = 0;
      return;
    }

    const dt = lastFrameTs ? Math.min(0.064, Math.max(0.004, (nowTs - lastFrameTs) / 1000)) : 0.016;
    lastFrameTs = nowTs;
    const windTime = nowTs / 1000;

    // 1. 基础热浮力上升 + 旧句轻烟渐淡与微加速远去
    for (let i = 0; i < wisps.length; i += 1) {
      const w = wisps[i];
      const isOldLine = w.lineIdx < currentLineIdx;
      const targetVy = isOldLine ? BASE_UP_SPEED * 1.28 : BASE_UP_SPEED;
      w.vy += (targetVy - w.vy) * Math.min(1, dt * 4);
      w.h += w.vy * dt;
      if (isOldLine) {
        w.fadeMul = Math.max(0.52, w.fadeMul - dt * 0.32);
      }
    }

    // 2. 从烟囱口（最新字，末尾）往高空（旧字，前端）传递热气流间距托举：
    //    既防止快歌字叠字，又在换句交界处自然撑开一段清透的“断云留白”
    for (let i = wisps.length - 2; i >= 0; i -= 1) {
      const upper = wisps[i];
      const lower = wisps[i + 1];
      const minGap = upper.lineIdx !== lower.lineIdx ? LINE_MIN_GAP : CHAR_MIN_GAP;
      const actualGap = upper.h - lower.h;
      if (actualGap < minGap) {
        // 柔和弹簧阻尼向上托高，绝不生硬瞬移
        upper.h += (minGap - actualGap) * Math.min(1, dt * 8.5);
      }
    }

    // 3. 计算连续 S 型袅袅风场坐标、微倾角、水墨透明度与高空散焦
    const alive = [];
    for (let i = 0; i < wisps.length; i += 1) {
      const w = wisps[i];
      if (w.h >= MAX_RISE_PX) {
        w.el.remove();
        continue;
      }

      const u = Math.max(0, Math.min(1, w.h / MAX_RISE_PX));

      // S 型袅袅炊烟曲线：出口处收束，随高度升高摆幅柔和舒展
      const waveArg = w.h * 0.036 - windTime * 1.55 + w.linePhase;
      const amp = 2.2 + Math.pow(u, 0.88) * 14.5;
      const x = Math.sin(waveArg) * amp + w.breezeBias * Math.pow(u, 0.75);

      // 顺着烟丝切线微微轻摆（-6.5deg ~ +6.5deg）
      const rot = Math.cos(waveArg) * (1.8 + u * 5.2);

      // 字形随青烟升空缓缓舒展：出口微凝 0.78 -> 中段 1.0 -> 顶端扩散 1.22
      const scale = u < 0.1 ? 0.78 + (u / 0.1) * 0.22 : 1 + ((u - 0.1) / 0.9) * 0.22;

      // 呼吸透明度：出口 0->1 柔和浮现，中段温润清晰，过 54% 高度后如炊烟融化入夜空
      let alpha = 1;
      if (u < 0.09) {
        alpha = u / 0.09;
      } else if (u > 0.52) {
        const t = (u - 0.52) / 0.48;
        alpha = Math.cos(t * Math.PI * 0.5);
      }
      alpha *= w.fadeMul;

      // 高空水墨氤氲散焦（仅在出口瞬间微凝与顶端消散时施加轻柔模糊，中段笔画纤毫毕现）
      let blurPx = 0;
      if (u < 0.06) blurPx = (1 - u / 0.06) * 1.2;
      else if (u > 0.62) blurPx = ((u - 0.62) / 0.38) * 3.6;

      w.el.style.transform = `translate3d(calc(-50% + ${x.toFixed(2)}px), ${(-w.h).toFixed(2)}px, 0) rotate(${rot.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
      w.el.style.opacity = Math.max(0, Math.min(1, alpha)).toFixed(3);
      w.el.style.filter = blurPx > 0.08 ? `blur(${blurPx.toFixed(2)}px)` : "none";

      alive.push(w);
    }

    wisps = alive;
    if (wisps.length > 0) {
      rafId = requestAnimationFrame(stepPhysics);
    } else {
      rafId = 0;
      lastFrameTs = 0;
    }
  }

  function ensureRafRunning() {
    if (!rafId && wisps.length > 0 && enabled) {
      lastFrameTs = 0;
      rafId = requestAnimationFrame(stepPhysics);
    }
  }

  function seekCursorTo(posMs) {
    // 二分查找定位到当前播放时刻即将吐出的下一个字（不回放过去几分钟的旧字）
    let lo = 0;
    let hi = flatStream.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (flatStream[mid].timeMs < posMs - 120) lo = mid + 1;
      else hi = mid;
    }
    nextEmitCursor = lo;
  }

  function tick(posMs) {
    if (!enabled || !flatStream.length) return;

    // 首次同步或用户大幅度拖动进度条（前跳 > 1.8s 或回退 > 0.8s）时，重新对齐发射游标
    if (lastTrackPosMs < 0 || posMs < lastTrackPosMs - 800 || posMs > lastTrackPosMs + 1800) {
      seekCursorTo(posMs);
    }
    lastTrackPosMs = posMs;

    // 吐出所有到达时间点的字（单帧最多连吐 3 个防切后台恢复时刷屏）
    let emitted = 0;
    while (nextEmitCursor < flatStream.length && flatStream[nextEmitCursor].timeMs <= posMs) {
      const item = flatStream[nextEmitCursor];
      nextEmitCursor += 1;
      if (posMs - item.timeMs <= 650 && emitted < 3) {
        spawnWisp(item);
        emitted += 1;
      }
    }
  }

  function setLyrics(newLines) {
    lines = Array.isArray(newLines) ? newLines : [];
    flatStream = buildFlatStream(lines);
    nextEmitCursor = 0;
    lastTrackPosMs = -1;
    // 切歌时让已在空中的余烟顺势加速轻散，不生硬闪断
    currentLineIdx = Infinity;
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    stageEl.hidden = !enabled;
    if (!enabled) {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      lastFrameTs = 0;
      clearPlumeNodes();
    }
  }

  function clearAll(keepDrifting = false) {
    if (!keepDrifting) {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      lastFrameTs = 0;
      clearPlumeNodes();
    } else {
      currentLineIdx = Infinity;
    }
    lastTrackPosMs = -1;
  }

  return {
    setLyrics,
    setEnabled,
    tick,
    clearAll,
    hasLyrics: () => flatStream.length > 0,
  };
}
