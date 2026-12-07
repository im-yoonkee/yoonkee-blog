/* 24 小时全站天体光源驱动光学引擎（35 帧 OKLab 超精细光谱 + 日月左升右落轮班上岗制 + 全天候 ≥4.5:1 对比度护航）
   - 白昼班（05:30 → 18:30）：太阳从全站左侧低空升起，经中天弧顶，在全站右侧落下；
     太阳自身经历「丹砂绯红 → 赤橙朝霞 → 琥珀暖金 → 晴昼耀白 → 蜂蜜斜阳 → 熔金落日 → 玫瑰绯紫」色温演变并实时点亮天空。
   - 夜晚班（18:30 → 05:30）：月亮从全站左侧升起接班，经子夜中天，在全站右侧落下交班；
     月光由初升微暖香槟银渐变为中天清冷冰晶银蓝清辉。
   - 支持 URL ?t=06:00 / ?t=17:45 / ?t=22:00 锁定任意时刻预演。 */
(function (root) {
  "use strict";

  var SUN_RISE = 330;  // 05:30 太阳左升上岗
  var SUN_SET = 1110;  // 18:30 太阳右落交班 / 月亮左升接班
  var DAY_SPAN = SUN_SET - SUN_RISE;       // 780 分钟
  var NIGHT_SPAN = 1440 - DAY_SPAN;        // 660 分钟

  function hexToRgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rgbToHex(rgb) {
    function h(n) {
      var s = Math.round(Math.min(255, Math.max(0, n))).toString(16);
      return s.length === 1 ? "0" + s : s;
    }
    return "#" + h(rgb[0]) + h(rgb[1]) + h(rgb[2]);
  }

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function smooth(t) {
    var x = clamp01(t);
    return x * x * (3 - 2 * x);
  }

  /* 计算任意分钟时刻下太阳与月亮的全站百分比轨道（两者均严格从左侧升起、右侧落下、轮班当值） */
  function computeOrbit(mins) {
    var m = ((mins % 1440) + 1440) % 1440;
    var isDayShift = m >= SUN_RISE && m < SUN_SET;

    // 太阳轨道：05:30 (7% vw, 46% vh) -> 12:00 (50% vw, 11% vh) -> 18:30 (93% vw, 46% vh)
    var sunU = clamp01((m - SUN_RISE) / DAY_SPAN);
    var sunSin = isDayShift ? Math.sin(sunU * Math.PI) : 0;
    var sunX = 7 + 86 * sunU;
    var sunY = 46 - 35 * Math.pow(Math.max(0, sunSin), 0.82);

    // 晨昏交班 20 分钟柔和淡入淡出包络
    var sunOpacity = 0;
    if (m >= SUN_RISE - 12 && m <= SUN_SET + 12) {
      var fadeInS = smooth((m - (SUN_RISE - 12)) / 26);
      var fadeOutS = 1 - smooth((m - (SUN_SET - 14)) / 26);
      sunOpacity = clamp01(Math.min(fadeInS, fadeOutS));
      if (m < SUN_RISE) {
        sunX = 5.5 + 1.5 * smooth((m - (SUN_RISE - 12)) / 12);
        sunY = 48 - 2 * smooth((m - (SUN_RISE - 12)) / 12);
      } else if (m > SUN_SET) {
        sunX = 93 + 1.5 * smooth((m - SUN_SET) / 12);
        sunY = 46 + 2 * smooth((m - SUN_SET) / 12);
      }
    }

    // 月亮轨道：18:30 (7% vw, 44% vh) -> 00:00 (50% vw, 12% vh) -> 05:30 (93% vw, 44% vh)
    var nightElapsed = m >= SUN_SET ? m - SUN_SET : m + (1440 - SUN_SET);
    var moonU = clamp01(nightElapsed / NIGHT_SPAN);
    var moonSin = !isDayShift ? Math.sin(moonU * Math.PI) : 0;
    var moonX = 7 + 86 * moonU;
    var moonY = 44 - 32 * Math.pow(Math.max(0, moonSin), 0.82);

    var moonOpacity = 0;
    if (!isDayShift) {
      var fadeInM = smooth(nightElapsed / 24);
      var fadeOutM = 1 - smooth((nightElapsed - (NIGHT_SPAN - 24)) / 24);
      moonOpacity = clamp01(Math.min(fadeInM, fadeOutM));
    } else if (m < SUN_RISE + 12) {
      moonOpacity = clamp01(1 - smooth((m - (SUN_RISE - 12)) / 24));
      moonX = 93 + 1.5 * smooth((m - SUN_RISE) / 12);
      moonY = 44 + 2 * smooth((m - SUN_RISE) / 12);
    } else if (m > SUN_SET - 12) {
      moonOpacity = clamp01(smooth((m - (SUN_SET - 12)) / 24));
      moonX = 5.5 + 1.5 * smooth((m - (SUN_SET - 12)) / 12);
      moonY = 46 - 2 * smooth((m - (SUN_SET - 12)) / 12);
    }

    // 当前主光源坐标锚定当值天体（交班瞬间按权重平滑衔接）
    var activeX = isDayShift ? sunX : moonX;
    var activeY = isDayShift ? sunY : moonY;
    var starOpacity = isDayShift ? 0 : clamp01(Math.sin(moonU * Math.PI) * 1.25);

    return {
      duty: isDayShift ? "sun" : "moon",
      sunU: sunU,
      moonU: moonU,
      sunAlt: sunSin,
      moonAlt: moonSin,
      sunX: sunX,
      sunY: sunY,
      sunO: sunOpacity,
      moonX: moonX,
      moonY: moonY,
      moonO: moonOpacity,
      lightX: activeX,
      lightY: activeY,
      starO: starOpacity
    };
  }

  /* 35 个超精细 24 小时唯美天光与光源色温关键帧（晨昏霞光剧变期每 12~18 分钟一帧）
     字段：
     - zenith / mid / horizon: 三段式天穹背景色
     - core: 当值天体光源核心色（决定大气内圈辉光与天体叠染色相）
     - halo: 光源外圈散射霞光色（决定瑞利/米氏散射外晕与云层受光边缘）
     - sunA: 大气主光源散射强度
     - washA: 低仰角地平线朝霞/晚霞横带强度
     - tintA: 莫奈油彩天体自身的动态色温叠染浓度（0 为原画奶黄/银白，高值呈现绯红/赤橙/熔金） */
  var RAW_KEYFRAMES = [
    { t: 0,    prefer: "light", zenith: "#0c162b", mid: "#162643", horizon: "#24395b", core: "#e6f0ff", halo: "#8fb6ff", sunA: 0.20, washA: 0.00, tintA: 0.06 },
    { t: 60,   prefer: "light", zenith: "#0d182e", mid: "#182947", horizon: "#273d60", core: "#e4eeff", halo: "#8cb3fc", sunA: 0.19, washA: 0.00, tintA: 0.06 },
    { t: 120,  prefer: "light", zenith: "#0f1a32", mid: "#1a2d4c", horizon: "#2b4266", core: "#e5eeff", halo: "#8eb5fa", sunA: 0.18, washA: 0.00, tintA: 0.05 },
    { t: 180,  prefer: "light", zenith: "#121e37", mid: "#1f3253", horizon: "#32496e", core: "#e8eeff", halo: "#96b8f6", sunA: 0.18, washA: 0.00, tintA: 0.05 },
    { t: 240,  prefer: "light", zenith: "#162340", mid: "#263a5e", horizon: "#3e5478", core: "#efe9dd", halo: "#a8bce8", sunA: 0.17, washA: 0.04, tintA: 0.10 },
    { t: 280,  prefer: "light", zenith: "#1d294b", mid: "#344469", horizon: "#595577", core: "#f4d5cb", halo: "#c48ca8", sunA: 0.19, washA: 0.14, tintA: 0.22 },
    { t: 305,  prefer: "light", zenith: "#273156", mid: "#494a6f", horizon: "#7c586d", core: "#ff8589", halo: "#d96b7e", sunA: 0.22, washA: 0.26, tintA: 0.45 },
    { t: 320,  prefer: "light", zenith: "#313960", mid: "#5c5174", horizon: "#965e67", core: "#ff6670", halo: "#e8686d", sunA: 0.25, washA: 0.34, tintA: 0.62 },
    // ── 05:30 破晓日出（太阳左升：丹砂绯红 → 赤橙 → 琥珀金） ──
    { t: 334,  prefer: "dark",  zenith: "#9bb0ce", mid: "#c7a9ba", horizon: "#eba99b", core: "#ff565e", halo: "#ff7d6e", sunA: 0.38, washA: 0.44, tintA: 0.72 },
    { t: 350,  prefer: "dark",  zenith: "#97b2d1", mid: "#c4b1c1", horizon: "#f0b79c", core: "#ff6d4a", halo: "#ff9468", sunA: 0.38, washA: 0.40, tintA: 0.62 },
    { t: 368,  prefer: "dark",  zenith: "#91b4d5", mid: "#babfd1", horizon: "#f2c8a6", core: "#ff8b42", halo: "#ffb169", sunA: 0.36, washA: 0.34, tintA: 0.48 },
    { t: 388,  prefer: "dark",  zenith: "#8cb6d8", mid: "#b3c8dc", horizon: "#f0d6b7", core: "#ffac4f", halo: "#ffcd80", sunA: 0.34, washA: 0.26, tintA: 0.34 },
    { t: 412,  prefer: "dark",  zenith: "#88b7db", mid: "#b0cee2", horizon: "#ece0cc", core: "#ffc968", halo: "#ffe19c", sunA: 0.32, washA: 0.16, tintA: 0.20 },
    { t: 445,  prefer: "dark",  zenith: "#86b8dd", mid: "#aed2e6", horizon: "#e5e6df", core: "#ffde85", halo: "#ffebb5", sunA: 0.30, washA: 0.08, tintA: 0.10 },
    { t: 485,  prefer: "dark",  zenith: "#84b7dc", mid: "#abd2e8", horizon: "#dfebf2", core: "#ffec9f", halo: "#fff3c8", sunA: 0.28, washA: 0.03, tintA: 0.04 },
    { t: 540,  prefer: "dark",  zenith: "#82b5db", mid: "#a7d0e8", horizon: "#dbeaf3", core: "#fff3be", halo: "#fff7d8", sunA: 0.28, washA: 0.00, tintA: 0.00 },
    { t: 600,  prefer: "dark",  zenith: "#80b3da", mid: "#a3cde6", horizon: "#d7e8f3", core: "#fff6cc", halo: "#fff9e2", sunA: 0.29, washA: 0.00, tintA: 0.00 },
    { t: 660,  prefer: "dark",  zenith: "#7db0d8", mid: "#9fc9e4", horizon: "#d3e6f2", core: "#fff8d6", halo: "#fffbe8", sunA: 0.30, washA: 0.00, tintA: 0.00 },
    // ── 12:00 正午中天（太阳在 50% vw 弧顶，纯净耀白暖金） ──
    { t: 720,  prefer: "dark",  zenith: "#7badd6", mid: "#9cc6e2", horizon: "#d0e4f1", core: "#fff9de", halo: "#fffcea", sunA: 0.31, washA: 0.00, tintA: 0.00 },
    { t: 780,  prefer: "dark",  zenith: "#7eafd7", mid: "#a0c8e3", horizon: "#d5e5f0", core: "#fff6cf", halo: "#fff8e0", sunA: 0.30, washA: 0.00, tintA: 0.00 },
    { t: 840,  prefer: "dark",  zenith: "#83b3d8", mid: "#a7cce4", horizon: "#dce7ee", core: "#fff0b8", halo: "#fff4cf", sunA: 0.29, washA: 0.02, tintA: 0.04 },
    { t: 900,  prefer: "dark",  zenith: "#89b6d8", mid: "#b0cfe2", horizon: "#e5e4df", core: "#ffe38e", halo: "#ffedb2", sunA: 0.30, washA: 0.07, tintA: 0.12 },
    { t: 960,  prefer: "dark",  zenith: "#90b7d6", mid: "#bbcada", horizon: "#eddac8", core: "#ffca68", halo: "#ffe096", sunA: 0.32, washA: 0.16, tintA: 0.24 },
    { t: 1005, prefer: "dark",  zenith: "#97b4d2", mid: "#c6c1d0", horizon: "#f1cab0", core: "#ffaa50", halo: "#ffc978", sunA: 0.35, washA: 0.28, tintA: 0.40 },
    { t: 1035, prefer: "dark",  zenith: "#9db0cd", mid: "#d0b6c4", horizon: "#f3ba9b", core: "#ff8646", halo: "#ffab64", sunA: 0.38, washA: 0.38, tintA: 0.56 },
    { t: 1060, prefer: "dark",  zenith: "#a4aac7", mid: "#d6adbc", horizon: "#efa693", core: "#ff6052", halo: "#ff8568", sunA: 0.39, washA: 0.45, tintA: 0.68 },
    // ── 18:00 绯红晚霞与暮紫余晖（转入深邃夜墨白字，保留饱满晚霞红紫饱和度） ──
    { t: 1080, prefer: "light", zenith: "#303459", mid: "#63486b", horizon: "#9e5762", core: "#f54860", halo: "#ff7076", sunA: 0.26, washA: 0.36, tintA: 0.76 },
    { t: 1098, prefer: "light", zenith: "#242b4e", mid: "#4c3b61", horizon: "#814b61", core: "#e0486c", halo: "#d9647c", sunA: 0.23, washA: 0.28, tintA: 0.72 },
    // ── 18:30 月亮左升接班（微暖香槟初月 → 莫奈静谧深海夜蓝） ──
    { t: 1116, prefer: "light", zenith: "#1c2646", mid: "#33375a", horizon: "#554868", core: "#f5e5c6", halo: "#c8b8c8", sunA: 0.20, washA: 0.14, tintA: 0.18 },
    { t: 1145, prefer: "light", zenith: "#172441", mid: "#283759", horizon: "#435172", core: "#f0eedc", halo: "#a9bde4", sunA: 0.20, washA: 0.04, tintA: 0.10 },
    { t: 1185, prefer: "light", zenith: "#15233f", mid: "#243757", horizon: "#3e5270", core: "#ebf1ff", halo: "#9ec0f8", sunA: 0.21, washA: 0.00, tintA: 0.06 },
    { t: 1230, prefer: "light", zenith: "#14223d", mid: "#223554", horizon: "#3c506e", core: "#e8f0ff", halo: "#9ac0ff", sunA: 0.22, washA: 0.00, tintA: 0.05 },
    { t: 1290, prefer: "light", zenith: "#13203a", mid: "#203251", horizon: "#384d6b", core: "#e6f0ff", halo: "#96bdff", sunA: 0.22, washA: 0.00, tintA: 0.05 },
    { t: 1350, prefer: "light", zenith: "#101d35", mid: "#1c2e4c", horizon: "#304564", core: "#e6f0ff", halo: "#93baff", sunA: 0.21, washA: 0.00, tintA: 0.06 },
    { t: 1400, prefer: "light", zenith: "#0e1930", mid: "#182946", horizon: "#283d5d", core: "#e6f0ff", halo: "#90b8ff", sunA: 0.20, washA: 0.00, tintA: 0.06 }
  ];

  var KEYFRAMES = RAW_KEYFRAMES.map(function (k) {
    var orb = computeOrbit(k.t);
    return {
      t: k.t,
      prefer: k.prefer,
      zenith: hexToRgb(k.zenith),
      mid: hexToRgb(k.mid),
      horizon: hexToRgb(k.horizon),
      sun: hexToRgb(k.core),
      halo: hexToRgb(k.halo),
      sunA: k.sunA,
      washA: k.washA,
      tintA: k.tintA,
      sunX: orb.lightX,
      sunY: orb.lightY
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

  /* 仅沿 OKLab 明度轴平移以保住朝霞晚霞原生色相与饱和度，绝不用正午蓝冲淡红霞 */
  function shiftLightness(rgb, deltaL) {
    var lab = rgbToOklab(rgb);
    lab.L = Math.max(0.08, Math.min(0.96, lab.L + deltaL));
    return oklabToRgb(lab);
  }

  function escapeStop(rgb, prefer) {
    var c = rgb;
    for (var i = 0; i < 10; i++) {
      var L = luminance(c);
      if (prefer === "dark" && L >= 0.33) return c;
      if (prefer === "light" && L <= 0.16) return c;
      c = shiftLightness(c, prefer === "dark" ? 0.065 : -0.065);
    }
    return c;
  }

  function frameAt(mins) {
    var t = ((mins % 1440) + 1440) % 1440;
    var frames = KEYFRAMES;
    var a = frames[frames.length - 1];
    var b = frames[0];
    var span = 1440 - a.t + b.t;
    var dist = t >= a.t ? t - a.t : t + (1440 - a.t);
    for (var i = 0; i < frames.length - 1; i++) {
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
    if (a.prefer !== b.prefer) {
      // 明暗墨色切换边界（05:27 与 17:50）规避中等灰死区，保持霞光色相平滑过渡
      mixU = u < 0.5 ? u * 0.42 : 1 - (1 - u) * 0.42;
    }
    var orb = computeOrbit(t);
    return {
      prefer: prefer,
      zenith: escapeStop(mix(a.zenith, b.zenith, mixU), prefer),
      mid: escapeStop(mix(a.mid, b.mid, mixU), prefer),
      horizon: escapeStop(mix(a.horizon, b.horizon, mixU), prefer),
      sun: mix(a.sun, b.sun, u),
      halo: mix(a.halo, b.halo, u),
      sunA: a.sunA + (b.sunA - a.sunA) * u,
      washA: a.washA + (b.washA - a.washA) * u,
      tintA: a.tintA + (b.tintA - a.tintA) * u,
      sunX: orb.lightX,
      sunY: orb.lightY,
      orbit: orb
    };
  }

  function gradientAt(frame, y) {
    if (y <= 0.48) return mix(frame.zenith, frame.mid, y / 0.48);
    return mix(frame.mid, frame.horizon, (y - 0.48) / 0.52);
  }

  function sunAlphaAt(frame, x, y, w, h) {
    var sx = (frame.sunX / 100) * w;
    var sy = (frame.sunY / 100) * h;
    var px = x * w;
    var py = y * h;
    var dist = Math.hypot(px - sx, py - sy);
    var far = Math.max(w, h) * 0.95;
    var t = far === 0 ? 0 : dist / far;
    var stops = [0, 1, 0.16, 0.58, 0.36, 0.20, 0.64, 0];
    if (t >= 0.64) return 0;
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
    var a = clamp01(alpha);
    return [
      Math.round(base[0] * (1 - a) + top[0] * a),
      Math.round(base[1] * (1 - a) + top[1] * a),
      Math.round(base[2] * (1 - a) + top[2] * a)
    ];
  }

  var POINTS = [
    [0.5, 0.05],
    [0.16, 0.18],
    [0.84, 0.18],
    [0.32, 0.34],
    [0.72, 0.36],
    [0.25, 0.54],
    [0.68, 0.60],
    [0.35, 0.80],
    [0.50, 0.92]
  ];

  function skySamples(frame, w, h) {
    return POINTS.map(function (p) {
      var base = gradientAt(frame, p[1]);
      var alpha = sunAlphaAt(frame, p[0], p[1], w, h);
      var lit = composite(base, frame.halo, alpha * 0.72);
      lit = composite(lit, frame.sun, alpha * 0.35);
      if (frame.washA > 0.01 && p[1] > 0.45) {
        var wy = (p[1] - 0.45) / 0.55;
        lit = composite(lit, frame.halo, frame.washA * wy * 0.32);
      }
      return lit;
    });
  }

  function glassSamples(skies, text) {
    var top = text === "dark" ? [240, 238, 233] : [18, 20, 32];
    var alpha = text === "dark" ? 0.88 : 0.62;
    return skies.map(function (sky) {
      return composite(sky, top, alpha);
    });
  }

  var INK = {
    dark: { ink: [26, 24, 22], soft: [72, 67, 60], faint: [96, 89, 80] },
    light: { ink: [251, 248, 243], soft: [226, 220, 211], faint: [198, 190, 180] }
  };

  function worstContrast(rgb, backgrounds) {
    var w = Infinity;
    for (var i = 0; i < backgrounds.length; i++) {
      var c = contrast(rgb, backgrounds[i]);
      if (c < w) w = c;
    }
    return w;
  }

  function lerpRgb(a, b, t) {
    return [
      Math.round(Math.min(255, Math.max(0, a[0] + (b[0] - a[0]) * t))),
      Math.round(Math.min(255, Math.max(0, a[1] + (b[1] - a[1]) * t))),
      Math.round(Math.min(255, Math.max(0, a[2] + (b[2] - a[2]) * t)))
    ];
  }

  /* 连续二分法精确求解刚好满足 targetRatio 的字色，杜绝大步长过冲导致 faint 比 soft 更深 */
  function tune(start, backgrounds, text, targetRatio) {
    var toward = text === "dark" ? [10, 9, 8] : [255, 253, 250];
    var w0 = worstContrast(start, backgrounds);
    if (w0 >= targetRatio) {
      return { color: start.slice(), worst: w0 };
    }
    var w1 = worstContrast(toward, backgrounds);
    if (w1 <= targetRatio) {
      return { color: toward.slice(), worst: w1 };
    }
    var lo = 0;
    var hi = 1;
    for (var n = 0; n < 14; n++) {
      var mid = (lo + hi) * 0.5;
      var cand = lerpRgb(start, toward, mid);
      if (worstContrast(cand, backgrounds) >= targetRatio) {
        hi = mid;
      } else {
        lo = mid;
      }
    }
    var out = lerpRgb(start, toward, hi);
    return { color: out, worst: worstContrast(out, backgrounds) };
  }

  function evaluate(frame, w, h, lock) {
    var skies = skySamples(frame, w, h);
    function score(text) {
      var backs = skies.concat(glassSamples(skies, text));
      var ink = tune(INK[text].ink, backs, text, 7.6);
      var soft = tune(INK[text].soft, backs, text, 5.7);
      var faint = tune(INK[text].faint, backs, text, 4.58);
      var lumGap = Math.abs(luminance(ink.color) - luminance(faint.color));
      var worst = Math.min(faint.worst, soft.worst, ink.worst);
      var rank = Math.min(faint.worst, soft.worst * (4.58 / 5.7), ink.worst * (4.58 / 7.6));
      return {
        text: text,
        ink: ink.color,
        soft: soft.color,
        faint: faint.color,
        worst: worst,
        rank: rank,
        faintWorst: faint.worst,
        inkWorst: ink.worst,
        lumGap: lumGap,
        backs: backs
      };
    }
    if (lock) return score(lock);
    var dark = score("dark");
    var light = score("light");
    return dark.rank >= light.rank ? dark : light;
  }

  function harden(frame, w, h, lock) {
    var report = evaluate(frame, w, h, lock || null);
    var text = lock || report.text;
    var guard = 0;
    while (
      (report.faintWorst < 4.56 ||
        report.inkWorst < 7.2 ||
        report.lumGap < (text === "dark" ? 0.055 : 0.22) ||
        (text === "dark" && luminance(frame.zenith) < 0.34)) &&
      guard < 18
    ) {
      if (text === "dark") {
        frame.zenith = shiftLightness(frame.zenith, 0.05);
        frame.mid = shiftLightness(frame.mid, 0.05);
        frame.horizon = shiftLightness(frame.horizon, 0.042);
        frame.washA = frame.washA * 0.86;
      } else {
        frame.zenith = shiftLightness(frame.zenith, -0.052);
        frame.mid = shiftLightness(frame.mid, -0.052);
        frame.horizon = shiftLightness(frame.horizon, -0.052);
        frame.sunA = frame.sunA * 0.8;
        frame.washA = frame.washA * 0.8;
      }
      report = evaluate(frame, w, h, text);
      guard++;
    }
    report.frame = frame;
    return report;
  }

  var resolveCache = new Array(1440);
  var resolveAspect = 0;

  function resolve(mins, w, h, pref) {
    var clean = ((Math.round(mins) % 1440) + 1440) % 1440;
    var aspect = h > 0 ? Math.round((w / h) * 20) : 32;
    if (!pref) {
      if (aspect !== resolveAspect) {
        resolveAspect = aspect;
        resolveCache = new Array(1440);
      } else if (resolveCache[clean]) {
        return resolveCache[clean];
      }
    }
    var frame = frameAt(clean);
    var report = harden(frame, w, h, pref || null);
    var text = report.text;
    var out = {
      text: text,
      prefer: frame.prefer,
      zenith: report.frame.zenith,
      mid: report.frame.mid,
      horizon: report.frame.horizon,
      sun: report.frame.sun,
      halo: report.frame.halo,
      sunA: report.frame.sunA,
      washA: report.frame.washA,
      tintA: report.frame.tintA,
      sunX: report.frame.sunX,
      sunY: report.frame.sunY,
      orbit: report.frame.orbit,
      ink: report.ink,
      soft: report.soft,
      faint: report.faint,
      btnBg: report.ink,
      btnFg: text === "dark" ? [251, 248, 243] : [20, 22, 34],
      minContrast: report.worst
    };
    if (!pref) resolveCache[clean] = out;
    return out;
  }

  function chrome(mins, lang) {
    var clean = ((Math.round(mins) % 1440) + 1440) % 1440;
    var h = clean / 60;
    var hh = String(Math.floor(clean / 60) % 24).padStart(2, "0");
    var mm = String(clean % 60).padStart(2, "0");
    var isEn = lang === "en";

    var greet = isEn ? "Good evening" : "晚上好";
    var period = isEn ? "Moonlight" : "月光";

    if (h < 4.5 || h >= 23) {
      greet = isEn ? "Late night" : "夜深了";
      period = isEn ? "Starry Night" : "星夜";
    } else if (h < 5.5) {
      greet = isEn ? "Before dawn" : "破晓前";
      period = isEn ? "First Light" : "微曦";
    } else if (h < 6.6) {
      greet = isEn ? "Good morning" : "清晨好";
      period = isEn ? "Rosy Dawn" : "朝霞";
    } else if (h < 9.0) {
      greet = isEn ? "Good morning" : "早上好";
      period = isEn ? "Morning Light" : "晨光";
    } else if (h < 11.2) {
      greet = isEn ? "Good morning" : "上午好";
      period = isEn ? "Clear Sky" : "晴空";
    } else if (h < 13.8) {
      greet = isEn ? "Good afternoon" : "中午好";
      period = isEn ? "High Noon" : "正午";
    } else if (h < 16.3) {
      greet = isEn ? "Good afternoon" : "下午好";
      period = isEn ? "Warm Sun" : "暖阳";
    } else if (h < 17.5) {
      greet = isEn ? "Good afternoon" : "傍晚好";
      period = isEn ? "Golden Hour" : "斜阳";
    } else if (h < 18.15) {
      greet = isEn ? "Good evening" : "傍晚好";
      period = isEn ? "Sunset Glow" : "晚霞";
    } else if (h < 18.7) {
      greet = isEn ? "Good evening" : "傍晚好";
      period = isEn ? "Afterglow" : "余晖";
    }

    return { greet: greet, period: period, clock: hh + ":" + mm, stamp: hh + ":" + mm };
  }

  root.__SKY_ENGINE__ = {
    KEYFRAMES: KEYFRAMES,
    SUN_RISE: SUN_RISE,
    SUN_SET: SUN_SET,
    orbit: computeOrbit,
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
  var customMins = 720;
  var shownMins = 0;
  var anim = 0;
  var NOON = 720;
  var MIDNIGHT = 1320; // 22:00 经典月夜清辉位（月亮正悬夜空）

  function clockNow() {
    var d = new Date();
    return d.getHours() * 60 + d.getMinutes();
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
  var phaseEl = null;
  var themeEl = null;

  function skyTintFor(mins, result) {
    if (result.orbit.duty === "moon" || result.text === "light") {
      if (mins >= 1070 && mins <= 1120) return "afterglow";
      if (mins >= 295 && mins < 334) return "afterglow";
      return "night";
    }
    if (result.tintA >= 0.32) return "warm";
    return "day";
  }

  var appliedVars = {};
  function setRootVar(el, name, val) {
    if (appliedVars[name] === val && el.style.getPropertyValue(name) === val) return;
    appliedVars[name] = val;
    el.style.setProperty(name, val);
  }

  function paint(result, mins) {
    var el = doc.documentElement;
    var zenith = rgbToHex(result.zenith);
    if (el.dataset.ink !== result.text) el.dataset.ink = result.text;
    var glisseTheme = result.text === "light" ? "dark" : "light";
    if (el.dataset.theme !== glisseTheme) el.dataset.theme = glisseTheme;
    if (el.dataset.skyMode !== mode) el.dataset.skyMode = mode;

    var tint = skyTintFor(mins, result);
    if (el.dataset.skyTint !== tint) el.dataset.skyTint = tint;
    var duty = result.orbit.duty;
    if (el.dataset.skyDuty !== duty) el.dataset.skyDuty = duty;
    var hasWash = result.washA > 0.008 ? "1" : "0";
    if (el.dataset.skyWash !== hasWash) el.dataset.skyWash = hasWash;

    setRootVar(el, "--sky-zenith", zenith);
    setRootVar(el, "--sky-mid", rgbToHex(result.mid));
    setRootVar(el, "--sky-horizon", rgbToHex(result.horizon));
    setRootVar(el, "--sun-rgb", result.sun.join(" "));
    setRootVar(el, "--halo-rgb", result.halo.join(" "));
    setRootVar(el, "--sun-a", String(clamp01(result.sunA).toFixed(3)));
    setRootVar(el, "--wash-a", String(clamp01(result.washA).toFixed(3)));
    setRootVar(el, "--orb-tint-a", String(clamp01(result.tintA).toFixed(3)));
    setRootVar(el, "--sun-x", result.sunX.toFixed(2) + "%");
    setRootVar(el, "--sun-y", result.sunY.toFixed(2) + "%");
    setRootVar(el, "--ink", rgbToHex(result.ink));
    setRootVar(el, "--ink-soft", rgbToHex(result.soft));
    setRootVar(el, "--ink-faint", rgbToHex(result.faint));
    setRootVar(el, "--btn-bg", rgbToHex(result.btnBg));
    setRootVar(el, "--btn-fg", rgbToHex(result.btnFg));

    if (!themeEl || !themeEl.isConnected) themeEl = doc.querySelector('meta[name="theme-color"]');
    if (themeEl && themeEl.getAttribute("content") !== zenith) themeEl.setAttribute("content", zenith);
    last = result;
  }

  function paintChrome() {
    var curLang = doc.documentElement.dataset.lang === "en" ? "en" : "zh";
    var skyMins = ((Math.round(shownMins) % 1440) + 1440) % 1440;
    var displayClockMins = (mode === "auto" && frozenMins === null) ? clockNow() : skyMins;
    var realInfo = chrome(displayClockMins, curLang);
    var phaseInfo = chrome(skyMins, curLang);

    if (!greetEl || !greetEl.isConnected) greetEl = doc.getElementById("greet");
    if (!timeEl || !timeEl.isConnected) timeEl = doc.getElementById("clock-time");
    if (!periodEl || !periodEl.isConnected) periodEl = doc.getElementById("clock-period");
    if (!phaseEl || !phaseEl.isConnected) phaseEl = doc.getElementById("sky-phase-label");

    if (greetEl && greetEl.textContent !== realInfo.greet) greetEl.textContent = realInfo.greet;
    if (timeEl && timeEl.textContent !== realInfo.clock) {
      timeEl.textContent = realInfo.clock;
      timeEl.setAttribute("datetime", realInfo.stamp);
    }
    if (periodEl && periodEl.textContent !== phaseInfo.period) periodEl.textContent = phaseInfo.period;
    if (phaseEl && phaseEl.textContent !== phaseInfo.period) phaseEl.textContent = phaseInfo.period;
  }

  function reducedMotion() {
    return root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function apply() {
    var mins = ((Math.round(shownMins) % 1440) + 1440) % 1440;
    var previous = last && last.text;
    var result = resolve(mins, viewW, viewH, null);
    paint(result, mins);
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
    var orb = computeOrbit(mins);
    var hero = orb.duty === "sun" ? "/art/sun.webp" : "/art/moon.webp";
    [hero, "/art/cloud1.webp"].forEach(function (href) {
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

  /* 切页时 <html> 天色变量已在 before-swap 零损耗继承，只需轻量填充新页面的时钟与问候语 DOM，避免重复触发全站 skychange 风暴 */
  function restoreSky() {
    greetEl = timeEl = periodEl = phaseEl = null;
    if (!last) apply();
    else paintChrome();
  }
  doc.addEventListener("astro:page-load", restoreSky);
  root.addEventListener("yk:langchange", function () {
    paintChrome();
  });

  root.__sky = {
    setMode: setMode,
    setTime: setTime,
    apply: apply,
    flushSave: function () { saveMode(true); },
    state: function () {
      var m = ((Math.round(shownMins) % 1440) + 1440) % 1440;
      return {
        mode: mode,
        minutes: m,
        custom: customMins,
        ink: last && last.text,
        minContrast: last && last.minContrast,
        orbit: (last && last.orbit) || computeOrbit(m)
      };
    }
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
