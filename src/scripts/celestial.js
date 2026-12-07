/* 莫奈印象派天体舞台控制器（零常驻 JS 帧循环高性能版）：
   - 太阳与月亮严格遵循 sky.js 的全站左升右落轮班轨道（仅在分钟刻度或视口变化时更新一次 transform）；
   - 三朵莫奈薄云完全交由 GPU 合成器线程 CSS @keyframes 驱动，主线程 CPU 常驻占用为 0%。 */

export function mountCelestial() {
  const root = document.querySelector("[data-celestial]");
  if (!root || root.dataset.mounted === "1") return;
  root.dataset.mounted = "1";

  let width = window.innerWidth;
  let height = window.innerHeight;
  const sunEl = root.querySelector(".sun-wrap");
  const moonEl = root.querySelector(".moon-wrap");

  // 缓存天体 DOM 尺寸，仅在挂载与视口缩放时测量，避免 skychange 高频拖动滑块时读取 offsetWidth 触发全页强制同步回流
  let cachedSunW = 0;
  let cachedMoonW = 0;
  let cachedMoonH = 0;
  const measureOrbs = () => {
    cachedSunW = (sunEl && sunEl.offsetWidth) || Math.min(132, width * 0.22);
    cachedMoonW = (moonEl && moonEl.offsetWidth) || Math.min(120, width * 0.20);
    cachedMoonH = (moonEl && moonEl.offsetHeight) || cachedMoonW * (295 / 270);
  };
  measureOrbs();

  let lastMins = -1;
  let lastSizeKey = "";

  const place = (force = false) => {
    const skyState = window.__sky?.state?.();
    const mins = skyState?.minutes ?? 720;
    const pageKind = document.body?.dataset?.page || "";
    const sizeKey = `${width}x${height}:${pageKind}`;

    if (!force && mins === lastMins && sizeKey === lastSizeKey) return;
    lastMins = mins;
    lastSizeKey = sizeKey;

    const orb = skyState?.orbit || window.__SKY_ENGINE__?.orbit?.(mins);
    if (orb) {
      const sunW = cachedSunW || Math.min(132, width * 0.22);
      const sunRadius = sunW * 0.5;
      const moonW = cachedMoonW || Math.min(120, width * 0.20);
      const moonH = cachedMoonH || moonW * (295 / 270);

      const sx = (orb.sunX / 100) * width - sunRadius;
      const sy = (orb.sunY / 100) * height - sunRadius;
      const mx = (orb.moonX / 100) * width - moonW * 0.5;
      const my = (orb.moonY / 100) * height - moonH * 0.5;

      root.style.setProperty("--sx", `${sx.toFixed(1)}px`);
      root.style.setProperty("--sy", `${sy.toFixed(1)}px`);
      root.style.setProperty("--so", orb.sunO.toFixed(3));
      root.style.setProperty("--mx", `${mx.toFixed(1)}px`);
      root.style.setProperty("--my", `${my.toFixed(1)}px`);
      root.style.setProperty("--mo", orb.moonO.toFixed(3));
      root.style.setProperty("--star-o", orb.starO.toFixed(3));
    }

    const skyTint = document.documentElement.dataset.skyTint || "day";
    if (root.dataset.tint !== skyTint) {
      root.dataset.tint = skyTint;
    }
  };

  place(true);

  let resizeTimer = 0;
  window.addEventListener(
    "resize",
    () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        width = window.innerWidth;
        height = window.innerHeight;
        measureOrbs();
        place(true);
      }, 60);
    },
    { passive: true },
  );
  window.addEventListener("skychange", () => {
    place(false);
  });
  document.addEventListener("astro:page-load", () => {
    place(false);
  });
}
