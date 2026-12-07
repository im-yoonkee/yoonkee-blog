/* 清透液态玻璃（Clear Liquid Glass）边缘折射、微色散与对角镜面高光贴图引擎
   光学模型参照 iOS Clear Glass 与 glisse (MIT License, Copyright (c) 2026 Kelvin Zhang) */

const SVG_NS = "http://www.w3.org/2000/svg";

// Chromium 内核支持将 SVG feDisplacementMap 直接用于实时 backdrop-filter
export const canRefractBackdrop = () =>
  typeof CSS !== "undefined" &&
  CSS.supports("backdrop-filter", "blur(1px)") &&
  /Chrom(?:e|ium)\//.test(navigator.userAgent);

const MAX_REFRACT_AREA = 500000;
const RIM_WIDTH = 1.25;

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

// 四次超椭圆凸面斜角斯涅尔折射（折射率 1.5）采样表：中心平坦 0 畸变，边缘强烈流体弯折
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
const lensCache = new Map();

// 生成 iOS Clear 风格对角受光边缘镜面高光唇线贴图（含整圈微透轮廓线）
export function buildRimUrl(width, height, radius, shine = 0.56, edgeAlpha = 0.24) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const key = `${width}|${height}|${radius}|${shine}|${edgeAlpha}|${dpr}`;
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
      const cover = clamp((depth + halfPx) * dpr, 0, 1);
      const lined = clamp((Math.min(0.55, depth + halfPx) - Math.max(0, depth - halfPx)) * dpr, 0, 1);
      const light = along < 1 ? shine * Math.min(1, facing) ** 1.45 * (1 - along ** 1.5) * cover : 0;
      const line = edgeAlpha * lined * (1 - light);
      const alpha = light + line;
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

// 生成圆角曲面斜角位移贴图（中心严格归中 128 零偏移，边缘饱满折射）
function buildRefractMaps(width, height, radius, isLens = false) {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const cols = Math.max(12, Math.round(width * dpr));
  const rows = Math.max(12, Math.round(height * dpr));
  const shortSide = Math.min(width, height);
  const bezel = isLens
    ? clamp(shortSide * 0.24, 6, 18)
    : clamp(shortSide * 0.38, 10, 38);
  const thickness = isLens
    ? clamp(shortSide * 0.3, 10, 28)
    : clamp(shortSide * 0.42, 14, 40);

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

      // 使用圆润内法线方向使胶囊与圆角矩形拐角折射平滑连续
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
      const pullX = -nx * ratio;
      const pullY = -ny * ratio;
      field.data[idx] = Math.round(clamp(128 + pullX * 127, 0, 255));
      field.data[idx + 1] = Math.round(clamp(128 + pullY * 127, 0, 255));
      field.data[idx + 2] = 128;
      field.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(field, 0, 0);
  return {
    mapUrl: cvs.toDataURL(),
    scale: maxShift * (isLens ? 1.75 : 1.85),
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

// 创建带红绿蓝三通道微色散的 SVG 位移折射滤镜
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

  // 克制高级的水晶微色散比例（消除大面积彩虹裂边，保留边缘晶透冷暖光泽）
  const rays = [
    ["r", 1.03, "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"],
    ["g", 1.0, "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"],
    ["b", 0.97, "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"],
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

// 为页面上标注 [data-liquid] 的清透液态玻璃表面（如左下角三态音乐胶囊、视频播放圆钮）挂载镜面高光与实时边缘折射
export function mountGlass(root = document) {
  const nodes = [...root.querySelectorAll("[data-liquid]")];
  if (!nodes.length) return () => {};

  const refractOk = canRefractBackdrop();
  const settleTimers = new WeakMap();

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
    const r = Math.min(parseFloat(getComputedStyle(el).borderRadius) || 24, Math.min(w, h) / 2);
    const isNight =
      document.documentElement.dataset.theme === "dark" ||
      document.documentElement.dataset.ink === "light";
    const rim = buildRimUrl(w, h, r, isNight ? 0.52 : 0.62, isNight ? 0.22 : 0.34);
    if (rim) el.style.setProperty("--lg-rim", rim);

    const prevW = Number(el.dataset.lgW || 0);
    const prevH = Number(el.dataset.lgH || 0);
    if (immediate || !prevW || (Math.abs(prevW - w) <= 1 && Math.abs(prevH - h) <= 1)) {
      el.dataset.lgW = String(w);
      el.dataset.lgH = String(h);
      applyFilter(el, w, h, r);
      return;
    }

    // 尺寸伸缩过渡期间（如音乐胶囊展开/收起）暂时移除旧尺寸滤镜避免拉伸错位，静止 140ms 后拟合并挂载新折射透镜
    el.style.removeProperty("--lg-filter");
    window.clearTimeout(settleTimers.get(el));
    settleTimers.set(
      el,
      window.setTimeout(() => {
        const cur = el.getBoundingClientRect();
        const cw = Math.round(cur.width);
        const ch = Math.round(cur.height);
        if (cw < 16 || ch < 16) return;
        const cr = Math.min(parseFloat(getComputedStyle(el).borderRadius) || 24, Math.min(cw, ch) / 2);
        el.dataset.lgW = String(cw);
        el.dataset.lgH = String(ch);
        applyFilter(el, cw, ch, cr);
      }, 80),
    );
  };

  const paintAll = () => nodes.forEach((el) => fitNode(el, true));
  paintAll();

  const observer =
    typeof ResizeObserver !== "undefined"
      ? new ResizeObserver((entries) => {
          entries.forEach((entry) => fitNode(entry.target, false));
        })
      : null;
  nodes.forEach((el) => observer?.observe(el));

  let timer = 0;
  const onResize = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(paintAll, 150);
  };
  window.addEventListener("resize", onResize);
  window.addEventListener("inkchange", paintAll);
  window.addEventListener("skychange", paintAll);

  return () => {
    observer?.disconnect();
    nodes.forEach((el) => window.clearTimeout(settleTimers.get(el)));
    window.removeEventListener("resize", onResize);
    window.removeEventListener("inkchange", paintAll);
    window.removeEventListener("skychange", paintAll);
    window.clearTimeout(timer);
  };
}
