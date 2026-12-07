/* 莫奈印象派天体舞台控制器：
   - 太阳与月亮严格遵循 sky.js 的全站左升右落轮班轨道（中心点与网站大气主光源 100% 几何同心重合）；
   - 三朵莫奈层积薄云横向缓漂，星芒与星尘随夜幕升起呼吸闪烁；
   - 标签页切到后台时自动暂停帧循环以节省能耗。 */

export function mountCelestial() {
  const root = document.querySelector("[data-celestial]");
  if (!root || root.dataset.mounted === "1") return;
  root.dataset.mounted = "1";
  let frame = 0;

  let width = window.innerWidth;
  let height = window.innerHeight;
  const sunEl = root.querySelector(".sun-wrap");
  const moonEl = root.querySelector(".moon-wrap");
  const cloudEls = [
    root.querySelector(".cloud.c1"),
    root.querySelector(".cloud.c2"),
    root.querySelector(".cloud.c3"),
  ];
  let cachedCloudW = [0, 0, 0];
  const measureCloudW = () => {
    const fallbacks = [
      Math.min(396, width * 0.48),
      Math.min(242, width * 0.34),
      Math.min(264, width * 0.38),
    ];
    cachedCloudW = cloudEls.map((el, idx) => (el && el.offsetWidth) || fallbacks[idx]);
  };
  measureCloudW();

  let lastMins = -1;
  let lastSizeKey = "";
  let lastCloudPaint = 0;

  const place = (now, force = false) => {
    const skyState = window.__sky?.state?.();
    const mins = skyState?.minutes ?? 720;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const pageKind = document.body?.dataset?.page || "";
    const sizeKey = `${width}x${height}:${pageKind}`;

    if (force || mins !== lastMins || sizeKey !== lastSizeKey) {
      if (sizeKey !== lastSizeKey) measureCloudW();
      lastMins = mins;
      lastSizeKey = sizeKey;

      const orb = skyState?.orbit || window.__SKY_ENGINE__?.orbit?.(mins);
      if (orb) {
        const sunW = (sunEl && sunEl.offsetWidth) || Math.min(132, width * 0.22);
        const sunRadius = sunW * 0.5;
        const moonW = (moonEl && moonEl.offsetWidth) || Math.min(120, width * 0.20);
        const moonH = (moonEl && moonEl.offsetHeight) || moonW * (295 / 270);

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
    }

    // 云朵缓慢漂移节流至约 30fps
    if (!force && now - lastCloudPaint < 32) return;
    lastCloudPaint = now;
    const drift = reduced ? mins / 18 : now / 1000;
    const speeds = [56, 78, 44];
    const phases = [0.62, 0.18, 0.84];
    for (let i = 0; i < 3; i += 1) {
      const cw = cachedCloudW[i];
      const span = width + cw + 120;
      const x = ((phases[i] + drift / speeds[i]) % 1) * span - cw;
      root.style.setProperty(`--c${i + 1}`, `${x.toFixed(1)}px`);
    }
  };

  const loop = (now) => {
    place(now);
    frame = requestAnimationFrame(loop);
  };
  const start = () => {
    if (frame || document.hidden) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      place(0, true);
      return;
    }
    frame = requestAnimationFrame(loop);
  };
  const stopLoop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };

  place(performance.now(), true);
  start();

  window.addEventListener("resize", () => {
    width = window.innerWidth;
    height = window.innerHeight;
    place(performance.now(), true);
  });
  window.addEventListener("skychange", () => {
    place(performance.now(), true);
  });
  document.addEventListener("astro:page-load", () => {
    place(performance.now(), true);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopLoop();
    else start();
  });
}
