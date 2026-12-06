import puppeteer from "puppeteer-core";
import fs from "node:fs";

const out = process.argv[2] || "/tmp/shots";
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--font-render-hinting=none"],
});
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (err) => errors.push(String(err)));
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(msg.text());
});
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
const shots = [
  ["home", "/?t=12:04"],
  ["article", "/posts/minimal-agent?t=12:04"],
  ["projects", "/projects?t=12:04"],
  ["home-0647", "/?t=06:47"],
  ["home-1822", "/?t=18:22"],
  ["article-1822", "/posts/minimal-agent?t=18:22"],
];
for (const [name, url] of shots) {
  await page.goto("http://127.0.0.1:43123" + url, { waitUntil: "networkidle0" });
  await page.evaluate(() => document.fonts.ready);
  const state = await page.evaluate(() => window.__sky?.state?.());
  console.log(name, state);
  await page.screenshot({ path: `${out}/${name}.png` });
}
console.log("errors", errors);
await browser.close();
