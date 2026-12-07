/* 清透液态玻璃（Clear Liquid Glass）边缘折射与纯 GPU 零重绘天体彩虹棱镜贴图引擎
   - 径向 360° 三棱镜光谱环仅在组件首次挂载（或尺寸变化）时生成 1 次并永久缓存于显存；
   - 太阳/月亮移动或拖动时间滑块时，仅以 0.002ms 纯浮点更新 CSS 变量 --cel-deg，由 GPU conic-gradient 掩膜 120fps 无断续连续旋转。 */

const SVG_NS = "http://www.w3.org/2000/svg";

const isLowEndDevice = () =>
  typeof navigator !== "undefined" &&
  ((navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4) ||
    (navigator.deviceMemory > 0 && navigator.deviceMemory <= 4) ||
    Boolean(navigator.connection?.saveData));

export const canRefractBackdrop = () =>
  typeof CSS !== "undefined" &&
  !isLowEndDevice() &&
  CSS.supports("backdrop-filter", "blur(1px)") &&
  /Chrom(?:e|ium)\//.test(navigator.userAgent);

const MAX_REFRACT_AREA = 500000;
const PRISM_BAND = 2.35;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// 缓存视口宽高与滚动偏移，避免在 skychange 修改根元素 CSS 变量后立即读取 window.innerWidth / scrollY 触发全文档强制同步回流
let cachedVw = typeof window !== "undefined" ? window.innerWidth || 1440 : 1440;
let cachedVh = typeof window !== "undefined" ? window.innerHeight || 900 : 900;
let cachedScrollY = typeof window !== "undefined" ? window.scrollY || 0 : 0;
if (typeof window !== "undefined") {
  window.addEventListener(
    "resize",
    () => {
      cachedVw = window.innerWidth || 1440;
      cachedVh = window.innerHeight || 900;
    },
    { passive: true },
  );
  window.addEventListener(
    "scroll",
    () => {
      cachedScrollY = window.scrollY || 0;
    },
    { passive: true },
  );
}

function readCelestialLightPx() {
  const vw = cachedVw;
  const vh = cachedVh;
  const orb = window.__sky?.state?.()?.orbit;
  const pctX = orb ? orb.lightX : 24;
  const pctY = orb ? orb.lightY : 14;
  const scrollLift = Math.min(cachedScrollY * 0.65, vh * 0.42);
  return { lx: (pctX / 100) * vw, ly: (pctY / 100) * vh - scrollLift, pctX };
}

function updateElementCelestialDeg(el, light = readCelestialLightPx()) {
  const b = el._celBox;
  const target = el._prismEl;
  if (!b || !b.w || !b.h || !target) return;
  let dx = light.lx - b.cx;
  let dy = light.ly - b.cy;
  if (dx * dx + dy * dy < 324) {
    dx = (light.pctX - 50) * 0.6;
    dy = -24;
  }
  let deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  const val = `${deg.toFixed(1)}deg`;
  if (target._celDeg !== val) {
    target._celDeg = val;
    target.style.setProperty("--cel-deg", val);
  }
}

function roundedEdge(px, py, hw, hh, r, out) {
  const qx = Math.abs(px) - hw + r;
  const qy = Math.abs(py) - hh + r;
  if (qx > 0 && qy > 0) {
    if (r <= 0) {
      out.dist = Math.hypot(qx, qy);
      out.nx = 0;
      out.ny = 0;
      return;
    }
    const len = Math.hypot(qx, qy);
    out.dist = len - r;
    out.nx = (qx / len) * (px < 0 ? -1 : 1);
    out.ny = (qy / len) * (py < 0 ? -1 : 1);
  } else if (qx > qy) {
    out.dist = qx - r;
    out.nx = px < 0 ? -1 : 1;
    out.ny = 0;
  } else {
    out.dist = qy - r;
    out.nx = 0;
    out.ny = py < 0 ? -1 : 1;
  }
}

function buildSnellProfile(bezelWidth, thickness) {
  const count = 128;
  const table = new Float32Array(count);
  let maxShift = 0;
  for (let i = 0; i < count; i += 1) {
    const t = Math.max(0.003, i / (count - 1));
    const surface = (1 - (1 - t) ** 4) ** 0.25;
    const inc = Math.atan((1 - t) ** 3 / surface ** 3);
    const ref = Math.asin(Math.sin(inc) / 1.5);
    const shift = Math.tan(inc - ref) * (thickness + surface * bezelWidth);
    table[i] = shift;
    if (shift > maxShift) maxShift = shift;
  }
  return { table, maxShift: Math.max(0.001, maxShift) };
}

let sharedCanvas = null;
function getCanvas(w, h) {
  if (!sharedCanvas) sharedCanvas = document.createElement("canvas");
  sharedCanvas.width = w;
  sharedCanvas.height = h;
  return sharedCanvas;
}

const rimCache = new Map();
const prismRingCache = new Map();
const lensCache = new Map();

// 基础清透玻璃细边（仅按尺寸生成 1 次）
export function buildRimUrl(width, height, radius, edgeAlpha = 0.22) {
  const dpr = isLowEndDevice() ? 1 : Math.min(window.devicePixelRatio || 1, 1.75);
  const key = `base|${width}|${height}|${radius}|${edgeAlpha}|${dpr}`;
  if (rimCache.has(key)) return rimCache.get(key);

  const cols = Math.max(2, Math.round(width * dpr));
  const rows = Math.max(2, Math.round(height * dpr));
  const cvs = getCanvas(cols, rows);
  const ctx = cvs.getContext("2d", { willReadFrequently: true });
  if (!ctx) return "";

  const img = ctx.createImageData(cols, rows);
  const hw = width / 2;
  const hh = height / 2;
  const corner = clamp(radius, 0, Math.min(hw, hh));
  const halfPx = 0.5 / dpr;
  const band = 1.6 + 2 / dpr;
  const edge = { dist: 0, nx: 0, ny: 0 };

  for (let r = 0; r < rows; r += 1) {
    const py = ((r + 0.5) / rows) * height - hh;
    const vDist = hh - Math.abs(py);
    const skipInner = vDist > band ? hw - Math.max(band, vDist < corner ? corner : 0) : 0;
    const skipFrom = skipInner > 0 ? Math.ceil(((hw - skipInner) / width) * cols) : cols;
    const skipTo = cols - skipFrom;

    for (let c = 0; c < cols; c += 1) {
      if (c === skipFrom && skipTo > skipFrom) c = skipTo;
      const px = ((c + 0.5) / cols) * width - hw;
      roundedEdge(px, py, hw, hh, corner, edge);
      const depth = -edge.dist;
      if (depth < -halfPx || depth > 1.6) continue;
      const lined = clamp((Math.min(0.55, depth + halfPx) - Math.max(0, depth - halfPx)) * dpr, 0, 1);
      const alpha = edgeAlpha * lined;
      if (alpha <= 0.002) continue;
      const idx = (r * cols + c) * 4;
      img.data[idx] = 255;
      img.data[idx + 1] = 255;
      img.data[idx + 2] = 255;
      img.data[idx + 3] = Math.round(255 * clamp(alpha, 0, 1));
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = `url("${cvs.toDataURL()}")`;
  rimCache.set(key, url);
  return url;
}

// 360° 全周静态径向三棱镜环贴图（仅按尺寸生成 1 次，由 GPU conic-gradient(--cel-deg) 实时裁剪旋转）
function buildPrismRingUrl(width, height, radius, isNight = false) {
  const dpr = isLowEndDevice() ? 1 : Math.min(window.devicePixelRatio || 1, 1.75);
  const key = `ring|${width}|${height}|${radius}|${isNight ? 1 : 0}|${dpr}`;
  if (prismRingCache.has(key)) return prismRingCache.get(key);

  const cols = Math.max(2, Math.round(width * dpr));
  const rows = Math.max(2, Math.round(height * dpr));
  const cvs = getCanvas(cols, rows);
  const ctx = cvs.getContext("2d", { willReadFrequently: true });
  if (!ctx) return "";

  const img = ctx.createImageData(cols, rows);
  const hw = width / 2;
  const hh = height / 2;
  const corner = clamp(radius, 0, Math.min(hw, hh));
  const halfPx = 0.5 / dpr;
  const band = PRISM_BAND + 2 / dpr;
  const edge = { dist: 0, nx: 0, ny: 0 };

  for (let r = 0; r < rows; r += 1) {
    const py = ((r + 0.5) / rows) * height - hh;
    const vDist = hh - Math.abs(py);
    const skipInner = vDist > band ? hw - Math.max(band, vDist < corner ? corner : 0) : 0;
    const skipFrom = skipInner > 0 ? Math.ceil(((hw - skipInner) / width) * cols) : cols;
    const skipTo = cols - skipFrom;

    for (let c = 0; c < cols; c += 1) {
      if (c === skipFrom && skipTo > skipFrom) c = skipTo;
      const px = ((c + 0.5) / cols) * width - hw;
      roundedEdge(px, py, hw, hh, corner, edge);
      const depth = -edge.dist;
      if (depth < -halfPx || depth > PRISM_BAND) continue;

      const d = Math.max(0, depth);
      const cover = clamp((depth + halfPx) * dpr, 0, 1);
      // 仅在圆角弯折弧肩（法线水平与垂直分量乘积 2|nx||ny| > 0）产生棱镜色散，上下左右平直长边 100% 精确归零，彻底杜绝封闭实线框
      const diag = 2 * Math.abs(edge.nx) * Math.abs(edge.ny);
      if (diag <= 0.015) continue;
      const arcFocus = diag ** 0.82;

      // 真三棱镜折射光谱（外珊瑚绯红橙 -> 极细晶白丝 -> 内冰晶钴蓝紫），严控绿通道权重，彻底根治荧光绿偏色
      const warmBand = Math.exp(-(((d - 0.38) / 0.38) ** 2));
      const specBand = Math.exp(-(((d - 0.88) / 0.22) ** 2));
      const coolBand = Math.exp(-(((d - 1.50) / 0.48) ** 2));
      const wA = warmBand;
      const sA = specBand * 0.48;
      const cA = coolBand * 0.94;
      const sumW = wA + sA + cA;
      if (sumW <= 0.008) continue;

      const rCh = (wA * 1.0 + sA * 1.0 + cA * (isNight ? 0.20 : 0.24)) / sumW;
      const gCh = (wA * (isNight ? 0.34 : 0.40) + sA * 0.94 + cA * (isNight ? 0.48 : 0.50)) / sumW;
      const bCh = (wA * 0.10 + sA * 0.98 + cA * 1.0) / sumW;
      const peak = Math.max(warmBand, specBand * 0.7, coolBand * 0.9);
      const maxAlpha = isNight ? 0.78 : 0.66;

      const idx = (r * cols + c) * 4;
      img.data[idx] = Math.round(255 * clamp(rCh, 0, 1));
      img.data[idx + 1] = Math.round(255 * clamp(gCh, 0, 1));
      img.data[idx + 2] = Math.round(255 * clamp(bCh, 0, 1));
      img.data[idx + 3] = Math.round(255 * clamp(peak * arcFocus * maxAlpha, 0, maxAlpha) * cover);
    }
  }

  ctx.putImageData(img, 0, 0);
  const url = `url("${cvs.toDataURL()}")`;
  prismRingCache.set(key, url);
  return url;
}

function buildRefractMaps(width, height, radius, isLens = false) {
  const cols = Math.max(12, Math.round(width));
  const rows = Math.max(12, Math.round(height));
  const shortSide = Math.min(width, height);
  const bezel = isLens ? clamp(shortSide * 0.24, 6, 18) : clamp(shortSide * 0.38, 10, 38);
  const thickness = isLens ? clamp(shortSide * 0.3, 10, 28) : clamp(shortSide * 0.42, 14, 40);

  const { table, maxShift } = buildSnellProfile(bezel, thickness);
  const cvs = getCanvas(cols, rows);
  const ctx = cvs.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  const field = ctx.createImageData(cols, rows);
  const hw = width / 2;
  const hh = height / 2;
  const corner = clamp(radius, 0, Math.min(hw, hh));
  const round = clamp(Math.max(corner, bezel), 0, Math.min(hw, hh));
  const edge = { dist: 0, nx: 0, ny: 0 };

  for (let r = 0; r < rows; r += 1) {
    const py = ((r + 0.5) / rows) * height - hh;
    for (let c = 0; c < cols; c += 1) {
      const px = ((c + 0.5) / cols) * width - hw;
      roundedEdge(px, py, hw, hh, corner, edge);
      const depth = -edge.dist;
      const idx = (r * cols + c) * 4;

      if (depth <= 0 || depth >= bezel) {
        field.data[idx] = 128;
        field.data[idx + 1] = 128;
        field.data[idx + 2] = 128;
        field.data[idx + 3] = 255;
        continue;
      }

      const pos = (depth / bezel) * (table.length - 1);
      const lo = Math.floor(pos);
      const a = table[lo];
      const b = table[Math.min(lo + 1, table.length - 1)];
      const shift = a + (b - a) * (pos - lo);

      let nx = 0;
      let ny = 0;
      const qx = Math.abs(px) - hw + round;
      const qy = Math.abs(py) - hh + round;
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy);
        nx = (qx / len) * (px < 0 ? -1 : 1);
        ny = (qy / len) * (py < 0 ? -1 : 1);
      } else if (qx > qy) {
        nx = px < 0 ? -1 : 1;
      } else {
        ny = py < 0 ? -1 : 1;
      }

      const ratio = shift / maxShift;
      field.data[idx] = Math.round(clamp(128 - nx * ratio * 127, 0, 255));
      field.data[idx + 1] = Math.round(clamp(128 - ny * ratio * 127, 0, 255));
      field.data[idx + 2] = 128;
      field.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(field, 0, 0);
  return {
    mapUrl: cvs.toDataURL(),
    scale: maxShift * (isLens ? 2.15 : 2.35),
  };
}

let svgDefsHost = null;
function ensureSvgHost() {
  const existing = document.getElementById("lg-refract-defs");
  if (existing) {
    svgDefsHost = existing;
    return svgDefsHost;
  }
  svgDefsHost = document.createElementNS(SVG_NS, "svg");
  svgDefsHost.id = "lg-refract-defs";
  svgDefsHost.setAttribute("aria-hidden", "true");
  svgDefsHost.setAttribute("width", "0");
  svgDefsHost.setAttribute("height", "0");
  svgDefsHost.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;";
  document.body.prepend(svgDefsHost);
  return svgDefsHost;
}

function svgNode(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, String(v)));
  return el;
}

export function ensureRefractFilter(width, height, radius, isLens = false) {
  const w = Math.max(24, Math.round(width));
  const h = Math.max(20, Math.round(height));
  const r = Math.round(clamp(radius, 0, Math.min(w, h) / 2));
  const key = `${w}x${h}r${r}|${isLens ? "lens" : "clear"}`;
  const cached = lensCache.get(key);
  if (cached && document.getElementById(cached.id)) return cached.url;

  const built = buildRefractMaps(w, h, r, isLens);
  if (!built) return "";

  const id = cached?.id || `lg-rf-${lensCache.size}`;
  const filter = svgNode("filter", {
    id,
    x: 0,
    y: 0,
    width: w,
    height: h,
    filterUnits: "userSpaceOnUse",
    primitiveUnits: "userSpaceOnUse",
    "color-interpolation-filters": "sRGB",
  });

  filter.append(
    svgNode("feImage", {
      href: built.mapUrl,
      x: 0,
      y: 0,
      width: w,
      height: h,
      preserveAspectRatio: "none",
      result: "field",
    }),
  );

  const rays = [
    ["r", 1.09, "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"],
    ["g", 1.0, "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"],
    ["b", 0.91, "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"],
  ];

  rays.forEach(([ch, factor, matrix]) => {
    filter.append(
      svgNode("feDisplacementMap", {
        in: "SourceGraphic",
        in2: "field",
        scale: (built.scale * factor).toFixed(2),
        xChannelSelector: "R",
        yChannelSelector: "G",
        result: `${ch}-disp`,
      }),
      svgNode("feColorMatrix", {
        in: `${ch}-disp`,
        type: "matrix",
        values: matrix,
        result: ch,
      }),
    );
  });

  filter.append(
    svgNode("feComposite", { in: "r", in2: "g", operator: "arithmetic", k1: 0, k2: 1, k3: 1, k4: 0, result: "rg" }),
    svgNode("feComposite", { in: "rg", in2: "b", operator: "arithmetic", k1: 0, k2: 1, k3: 1, k4: 0 }),
  );

  ensureSvgHost().append(filter);
  const url = `url("#${id}")`;
  lensCache.set(key, { id, url });
  return url;
}

export function mountGlass(root = document) {
  const nodes = [...root.querySelectorAll("[data-liquid]")];
  if (!nodes.length) return () => {};

  const refractOk = canRefractBackdrop();
  const settleTimers = new WeakMap();

  const ensurePrismChild = (el) => {
    let p = el._prismEl;
    if (p && p.parentNode === el) return p;
    p = el.querySelector(":scope > .lg-cel-prism");
    if (!p) {
      p = document.createElement("i");
      p.className = "lg-cel-prism";
      p.setAttribute("aria-hidden", "true");
      el.append(p);
    }
    el._prismEl = p;
    return p;
  };

  const applyFilter = (el, w, h, r) => {
    if (refractOk && w * h <= MAX_REFRACT_AREA) {
      const filterUrl = ensureRefractFilter(w, h, r, false);
      if (filterUrl) {
        el.style.setProperty("--lg-filter", `${filterUrl} var(--lg-finish)`);
        el.classList.add("liquid-refract");
        return;
      }
    }
    el.style.removeProperty("--lg-filter");
    el.classList.remove("liquid-refract");
  };

  const fitNode = (el, immediate = false) => {
    const box = el.getBoundingClientRect();
    const w = Math.round(box.width);
    const h = Math.round(box.height);
    if (w < 16 || h < 16) return;
    el._celBox = { cx: box.left + box.width * 0.5, cy: box.top + box.height * 0.5, w: box.width, h: box.height };
    const r = Math.min(parseFloat(getComputedStyle(el).borderRadius) || 24, Math.min(w, h) / 2);
    const isNight =
      document.documentElement.dataset.theme === "dark" ||
      document.documentElement.dataset.ink === "light";
    const staticKey = `${w}|${h}|${r}|${isNight ? 1 : 0}`;
    if (el.dataset.lgStaticKey !== staticKey) {
      el.dataset.lgStaticKey = staticKey;
      const rim = buildRimUrl(w, h, r, isNight ? 0.16 : 0.26);
      if (rim) el.style.setProperty("--lg-rim", rim);
      const ring = buildPrismRingUrl(w, h, r, isNight);
      const pChild = ensurePrismChild(el);
      if (ring) pChild.style.setProperty("--lg-prism-ring", ring);
    }
    updateElementCelestialDeg(el);

    const prevW = Number(el.dataset.lgW || 0);
    const prevH = Number(el.dataset.lgH || 0);
    if (immediate || !prevW || (Math.abs(prevW - w) <= 1 && Math.abs(prevH - h) <= 1)) {
      el.dataset.lgW = String(w);
      el.dataset.lgH = String(h);
      applyFilter(el, w, h, r);
      return;
    }

    el.style.removeProperty("--lg-filter");
    window.clearTimeout(settleTimers.get(el));
    settleTimers.set(
      el,
      window.setTimeout(() => {
        const cur = el.getBoundingClientRect();
        const cw = Math.round(cur.width);
        const ch = Math.round(cur.height);
        if (cw < 16 || ch < 16) return;
        el._celBox = { cx: cur.left + cur.width * 0.5, cy: cur.top + cur.height * 0.5, w: cur.width, h: cur.height };
        const cr = Math.min(parseFloat(getComputedStyle(el).borderRadius) || 24, Math.min(cw, ch) / 2);
        el.dataset.lgW = String(cw);
        el.dataset.lgH = String(ch);
        applyFilter(el, cw, ch, cr);
        updateElementCelestialDeg(el);
      }, 80),
    );
  };

  const paintAll = () => nodes.forEach((el) => fitNode(el, true));
  const bootRaf = requestAnimationFrame(paintAll);

  const observer =
    typeof ResizeObserver !== "undefined"
      ? new ResizeObserver((entries) => {
          entries.forEach((entry) => fitNode(entry.target, false));
        })
      : null;
  nodes.forEach((el) => observer?.observe(el));

  // 天体移动时零重绘同步旋转 --cel-deg
  const onCelestial = () => {
    const light = readCelestialLightPx();
    nodes.forEach((el) => updateElementCelestialDeg(el, light));
  };

  let scrollTimer = 0;
  const onScroll = () => {
    window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(() => {
      const light = readCelestialLightPx();
      nodes.forEach((el) => {
        const box = el.getBoundingClientRect();
        if (box.width && box.height) {
          el._celBox = { cx: box.left + box.width * 0.5, cy: box.top + box.height * 0.5, w: box.width, h: box.height };
          updateElementCelestialDeg(el, light);
        }
      });
    }, 90);
  };

  let timer = 0;
  let inkRaf = 0;
  const onInkChange = () => {
    if (inkRaf) return;
    inkRaf = requestAnimationFrame(() => {
      inkRaf = 0;
      paintAll();
    });
  };
  const onResize = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(paintAll, 150);
  };
  window.addEventListener("resize", onResize, { passive: true });
  window.addEventListener("inkchange", onInkChange);
  window.addEventListener("skychange", onCelestial);
  window.addEventListener("scroll", onScroll, { passive: true });

  return () => {
    cancelAnimationFrame(bootRaf);
    cancelAnimationFrame(inkRaf);
    observer?.disconnect();
    nodes.forEach((el) => window.clearTimeout(settleTimers.get(el)));
    window.removeEventListener("resize", onResize);
    window.removeEventListener("inkchange", onInkChange);
    window.removeEventListener("skychange", onCelestial);
    window.removeEventListener("scroll", onScroll);
    window.clearTimeout(timer);
    window.clearTimeout(scrollTimer);
  };
}
