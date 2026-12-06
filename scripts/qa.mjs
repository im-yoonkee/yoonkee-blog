import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const base = process.env.QA_BASE || "http://127.0.0.1:43123";
const out = process.env.QA_OUT || "/opt/cursor/artifacts";
fs.mkdirSync(out, { recursive: true });

function luminance(rgb) {
  const f = (c) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = rgb.map(f);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const L1 = luminance(a);
  const L2 = luminance(b);
  const [hi, lo] = L1 > L2 ? [L1, L2] : [L2, L1];
  return (hi + 0.05) / (lo + 0.05);
}
function parseColor(value) {
  const m = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

const pages = [
  ["home", "/"],
  ["article", "/posts/minimal-agent"],
  ["projects", "/projects"],
  ["archive", "/archive"],
  ["tags", "/tags"],
  ["about", "/about"],
  ["missing", "/this-page-is-missing"],
];
const times = ["06:47", "12:04", "18:22"];
const views = [
  ["desktop", 1440, 900],
  ["mobile", 390, 844],
];

const browser = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--font-render-hinting=none"],
});

const report = { errors: [], contrast: [], sky: [], search: null, fonts: [] };

async function sampleContrast(page, label) {
  const shot = await page.screenshot({ type: "png" });
  const image = sharp(shot);
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  const pixel = (x, y) => {
    const cx = Math.max(0, Math.min(info.width - 1, Math.round(x)));
    const cy = Math.max(0, Math.min(info.height - 1, Math.round(y)));
    const i = (cy * info.width + cx) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const nodes = await page.evaluate(() => {
    const pick = ["h1", ".lede", ".page-lead", ".hello", "nav a[aria-current='page']", ".prose p", ".feature h3", ".deck"];
    const found = [];
    for (const selector of pick) {
      const el = document.querySelector(selector);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8 || rect.bottom < 0 || rect.top > window.innerHeight) continue;
      const color = getComputedStyle(el).color;
      found.push({
        selector,
        color,
        x: rect.left + 4,
        y: Math.max(0, rect.top - 6),
      });
    }
    return found;
  });
  for (const node of nodes) {
    const fg = parseColor(node.color);
    const bg = pixel(node.x, node.y);
    if (!fg) continue;
    const ratio = contrast(fg, bg);
    report.contrast.push({ label, selector: node.selector, ratio: Number(ratio.toFixed(2)) });
    if (ratio < 4.5) report.errors.push(`contrast ${ratio.toFixed(2)} ${label} ${node.selector}`);
  }
}

const page = await browser.newPage();
const consoleErrors = [];
page.on("pageerror", (err) => consoleErrors.push(String(err)));
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});

for (const [view, width, height] of views) {
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  for (const time of times) {
    for (const [name, route] of pages) {
      const url = `${base}${route}${route.includes("?") ? "&" : "?"}t=${time}`;
      await page.goto(url, { waitUntil: "networkidle0" });
      await page.evaluate(() => document.fonts.ready);
      const state = await page.evaluate(() => window.__sky?.state?.() ?? null);
      report.sky.push({ view, time, name, ...(state || {}) });
      if (state && state.minContrast < 4.5) report.errors.push(`sky ${state.minContrast} ${view} ${time} ${name}`);
      const file = `${name}-${view}-${time.replace(":", "")}.png`;
      await page.screenshot({ path: path.join(out, file) });
      if (name === "home" || name === "article") await sampleContrast(page, `${name}-${view}-${time}`);
    }
  }
}

await page.setViewport({ width: 1440, height: 900 });
await page.goto(`${base}/?t=12:04`, { waitUntil: "networkidle0" });
const fontRequests = [];
page.on("response", (res) => {
  if (res.url().includes(".woff")) fontRequests.push(res.url());
});
await page.reload({ waitUntil: "networkidle0" });
report.fonts = fontRequests;

await page.click("[data-search-open]");
await page.waitForSelector("#search-dialog[open], #search-dialog", { visible: true }).catch(() => {});
await page.type("#search-dialog input", "框架");
await page.waitForFunction(() => document.querySelector(".search-results a"), { timeout: 4000 }).catch(() => {});
const hits = await page.$$eval(".search-results a", (nodes) => nodes.map((node) => node.innerText.replace(/\s+/g, " ").trim()));
report.search = hits;
if (!hits.some((hit) => hit.includes("循环") || hit.includes("Agent") || hit.includes("框架"))) {
  report.errors.push(`search miss: ${JSON.stringify(hits)}`);
}
await page.screenshot({ path: path.join(out, "search-desktop-1204.png") });

await page.keyboard.press("Escape");
await page.goto(`${base}/posts/minimal-agent?t=12:04`, { waitUntil: "networkidle0" });
await page.evaluate(() => document.querySelector(".copy")?.scrollIntoView({ block: "center" }));
await page.click(".copy");
await page.waitForFunction(() => document.querySelector(".copy")?.classList.contains("is-done")).catch(() => {});
await page.screenshot({ path: path.join(out, "copy-button.png") });

const framesDir = "/tmp/qa-frames";
fs.mkdirSync(framesDir, { recursive: true });
let frame = 0;
const snap = async () => {
  frame += 1;
  await page.screenshot({ path: path.join(framesDir, `f${String(frame).padStart(3, "0")}.png`) });
};
await page.goto(`${base}/?t=12:04`, { waitUntil: "networkidle0" });
await snap();
const links = await page.$$(".nav-links a");
for (const link of links) {
  await link.hover();
  await snap();
}
await page.hover(".feature");
await snap();
await page.click("[data-search-open]");
await snap();
await page.type("#search-dialog input", "笔记");
await page.waitForFunction(() => document.querySelectorAll(".search-results a").length > 0, { timeout: 4000 }).catch(() => {});
await snap();
await snap();
await page.keyboard.press("Escape");
await page.goto(`${base}/posts/minimal-agent?t=12:04`, { waitUntil: "networkidle0" });
await page.evaluate(() => document.querySelector(".copy")?.scrollIntoView({ block: "center" }));
await snap();
await page.click(".copy");
await page.waitForFunction(() => document.querySelector(".copy.is-done"), { timeout: 2000 }).catch(() => {});
await snap();
await snap();

report.console = consoleErrors.filter((item) => !item.includes("Failed to load resource"));
if (report.console.length) report.errors.push(...report.console.map((item) => `console ${item}`));

fs.writeFileSync(path.join(out, "qa-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ errors: report.errors, search: report.search, fonts: report.fonts, skyMin: Math.min(...report.sky.map((item) => item.minContrast ?? 99)) }, null, 2));
await browser.close();
