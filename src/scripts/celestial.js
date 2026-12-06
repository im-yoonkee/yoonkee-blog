/* Photo sun, moon and clouds. Positions follow the sky clock.
   Stars are a few static dots. Drift pauses when the tab is hidden. */

const RISE = 390;
const SET = 1110;

function sunAlt(mins) {
  if (mins <= RISE || mins >= SET) {
    const span = 1440 - SET + RISE;
    const night = mins >= SET ? (mins - SET) / span : (mins + (1440 - SET)) / span;
    return -Math.sin(Math.min(1, Math.max(0, night)) * Math.PI) * 0.55;
  }
  return Math.sin(((mins - RISE) / (SET - RISE)) * Math.PI);
}

function dayT(mins) {
  return Math.min(1, Math.max(0, (mins - RISE) / (SET - RISE)));
}

function nightT(mins) {
  const span = 1440 - SET + RISE;
  const m = mins < RISE ? mins + 1440 : mins;
  return Math.min(1, Math.max(0, (m - SET) / span));
}

export function mountCelestial() {
  const root = document.querySelector("[data-celestial]");
  if (!root || root.dataset.mounted === "1") return;
  root.dataset.mounted = "1";
  let frame = 0;

  let width = window.innerWidth;
  let height = window.innerHeight;
  const cloudW = () => [
    Math.min(380, width * 0.48),
    Math.min(220, width * 0.32),
    Math.min(240, width * 0.36),
  ];
  let tint = "";

  let lastMins = -1;
  let lastCloudPaint = 0;

  const place = (now, force = false) => {
    const mins = window.__sky?.state?.().minutes ?? 720;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const widths = cloudW();
    if (force || mins !== lastMins) {
      lastMins = mins;
      const alt = sunAlt(mins);
      const day = dayT(mins);
      const night = Math.min(1, Math.max(0, -alt * 1.7));
      const warm = Math.max(0, 1 - Math.max(0, alt) * 2.8);
      const noonT = (724 - RISE) / (SET - RISE);
      const xT = day < noonT ? (day / noonT) * 0.78 : 0.78 + ((day - noonT) / (1 - noonT)) * 0.16;
      const nt = nightT(mins);
      const nextTint = night > 0.55 ? "night" : warm > 0.45 ? "warm" : "day";
      if (nextTint !== tint) {
        tint = nextTint;
        root.dataset.tint = nextTint;
      }
      root.style.setProperty("--sx", `${(xT * width - 70).toFixed(1)}px`);
      root.style.setProperty("--sy", `${((0.58 - Math.max(0, alt) * 0.62) * height - 40).toFixed(1)}px`);
      root.style.setProperty("--so", alt > 0.2 ? "1" : alt > -0.02 ? "0.85" : "0");
      root.style.setProperty("--mx", `${((0.72 + Math.sin(nt * Math.PI) * 0.12) * width - 50).toFixed(1)}px`);
      root.style.setProperty("--my", `${((0.05 + (1 - Math.sin(nt * Math.PI)) * 0.08) * height).toFixed(1)}px`);
      root.style.setProperty("--mo", night.toFixed(3));
      root.style.setProperty("--star-o", night.toFixed(3));
    }
    // 云朵缓慢漂移节流至约 30fps，降低固定毛玻璃层无谓重绘开销
    if (!force && now - lastCloudPaint < 32) return;
    lastCloudPaint = now;
    const drift = reduced ? mins / 18 : now / 1000;
    const speeds = [26, 42, 18];
    const phases = [0.05, 0.4, 0.72];
    for (let i = 0; i < 3; i += 1) {
      const span = width + widths[i] + 80;
      const x = ((phases[i] + drift / speeds[i]) % 1) * span - widths[i];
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
      place(0);
      return;
    }
    frame = requestAnimationFrame(loop);
  };
  const stopLoop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };

  start();
  window.addEventListener("resize", () => {
    width = window.innerWidth;
    height = window.innerHeight;
    place(performance.now(), true);
  });
  window.addEventListener("skychange", () => {
    place(performance.now(), true);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopLoop();
    else start();
  });
}

function poseFor(mins) {
  const h = mins / 60;
  if (h >= 22 || h < 5) return "sleep";
  if (h < 10) return "stretch";
  if (h < 17) return "work";
  if (h < 19) return "watch";
  return "sit";
}

export function mountCompanion() {
  const root = document.querySelector("[data-companion]");
  if (!root || root.dataset.mounted === "1") return;
  root.dataset.mounted = "1";
  const stage = root.querySelector(".companion-stage");
  const hide = root.querySelector(".companion-hide");
  const show = root.querySelector(".companion-show");
  let hop = 0;
  let forced = "";

  const hidden = () => document.documentElement.dataset.cat === "off";
  const applyHidden = () => {
    root.classList.toggle("is-off", hidden());
    if (show) show.hidden = !hidden();
    if (hide) hide.hidden = hidden();
    if (stage) stage.hidden = hidden();
  };
  let shownPose = "";
  const paint = () => {
    const mins = window.__sky?.state?.().minutes ?? 720;
    const pose = forced || poseFor(mins);
    if (pose === shownPose && !forced) return;
    shownPose = pose;
    root.dataset.pose = pose;
    stage?.querySelectorAll("img").forEach((img) => {
      const on = img.dataset.pose === pose;
      img.classList.toggle("is-on", on);
      if (pose === "watch") {
        const day = Math.min(1, Math.max(0, (mins - RISE) / (SET - RISE)));
        img.classList.toggle("is-flip", on && day > 0.45);
      } else {
        img.classList.remove("is-flip");
      }
    });
  };

  applyHidden();
  paint();
  window.addEventListener("skychange", paint);
  hide?.addEventListener("click", (event) => {
    event.stopPropagation();
    document.documentElement.dataset.cat = "off";
    try { localStorage.setItem("cat-hidden", "1"); } catch { /* ignore */ }
    applyHidden();
  });
  show?.addEventListener("click", () => {
    delete document.documentElement.dataset.cat;
    try { localStorage.removeItem("cat-hidden"); } catch { /* ignore */ }
    applyHidden();
    paint();
  });
  stage?.addEventListener("click", () => {
    forced = "sit";
    root.classList.add("is-hop");
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      stage?.animate(
        [
          { transform: "translateY(0) scale(1)" },
          { transform: "translateY(-16px) scale(1.06)", offset: 0.35 },
          { transform: "translateY(0) scale(1)" },
        ],
        { duration: 520, easing: "cubic-bezier(0.22, 1.4, 0.36, 1)" },
      );
    }
    paint();
    window.clearTimeout(hop);
    hop = window.setTimeout(() => {
      forced = "";
      root.classList.remove("is-hop");
      paint();
    }, 700);
  });
}
