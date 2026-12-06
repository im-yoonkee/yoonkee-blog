/* Time-of-day sky + ink contrast.
   Ten keyframes are interpolated in OKLab. Text ink is chosen so the
   worst sample on the sky and on the glass cards stays at or above 4.5:1.
   Freeze the clock with ?t=06:47 (also 12:04, 18:22). */
(function (root) {
  "use strict";

  function hexToRgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rgbToHex(rgb) {
    function h(n) {
      var s = Math.round(n).toString(16);
      return s.length === 1 ? "0" + s : s;
    }
    return "#" + h(rgb[0]) + h(rgb[1]) + h(rgb[2]);
  }

  var KEYFRAMES = [
    { t: 0, prefer: "light", zenith: "#070b18", mid: "#0c1224", horizon: "#12182c", sun: "#d5def2", sunA: 0.12, sunX: 72, sunY: 18 },
    { t: 270, prefer: "light", zenith: "#0c1022", mid: "#14182e", horizon: "#1a2038", sun: "#e4e0f2", sunA: 0.1, sunX: 68, sunY: 22 },
    { t: 407, prefer: "dark", zenith: "#d4bccb", mid: "#ddb1a6", horizon: "#e2beae", sun: "#f5eae0", sunA: 0.28, sunX: 28, sunY: 62 },
    { t: 570, prefer: "dark", zenith: "#aabfd2", mid: "#95b4ca", horizon: "#a1bcd0", sun: "#edf2f6", sunA: 0.22, sunX: 36, sunY: 20 },
    { t: 724, prefer: "dark", zenith: "#a3bdd2", mid: "#8badc8", horizon: "#9ab7ce", sun: "#eef3f7", sunA: 0.26, sunX: 50, sunY: 8 },
    { t: 930, prefer: "dark", zenith: "#acc1d2", mid: "#9db6ca", horizon: "#d6c8bb", sun: "#f3ece3", sunA: 0.24, sunX: 62, sunY: 28 },
    { t: 1040, prefer: "dark", zenith: "#d6bcb0", mid: "#d2aa99", horizon: "#dbc0ae", sun: "#f3ddca", sunA: 0.28, sunX: 78, sunY: 58 },
    { t: 1102, prefer: "light", zenith: "#2a1448", mid: "#5a2864", horizon: "#74385f", sun: "#f0b0c4", sunA: 0.22, sunX: 18, sunY: 80 },
    { t: 1230, prefer: "light", zenith: "#140e24", mid: "#1c1434", horizon: "#261838", sun: "#e4d0ea", sunA: 0.12, sunX: 30, sunY: 70 },
    { t: 1380, prefer: "light", zenith: "#080a16", mid: "#0e1222", horizon: "#141828", sun: "#d0d8ee", sunA: 0.1, sunX: 70, sunY: 16 }
  ].map(function (k) {
    return {
      t: k.t,
      prefer: k.prefer,
      zenith: hexToRgb(k.zenith),
      mid: hexToRgb(k.mid),
      horizon: hexToRgb(k.horizon),
      sun: hexToRgb(k.sun),
      sunA: k.sunA,
      sunX: k.sunX,
      sunY: k.sunY
    };
  });

  function lin(c) {
    c = c / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function luminance(rgb) {
    return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  }

  function contrast(a, b) {
    var L1 = luminance(a);
    var L2 = luminance(b);
    var hi = Math.max(L1, L2);
    var lo = Math.min(L1, L2);
    return (hi + 0.05) / (lo + 0.05);
  }

  function srgbToLinear(c) {
    c = c / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function linearToSrgb(c) {
    var v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(Math.max(c, 0), 1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, v)) * 255);
  }

  function rgbToOklab(rgb) {
    var R = srgbToLinear(rgb[0]);
    var G = srgbToLinear(rgb[1]);
    var B = srgbToLinear(rgb[2]);
    var l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    var m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    var s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    return {
      L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
    };
  }

  function oklabToRgb(lab) {
    var l = lab.L + 0.3963377774 * lab.a + 0.2158037573 * lab.b;
    var m = lab.L - 0.1055613458 * lab.a - 0.0638541728 * lab.b;
    var s = lab.L - 0.0894841775 * lab.a - 1.291485548 * lab.b;
    l = l * l * l;
    m = m * m * m;
    s = s * s * s;
    return [
      linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
    ];
  }

  function mix(a, b, t) {
    var A = rgbToOklab(a);
    var B = rgbToOklab(b);
    return oklabToRgb({
      L: A.L + (B.L - A.L) * t,
      a: A.a + (B.a - A.a) * t,
      b: A.b + (B.b - A.b) * t
    });
  }

  function pushRgb(rgb, dir, amount) {
    var target = dir > 0 ? [255, 252, 248] : [8, 7, 16];
    return [
      Math.round(rgb[0] + (target[0] - rgb[0]) * amount),
      Math.round(rgb[1] + (target[1] - rgb[1]) * amount),
      Math.round(rgb[2] + (target[2] - rgb[2]) * amount)
    ];
  }

  function escapeStop(rgb, prefer) {
    var c = rgb;
    for (var i = 0; i < 8; i++) {
      var L = luminance(c);
      if (L <= 0.15 || L >= 0.32) return c;
      c = pushRgb(c, prefer === "dark" ? 1 : -1, 0.28);
    }
    return c;
  }

  function smooth(t) {
    return t * t * (3 - 2 * t);
  }

  function frameAt(mins) {
    var t = ((mins % 1440) + 1440) % 1440;
    var frames = KEYFRAMES;
    var i;
    var a = frames[frames.length - 1];
    var b = frames[0];
    var span = 1440 - a.t + b.t;
    var dist = t >= a.t ? t - a.t : t + (1440 - a.t);
    for (i = 0; i < frames.length - 1; i++) {
      if (t >= frames[i].t && t <= frames[i + 1].t) {
        a = frames[i];
        b = frames[i + 1];
        span = b.t - a.t;
        dist = t - a.t;
        break;
      }
    }
    var u = span === 0 ? 0 : smooth(dist / span);
    var prefer = u < 0.5 ? a.prefer : b.prefer;
    var mixU = u;
    if (prefer === "dark") {
      var aL = luminance(a.zenith);
      var bL = luminance(b.zenith);
      if (bL + 0.05 < aL) mixU = u * 0.36;
      else if (aL + 0.05 < bL) mixU = 1 - (1 - u) * 0.36;
    }
    return {
      prefer: prefer,
      zenith: escapeStop(mix(a.zenith, b.zenith, mixU), prefer),
      mid: escapeStop(mix(a.mid, b.mid, mixU), prefer),
      horizon: escapeStop(mix(a.horizon, b.horizon, mixU), prefer),
      sun: mix(a.sun, b.sun, u),
      sunA: a.sunA + (b.sunA - a.sunA) * u,
      sunX: a.sunX + (b.sunX - a.sunX) * u,
      sunY: a.sunY + (b.sunY - a.sunY) * u
    };
  }

  function gradientAt(frame, y) {
    if (y <= 0.46) return mix(frame.zenith, frame.mid, y / 0.46);
    return mix(frame.mid, frame.horizon, (y - 0.46) / 0.54);
  }

  function sunAlphaAt(frame, x, y, w, h) {
    var sx = (frame.sunX / 100) * w;
    var sy = (frame.sunY / 100) * h;
    var px = x * w;
    var py = y * h;
    var dist = Math.hypot(px - sx, py - sy);
    var far = 0;
    var corners = [0, 0, w, 0, 0, h, w, h];
    for (var i = 0; i < 4; i++) {
      far = Math.max(far, Math.hypot(corners[i * 2] - sx, corners[i * 2 + 1] - sy));
    }
    var t = far === 0 ? 0 : dist / far;
    var stops = [0, 1, 0.16, 0.55, 0.34, 0.18, 0.58, 0];
    if (t >= 0.58) return 0;
    for (var s = 0; s < 3; s++) {
      var t0 = stops[s * 2];
      var v0 = stops[s * 2 + 1];
      var t1 = stops[(s + 1) * 2];
      var v1 = stops[(s + 1) * 2 + 1];
      if (t >= t0 && t <= t1) {
        var k = (t - t0) / (t1 - t0);
        return frame.sunA * (v0 + (v1 - v0) * k);
      }
    }
    return 0;
  }

  function composite(base, top, alpha) {
    return [
      Math.round(base[0] * (1 - alpha) + top[0] * alpha),
      Math.round(base[1] * (1 - alpha) + top[1] * alpha),
      Math.round(base[2] * (1 - alpha) + top[2] * alpha)
    ];
  }

  var POINTS = [
    [0.5, 0.045],
    [0.22, 0.18],
    [0.32, 0.32],
    [0.78, 0.34],
    [0.28, 0.5],
    [0.7, 0.58],
    [0.3, 0.78],
    [0.4, 0.92]
  ];

  function skySamples(frame, w, h) {
    return POINTS.map(function (p) {
      var base = gradientAt(frame, p[1]);
      var alpha = sunAlphaAt(frame, p[0], p[1], w, h);
      return composite(base, frame.sun, alpha);
    });
  }

  function glassSamples(skies, text) {
    var top = text === "dark" ? [240, 238, 233] : [14, 10, 22];
    var alpha = text === "dark" ? 0.88 : 0.52;
    return skies.map(function (sky) {
      return composite(sky, top, alpha);
    });
  }

  var INK = {
    dark: { ink: [28, 25, 22], soft: [62, 56, 48], faint: [90, 82, 72] },
    light: { ink: [251, 247, 242], soft: [232, 224, 214], faint: [208, 198, 186] }
  };

  function tune(start, backgrounds, text) {
    var toward = text === "dark" ? [10, 9, 8] : [255, 252, 248];
    var c = start.slice();
    var worst = 0;
    for (var n = 0; n < 12; n++) {
      worst = Infinity;
      for (var i = 0; i < backgrounds.length; i++) {
        worst = Math.min(worst, contrast(c, backgrounds[i]));
      }
      if (worst >= 4.6) break;
      c = [
        c[0] + (toward[0] - c[0]) * 0.42,
        c[1] + (toward[1] - c[1]) * 0.42,
        c[2] + (toward[2] - c[2]) * 0.42
      ];
    }
    return {
      color: c.map(function (v) { return Math.round(Math.min(255, Math.max(0, v))); }),
      worst: worst
    };
  }

  function evaluate(frame, w, h, lock) {
    var skies = skySamples(frame, w, h);
    function score(text) {
      var backs = skies.concat(glassSamples(skies, text));
      var ink = tune(INK[text].ink, backs, text);
      var soft = tune(INK[text].soft, backs, text);
      var faint = tune(INK[text].faint, backs, text);
      var worst = Math.min(ink.worst, soft.worst, faint.worst);
      return { text: text, ink: ink.color, soft: soft.color, faint: faint.color, worst: worst, backs: backs };
    }
    if (lock) return score(lock);
    var dark = score("dark");
    var light = score("light");
    return dark.worst >= light.worst ? dark : light;
  }

  var DAY = KEYFRAMES.filter(function (k) { return k.t === 724; })[0];

  function harden(frame, w, h, lock) {
    var report = evaluate(frame, w, h, lock || null);
    var text = lock || report.text;
    var guard = 0;
    while ((report.worst < 4.6 || (text === "dark" && luminance(frame.zenith) < 0.32)) && guard < 14) {
      if (text === "dark") {
        frame.zenith = mix(frame.zenith, DAY.zenith, 0.42);
        frame.mid = mix(frame.mid, DAY.mid, 0.42);
        frame.horizon = mix(frame.horizon, DAY.horizon, 0.42);
        frame.sun = mix(frame.sun, DAY.sun, 0.42);
        frame.sunA = frame.sunA + (DAY.sunA - frame.sunA) * 0.42;
      } else {
        frame.zenith = pushRgb(frame.zenith, -1, 0.2);
        frame.mid = pushRgb(frame.mid, -1, 0.2);
        frame.horizon = pushRgb(frame.horizon, -1, 0.2);
        frame.sunA = frame.sunA * 0.62;
      }
      report = evaluate(frame, w, h, text);
      guard++;
    }
    report.frame = frame;
    return report;
  }

  function resolve(mins, w, h, pref) {
    var frame = frameAt(mins);
    var report = harden(frame, w, h, pref || null);
    var text = report.text;
    return {
      text: text,
      prefer: frame.prefer,
      zenith: report.frame.zenith,
      mid: report.frame.mid,
      horizon: report.frame.horizon,
      sun: report.frame.sun,
      sunA: report.frame.sunA,
      sunX: report.frame.sunX,
      sunY: report.frame.sunY,
      ink: report.ink,
      soft: report.soft,
      faint: report.faint,
      btnBg: text === "dark" ? report.ink : report.ink,
      btnFg: text === "dark" ? [251, 247, 242] : [22, 18, 28],
      minContrast: report.worst
    };
  }

  function chrome(mins, lang) {
    var h = mins / 60;
    var hh = String(Math.floor(mins / 60) % 24).padStart(2, "0");
    var mm = String(mins % 60).padStart(2, "0");
    var isEn = lang === "en";
    var greet = isEn ? "Good evening" : "晚上好";
    var period = isEn ? "Evening" : "晚上";
    if (h < 5 || h >= 23) {
      greet = isEn ? "Late night" : "夜深了";
      period = isEn ? "Late Night" : "深夜";
    } else if (h < 8) {
      greet = isEn ? "Good morning" : "清晨好";
      period = isEn ? "Early Morning" : "清晨";
    } else if (h < 11) {
      greet = isEn ? "Good morning" : "上午好";
      period = isEn ? "Morning" : "上午";
    } else if (h < 13.5) {
      greet = isEn ? "Good afternoon" : "中午好";
      period = isEn ? "Noon" : "正午";
    } else if (h < 17) {
      greet = isEn ? "Good afternoon" : "下午好";
      period = isEn ? "Afternoon" : "下午";
    } else if (h < 19.5) {
      greet = isEn ? "Good evening" : "傍晚好";
      period = isEn ? "Dusk" : "傍晚";
    }
    return { greet: greet, period: period, clock: hh + ":" + mm, stamp: hh + ":" + mm };
  }

  root.__SKY_ENGINE__ = {
    KEYFRAMES: KEYFRAMES,
    resolve: resolve,
    contrast: contrast,
    luminance: luminance,
    chrome: chrome,
    rgbToHex: rgbToHex
  };

  if (!root.document) return;
  if (root.__sky) return;

  var doc = root.document;
  var frozenMins = null;
  var mode = "auto";
  var customMins = 724;
  var shownMins = 0;
  var anim = 0;
  var NOON = 724;
  var MIDNIGHT = 0;

  function clockNow() {
    var d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  }

  try {
    if (root.localStorage.getItem("cat-hidden") === "1" && root.document) {
      root.document.documentElement.dataset.cat = "off";
    }
  } catch (errCat) {
    /* private mode */
  }

  try {
    var storedMode = root.localStorage.getItem("sky-mode");
    if (storedMode === "auto" || storedMode === "noon" || storedMode === "midnight" || storedMode === "custom") mode = storedMode;
    var storedTime = parseInt(root.localStorage.getItem("sky-time") || "", 10);
    if (storedTime >= 0 && storedTime < 1440) customMins = storedTime;
  } catch (err) {
    mode = "auto";
  }

  try {
    var q = new URLSearchParams(root.location.search).get("t");
    if (q) {
      var match = /^(\d{1,2}):(\d{2})$/.exec(q.trim());
      if (match) {
        var hh = Math.min(23, parseInt(match[1], 10));
        var mm = Math.min(59, parseInt(match[2], 10));
        frozenMins = hh * 60 + mm;
      }
    }
  } catch (err2) {
    frozenMins = null;
  }

  function targetMinutes() {
    if (frozenMins !== null) return frozenMins;
    if (mode === "noon") return NOON;
    if (mode === "midnight") return MIDNIGHT;
    if (mode === "custom") return customMins;
    return clockNow();
  }

  var saveTimer = 0;
  function writeMode() {
    try {
      root.localStorage.setItem("sky-mode", mode);
      root.localStorage.setItem("sky-time", String(customMins));
    } catch (err) {
      /* private mode */
    }
  }
  function saveMode(immediate) {
    if (saveTimer) root.clearTimeout(saveTimer);
    saveTimer = 0;
    if (immediate) {
      writeMode();
      return;
    }
    saveTimer = root.setTimeout(function () {
      saveTimer = 0;
      writeMode();
    }, 280);
  }

  var viewW = root.innerWidth || 1440;
  var viewH = root.innerHeight || 900;
  function readViewport() {
    viewW = root.innerWidth || 1440;
    viewH = root.innerHeight || 900;
    if (viewW < 320) viewW = 1440;
    if (viewH < 320) viewH = 900;
  }

  var last = null;
  var greetEl = null;
  var timeEl = null;
  var periodEl = null;
  var themeEl = null;
  var lastClock = "";
  var lastTint = "";

  function skyTint(period) {
    if (period === "傍晚") return "warm";
    if (period === "深夜" || period === "晚上") return "night";
    return "day";
  }

  function paint(result) {
    var el = doc.documentElement;
    var zenith = rgbToHex(result.zenith);
    if (el.dataset.ink !== result.text) el.dataset.ink = result.text;
    var glisseTheme = result.text === "light" ? "dark" : "light";
    if (el.dataset.theme !== glisseTheme) el.dataset.theme = glisseTheme;
    if (el.dataset.skyMode !== mode) el.dataset.skyMode = mode;
    var skyInfo = chrome(((Math.round(shownMins) % 1440) + 1440) % 1440, "zh");
    var tint = skyTint(skyInfo.period);
    if (el.dataset.skyTint !== tint) {
      lastTint = tint;
      el.dataset.skyTint = tint;
    }
    el.style.setProperty("--sky-zenith", zenith);
    el.style.setProperty("--sky-mid", rgbToHex(result.mid));
    el.style.setProperty("--sky-horizon", rgbToHex(result.horizon));
    el.style.setProperty("--sun-rgb", result.sun.join(" "));
    el.style.setProperty("--sun-a", String(Math.max(0, Math.min(1, result.sunA))));
    el.style.setProperty("--sun-x", result.sunX.toFixed(2) + "%");
    el.style.setProperty("--sun-y", result.sunY.toFixed(2) + "%");
    el.style.setProperty("--ink", rgbToHex(result.ink));
    el.style.setProperty("--ink-soft", rgbToHex(result.soft));
    el.style.setProperty("--ink-faint", rgbToHex(result.faint));
    el.style.setProperty("--btn-bg", rgbToHex(result.btnBg));
    el.style.setProperty("--btn-fg", rgbToHex(result.btnFg));
    if (!themeEl || !themeEl.isConnected) themeEl = doc.querySelector('meta[name="theme-color"]');
    if (themeEl && themeEl.getAttribute("content") !== zenith) themeEl.setAttribute("content", zenith);
    last = result;
  }

  function paintChrome() {
    var curLang = doc.documentElement.dataset.lang === "en" ? "en" : "zh";
    var realInfo = chrome(clockNow(), curLang);
    if (!greetEl || !greetEl.isConnected) greetEl = doc.getElementById("greet");
    if (!timeEl || !timeEl.isConnected) timeEl = doc.getElementById("clock-time");
    if (!periodEl || !periodEl.isConnected) periodEl = doc.getElementById("clock-period");
    if (greetEl && greetEl.textContent !== realInfo.greet) greetEl.textContent = realInfo.greet;
    if (timeEl && timeEl.textContent !== realInfo.clock) {
      timeEl.textContent = realInfo.clock;
      timeEl.setAttribute("datetime", realInfo.stamp);
    }
    if (periodEl && periodEl.textContent !== realInfo.period) periodEl.textContent = realInfo.period;
    lastClock = realInfo.clock;
  }

  function reducedMotion() {
    return root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function apply() {
    var mins = ((Math.round(shownMins) % 1440) + 1440) % 1440;
    var previous = last && last.text;
    var result = resolve(mins, viewW, viewH, null);
    paint(result);
    paintChrome();
    if (previous && previous !== result.text) root.dispatchEvent(new Event("inkchange"));
    root.dispatchEvent(new CustomEvent("skychange"));
  }

  function stopTween() {
    if (anim) root.cancelAnimationFrame(anim);
    anim = 0;
  }

  function animateTo(to, wrapForward) {
    stopTween();
    var from = shownMins;
    var delta = to - from;
    if (wrapForward && delta < 0) delta += 1440;
    if (!delta || reducedMotion()) {
      shownMins = to;
      apply();
      return;
    }
    var dur = Math.min(1100, 320 + Math.abs(delta) * 0.45);
    var t0 = root.performance.now();
    var step = function (now) {
      var u = Math.min(1, (now - t0) / dur);
      var e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      shownMins = (from + delta * e) % 1440;
      if (shownMins < 0) shownMins += 1440;
      apply();
      if (u < 1) anim = root.requestAnimationFrame(step);
      else {
        anim = 0;
        shownMins = to;
        apply();
      }
    };
    anim = root.requestAnimationFrame(step);
  }

  function setMode(next) {
    if (next !== "auto" && next !== "noon" && next !== "midnight" && next !== "custom") return;
    frozenMins = null;
    mode = next;
    saveMode(true);
    animateTo(targetMinutes(), true);
  }

  function setTime(mins, scrub) {
    var next = Math.max(0, Math.min(1439, Math.round(mins)));
    frozenMins = null;
    mode = "custom";
    customMins = next;
    saveMode(!scrub);
    if (scrub) {
      stopTween();
      shownMins = next;
      apply();
      return;
    }
    animateTo(next, false);
  }

  shownMins = targetMinutes();
  (function preloadArt(mins) {
    var h = mins / 60;
    var hero = h >= 6 && h < 19 ? "/art/sun.webp" : "/art/moon.webp";
    var pose = h >= 22 || h < 5 ? "sleep" : h < 10 ? "stretch" : h < 17 ? "work" : h < 19 ? "watch" : "sit";
    [hero, "/art/cat_" + pose + ".webp"].forEach(function (href) {
      var link = doc.createElement("link");
      link.rel = "preload";
      link.as = "image";
      link.href = href;
      doc.head.appendChild(link);
    });
  })(shownMins);
  readViewport();
  apply();

  if (doc.readyState === "loading") {
    doc.addEventListener("DOMContentLoaded", paintChrome);
  }

  root.addEventListener("resize", function () {
    readViewport();
    apply();
  });

  root.setInterval(function () {
    if (doc.hidden) return;
    paintChrome();
    if (mode !== "auto" || frozenMins !== null || anim) return;
    var now = clockNow();
    if (now === Math.round(shownMins) % 1440) return;
    shownMins = now;
    apply();
  }, 5000);
  doc.addEventListener("visibilitychange", function () {
    if (doc.hidden) {
      stopTween();
    } else {
      paintChrome();
      if (mode === "auto" && frozenMins === null) {
        shownMins = clockNow();
        apply();
      }
    }
  });

  function restoreSky() {
    greetEl = timeEl = periodEl = null;
    lastClock = "";
    lastTint = "";
    apply();
  }
  doc.addEventListener("astro:after-swap", restoreSky);
  doc.addEventListener("astro:page-load", restoreSky);
  root.addEventListener("yk:langchange", function () {
    lastClock = "";
    paintChrome();
  });

  root.__sky = {
    setMode: setMode,
    setTime: setTime,
    apply: apply,
    flushSave: function () { saveMode(true); },
    state: function () {
      return {
        mode: mode,
        minutes: ((Math.round(shownMins) % 1440) + 1440) % 1440,
        custom: customMins,
        ink: last && last.text,
        minContrast: last && last.minContrast
      };
    }
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
