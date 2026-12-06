/* 液态玻璃边缘折射、色散与镜面高光贴图模块
   光学模型参照 glisse (MIT License, Copyright (c) 2026 Kelvin Zhang)
   https://github.com/0kzh/glisse */

const SVG_NS = "http://www.w3.org/2000/svg";
// 仅 Chromium 内核支持将 SVG feDisplacementMap 用于实时 backdrop-filter
export const canRefractBackdrop = () =>
  typeof CSS !== "undefined" &&
  CSS.supports("backdrop-filter", "blur(1px)") &&
  /Chrom(?:e|ium)\//.test(navigator.userAgent);

// glisse 的面积阈值：超过 80000 平方像素的大面板只保留高光边与磨砂，不做逐像素折射以保帧率
const MAX_REFRACT_AREA = 80000;
const RIM_WIDTH = 1.22;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// 计算点 (px, py) 相对中心在原点的圆角矩形边缘的有向距离（内部为负）与外法线方向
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

// 参照 glisse 的斯涅尔定律（折射率 1.5）圆弧斜面折射采样曲线
function buildSnellProfile(bezelWidth, thickness) {
  const count = 128;
  const table = new Float32Array(count);
  let maxShift = 0;
  for (let i = 0; i < count; i += 1) {
    const t = Math.max(0.002, i / (count - 1));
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
const lensCache = new Map();

// 生成 iOS 26 风格的 1.22px 对角受光边缘镜面高光贴图
export function buildRimUrl(width, height, radius, shine = 0.28) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const key = `${width}|${height}|${radius}|${shine}|${dpr}`;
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
  const band = 2 * RIM_WIDTH + 2 / dpr;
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
      if (depth < -halfPx || depth > 2 * RIM_WIDTH) continue;

      const facing = Math.abs(edge.nx + edge.ny);
      const along = Math.max(0, depth) / (RIM_WIDTH * Math.sqrt(Math.max(1, facing)));
      if (along >= 1) continue;

      const cover = clamp((depth + halfPx) * dpr, 0, 1);
      const alpha = shine * Math.min(1, facing) ** 1.5 * (1 - along ** 1.5) * cover;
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

// 生成斜面位移贴图与高光圈贴图（供静态玻璃面板及抬起透镜共用）
function buildRefractMaps(width, height, radius, isLens = false) {
  const dpr = isLens ? Math.min(window.devicePixelRatio || 1, 2) : 0.75;
  const cols = Math.max(8, Math.round(width * dpr));
  const rows = Math.max(8, Math.round(height * dpr));
  const bezel = isLens
    ? clamp(Math.min(width, height) * 0.16, 5, 13)
    : clamp(Math.min(width, height) * 0.28, 8, 28);
  const thickness = isLens
    ? clamp(Math.min(width, height) * 0.24, 10, 26)
    : clamp(Math.min(width, height) * 0.32, 12, 32);

  const { table, maxShift } = buildSnellProfile(bezel, thickness);
  const cvs = getCanvas(cols, rows);
  const ctx = cvs.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  const field = ctx.createImageData(cols, rows);
  const hw = width / 2;
  const hh = height / 2;
  const corner = clamp(radius, 0, Math.min(hw, hh));
  const edge = { dist: 0, nx: 0, ny: 0 };

  for (let r = 0; r < rows; r += 1) {
    const py = ((r + 0.5) / rows) * height - hh;
    for (let c = 0; c < cols; c += 1) {
      const px = ((c + 0.5) / cols) * width - hw;
      roundedEdge(px, py, hw, hh, corner, edge);
      const depth = -edge.dist;
      let shift = 0;
      if (depth >= 0 && depth < bezel) {
        const pos = (depth / bezel) * (table.length - 1);
        const lo = Math.floor(pos);
        const a = table[lo];
        const b = table[Math.min(lo + 1, table.length - 1)];
        shift = a + (b - a) * (pos - lo);
      }
      // 折射使边缘向内拉取中心侧像素
      const pullX = -edge.nx * (shift / maxShift);
      const pullY = -edge.ny * (shift / maxShift);
      const idx = (r * cols + c) * 4;
      field.data[idx] = Math.round(clamp(127.5 + pullX * 127.5, 0, 255));
      field.data[idx + 1] = Math.round(clamp(127.5 + pullY * 127.5, 0, 255));
      field.data[idx + 2] = 128;
      field.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(field, 0, 0);
  return {
    mapUrl: cvs.toDataURL(),
    scale: maxShift * (isLens ? 1.85 : 1.55),
  };
}

let svgDefsHost = null;
function ensureSvgHost() {
  if (svgDefsHost && svgDefsHost.isConnected) return svgDefsHost;
  svgDefsHost = document.createElementNS(SVG_NS, "svg");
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

// 创建带红绿蓝三通道微色散（1.035 / 1.0 / 0.965）的 SVG 位移折射滤镜
export function ensureRefractFilter(width, height, radius, isLens = false) {
  const w = Math.max(24, Math.round(width));
  const h = Math.max(20, Math.round(height));
  const r = Math.round(clamp(radius, 0, Math.min(w, h) / 2));
  const key = `${w}x${h}r${r}|${isLens ? "lens" : "pane"}`;
  if (lensCache.has(key)) return lensCache.get(key);

  const built = buildRefractMaps(w, h, r, isLens);
  if (!built) return "";

  const id = `lg-rf-${lensCache.size}`;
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

  // 参照 glisse 三通道色散比例：红光偏移略大于蓝光
  const rays = [
    ["r", 1.045, "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"],
    ["g", 1.0, "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"],
    ["b", 0.955, "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"],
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
  lensCache.set(key, url);
  return url;
}

// 为页面上标注 [data-liquid] 的玻璃表面挂载边缘高光与实时背景折射
export function mountGlass(root = document) {
  const nodes = [...root.querySelectorAll("[data-liquid]")];
  if (!nodes.length) return () => {};

  const refractOk = canRefractBackdrop();

  const fitNode = (el) => {
    const box = el.getBoundingClientRect();
    const w = Math.round(box.width);
    const h = Math.round(box.height);
    if (w < 16 || h < 16) return;
    const r = Math.min(parseFloat(getComputedStyle(el).borderRadius) || 24, Math.min(w, h) / 2);
    const darkInk = document.documentElement.dataset.ink !== "light";
    const rim = buildRimUrl(w, h, r, darkInk ? 0.34 : 0.18);
    if (rim) el.style.setProperty("--lg-rim", rim);

    if (refractOk && w * h <= MAX_REFRACT_AREA) {
      const filterUrl = ensureRefractFilter(w, h, r, false);
      if (filterUrl) {
        el.style.setProperty("--lg-filter", filterUrl);
        el.classList.add("liquid-refract");
        return;
      }
    }
    el.style.removeProperty("--lg-filter");
    el.classList.remove("liquid-refract");
  };

  const paintAll = () => nodes.forEach(fitNode);
  paintAll();

  const observer = typeof ResizeObserver !== "undefined"
    ? new ResizeObserver((entries) => {
        entries.forEach((entry) => fitNode(entry.target));
      })
    : null;
  nodes.forEach((el) => observer?.observe(el));

  let timer = 0;
  const onResize = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(paintAll, 150);
  };
  const onInk = () => paintAll();
  window.addEventListener("resize", onResize);
  window.addEventListener("inkchange", onInk);

  return () => {
    observer?.disconnect();
    window.removeEventListener("resize", onResize);
    window.removeEventListener("inkchange", onInk);
    window.clearTimeout(timer);
  };
}

export function trackLight(el, signal) {
  let frame = 0;
  el.addEventListener(
    "pointermove",
    (event) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height) return;
        el.style.setProperty("--lg-x", `${((event.clientX - box.left) / box.width) * 100}%`);
        el.style.setProperty("--lg-y", `${((event.clientY - box.top) / box.height) * 100}%`);
      });
    },
    { signal },
  );
}
