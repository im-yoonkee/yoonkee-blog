import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";
import { site } from "../config";

const rootDir = process.cwd();
const fontDir = path.join(rootDir, "assets/fonts");
const regular = readFileSync(path.join(fontDir, "noto-sans-sc-400.ttf"));
const bold = readFileSync(path.join(fontDir, "noto-sans-sc-700.ttf"));

const fonts = [
  { name: "Noto Sans SC", data: regular, weight: 400 as const, style: "normal" as const },
  { name: "Noto Sans SC", data: bold, weight: 700 as const, style: "normal" as const },
];

const NO_LINE_START_PUNCT = new Set([..."，。、；：！？）》」』】〉》”’.,:;!?)"]);

/**
 * 仅在中日韩字符侧插入零宽断行点，保护英文单词完整且遵循中文标点避头禁则
 */
function breakable(text: string) {
  let out = "";
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    out += chars[i];
    if (i < chars.length - 1) {
      const cur = chars[i];
      const next = chars[i + 1];
      if (NO_LINE_START_PUNCT.has(next) || cur === "“" || cur === "「" || cur === "（" || cur === "(") {
        continue;
      }
      const curAscii = cur.charCodeAt(0) <= 0x00ff;
      const nextAscii = next.charCodeAt(0) <= 0x00ff;
      if (!curAscii || !nextAscii) {
        out += "\u200b";
      }
    }
  }
  return out;
}

function clampText(text: string, maxChars: number) {
  const clean = text.replace(/\s+/g, " ").trim();
  const chars = [...clean];
  if (chars.length <= maxChars) return clean;
  return chars.slice(0, maxChars - 1).join("").replace(/[，、；：,\s]+$/, "") + "…";
}

function resolvePublicFile(webPath?: string) {
  const rel = (webPath || "").trim().replace(/^\//, "");
  if (!rel) return null;
  const full = path.join(rootDir, "public", rel);
  return existsSync(full) ? full : null;
}

async function loadCleanArtPng(filePath: string, targetW: number, targetH: number, cropRight = 6) {
  const meta = await sharp(filePath).metadata();
  const w = meta.width || targetW;
  const h = meta.height || targetH;
  const padX = Math.min(3, Math.floor(w * 0.01));
  const padY = Math.min(2, Math.floor(h * 0.01));
  const rightCut = Math.min(cropRight, Math.floor(w * 0.02));

  return sharp(filePath)
    .extract({
      left: padX,
      top: padY,
      width: Math.max(10, w - padX - rightCut),
      height: Math.max(10, h - padY * 2),
    })
    .resize(targetW, targetH, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
}

/**
 * 渲染深浅背景通用的莫奈晴空圆角流云站点图标
 */
export async function renderSiteBadgeIcon(size = 180): Promise<Buffer> {
  const radius = Math.round(size * 0.245);
  const strokeW = Math.max(1.5, Number((size * 0.018).toFixed(2)));
  const inset = Number((strokeW / 2).toFixed(2));
  const innerSize = Number((size - strokeW).toFixed(2));

  const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <defs>
      <linearGradient id="sky" x1="0.12" y1="0.04" x2="0.88" y2="0.96">
        <stop offset="0%" stop-color="#9cc7e8"/>
        <stop offset="52%" stop-color="#d2e7f7"/>
        <stop offset="100%" stop-color="#f5f9fd"/>
      </linearGradient>
      <radialGradient id="sunGlow" cx="0.82" cy="0.20" r="0.56">
        <stop offset="0%" stop-color="#fff3c4" stop-opacity="0.92"/>
        <stop offset="55%" stop-color="#ffe49c" stop-opacity="0.34"/>
        <stop offset="100%" stop-color="#ffe49c" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="rim" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/>
        <stop offset="50%" stop-color="#ffffff" stop-opacity="0.55"/>
        <stop offset="100%" stop-color="#8ab6da" stop-opacity="0.65"/>
      </linearGradient>
    </defs>
    <rect width="${size}" height="${size}" rx="${radius}" fill="url(#sky)"/>
    <rect width="${size}" height="${size}" rx="${radius}" fill="url(#sunGlow)"/>
    <rect x="${inset}" y="${inset}" width="${innerSize}" height="${innerSize}" rx="${Math.max(2, radius - inset)}" fill="none" stroke="url(#rim)" stroke-width="${strokeW}"/>
  </svg>`;

  const baseBg = await sharp(Buffer.from(bgSvg)).png().toBuffer();
  const logoFile = resolvePublicFile((site as { logo?: string }).logo);

  if (logoFile) {
    const targetW = Math.round(size * 0.68);
    const targetH = Math.round(size * 0.56);
    const trimmedLogo = await sharp(logoFile)
      .trim()
      .resize(targetW, targetH, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();

    return sharp(baseBg)
      .composite([{ input: trimmedLogo, gravity: "center" }])
      .png()
      .toBuffer();
  }

  return baseBg;
}

interface SkyArtCache {
  pureArtPng: Buffer;
  postCanvasPng: Buffer;
  logoDarkDataUri: string | null;
}

let skyArtCachePromise: Promise<SkyArtCache> | null = null;

async function getSkyArtCache(): Promise<SkyArtCache> {
  if (!skyArtCachePromise) {
    skyArtCachePromise = (async () => {
      const sunPath = path.join(rootDir, "public/art/sun.webp");
      const cloud1Path = path.join(rootDir, "public/art/cloud1.webp");
      const cloud2Path = path.join(rootDir, "public/art/cloud2.webp");

      const [sunBig, cloudMain, cloudFar, sunPost, cloudPost] = await Promise.all([
        loadCleanArtPng(sunPath, 248, 248, 2),
        loadCleanArtPng(cloud1Path, 580, 218, 6),
        loadCleanArtPng(cloud2Path, 380, 144, 6),
        loadCleanArtPng(sunPath, 208, 208, 2),
        loadCleanArtPng(cloud1Path, 440, 166, 6),
      ]);

      // 1) 纯莫奈无字暖光晴空画幅（中心偏右黄金分割构图）
      const pureSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
        <defs>
          <linearGradient id="s" x1="0.18" y1="0" x2="0.82" y2="1">
            <stop offset="0%" stop-color="#6fa5d4"/>
            <stop offset="52%" stop-color="#a6cae6"/>
            <stop offset="100%" stop-color="#e8f1f8"/>
          </linearGradient>
          <radialGradient id="g" cx="734" cy="216" r="350" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#fff6cf" stop-opacity="0.85"/>
            <stop offset="48%" stop-color="#ffe5a3" stop-opacity="0.34"/>
            <stop offset="100%" stop-color="#ffe5a3" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="1200" height="630" fill="url(#s)"/>
        <circle cx="734" cy="216" r="350" fill="url(#g)"/>
      </svg>`;

      const pureArtPng = await sharp(Buffer.from(pureSvg))
        .composite([
          { input: cloudFar, left: 138, top: 96 },
          { input: sunBig, left: 610, top: 92 },
          { input: cloudMain, left: 390, top: 248 },
        ])
        .png({ compressionLevel: 9 })
        .toBuffer();

      // 2) 文章详情页极简无框天光底布（复刻网站首页清朗留白美学，不加繁琐白框）
      const postSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
        <defs>
          <linearGradient id="ps" x1="0.15" y1="0" x2="0.85" y2="1">
            <stop offset="0%" stop-color="#7fb1da"/>
            <stop offset="54%" stop-color="#b4d3ea"/>
            <stop offset="100%" stop-color="#eaeff4"/>
          </linearGradient>
          <radialGradient id="pg" cx="924" cy="186" r="320" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#fff6cf" stop-opacity="0.84"/>
            <stop offset="50%" stop-color="#ffe5a3" stop-opacity="0.30"/>
            <stop offset="100%" stop-color="#ffe5a3" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="1200" height="630" fill="url(#ps)"/>
        <circle cx="924" cy="186" r="320" fill="url(#pg)"/>
      </svg>`;

      const postCanvasPng = await sharp(Buffer.from(postSvg))
        .composite([
          { input: sunPost, left: 820, top: 82 },
          { input: cloudPost, left: 734, top: 218 },
        ])
        .png()
        .toBuffer();

      let logoDarkDataUri: string | null = null;
      const logoFile = resolvePublicFile((site as { logo?: string }).logo);
      if (logoFile) {
        const buf = await sharp(logoFile)
          .trim()
          .resize(44, 34, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
          .png()
          .toBuffer();
        logoDarkDataUri = `data:image/png;base64,${buf.toString("base64")}`;
      }

      return { pureArtPng, postCanvasPng, logoDarkDataUri };
    })();
  }
  return skyArtCachePromise;
}

/**
 * 输出零文字纯视觉莫奈暖光晴空画幅
 */
export async function renderMonetSkyArt(): Promise<Buffer> {
  const cache = await getSkyArtCache();
  return cache.pureArtPng;
}

/**
 * 返回网站首页实景预览图 Buffer（若静态截图存在则直接输出，否则回退纯莫奈晴空画幅）
 */
export async function renderHomePreview(): Promise<Buffer> {
  const shotFile = path.join(rootDir, "public/og/home-preview.png");
  if (existsSync(shotFile)) {
    return readFileSync(shotFile);
  }
  return renderMonetSkyArt();
}

export interface RenderOgInput {
  kind?: "home" | "post";
  title: string;
  kicker?: string;
  detail?: string;
  description?: string;
  tags?: string[];
}

/**
 * 渲染极简呼吸感分享图（首页直接返回真实首页画面；文章页采用与首页一致的无框天光极简排版，拒绝冗余堆砌）
 */
export async function renderOg(input: RenderOgInput): Promise<Buffer> {
  const kind = input.kind ?? (input.kicker ? "post" : "home");
  if (kind === "home") {
    return renderHomePreview();
  }

  const cache = await getSkyArtCache();
  const brandTitle = (site.title || "Yoonkee").trim();
  const hostLabel = (() => {
    try {
      return new URL(site.url).hostname.replace(/^www\./, "");
    } catch {
      return "yoonkee.com";
    }
  })();

  const rawTitle = clampText(input.title.trim() || brandTitle, 40);
  const len = [...rawTitle].length;
  const titleSize = len > 26 ? 48 : len > 16 ? 56 : 64;
  const metaLine = [input.detail, input.kicker].filter(Boolean).join("  ·  ");

  const overlaySvg = await satori(
    {
      type: "div",
      props: {
        style: {
          width: "1200px",
          height: "630px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "58px 76px",
          boxSizing: "border-box",
          background: "transparent",
          fontFamily: "Noto Sans SC",
          color: "#141a21",
        },
        children: [
          // 顶部：与网站首页左上角同款的清透液态玻璃品牌胶囊
          {
            type: "div",
            props: {
              style: { display: "flex", alignItems: "center" },
              children: [
                {
                  type: "div",
                  props: {
                    style: {
                      display: "flex",
                      alignItems: "center",
                      gap: "10px",
                      padding: "10px 22px",
                      borderRadius: "999px",
                      background: "rgba(255, 255, 255, 0.36)",
                      border: "1.5px solid rgba(255, 255, 255, 0.72)",
                    },
                    children: [
                      cache.logoDarkDataUri
                        ? {
                            type: "img",
                            props: {
                              src: cache.logoDarkDataUri,
                              width: 24,
                              height: 18,
                              style: { width: "24px", height: "18px", objectFit: "contain" },
                            },
                          }
                        : null,
                      {
                        type: "div",
                        props: {
                          style: { display: "flex", fontSize: "22px", fontWeight: 700, color: "#141a21" },
                          children: brandTitle,
                        },
                      },
                    ].filter(Boolean),
                  },
                },
              ],
            },
          },

          // 中部：极简无框日期分类 + 大标题（不重复堆放摘要，保持像网站首页一样的开阔留白）
          {
            type: "div",
            props: {
              style: {
                display: "flex",
                flexDirection: "column",
                gap: "16px",
                maxWidth: "676px",
              },
              children: [
                metaLine
                  ? {
                      type: "div",
                      props: {
                        style: {
                          display: "flex",
                          fontSize: "21px",
                          fontWeight: 400,
                          color: "#3d4d5e",
                        },
                        children: metaLine,
                      },
                    }
                  : null,
                {
                  type: "div",
                  props: {
                    style: {
                      display: "flex",
                      fontSize: `${titleSize}px`,
                      fontWeight: 700,
                      color: "#121820",
                      lineHeight: 1.22,
                      letterSpacing: "-0.025em",
                    },
                    children: breakable(rawTitle),
                  },
                },
              ].filter(Boolean),
            },
          },

          // 底部：克制低调的站点域名
          {
            type: "div",
            props: {
              style: {
                display: "flex",
                alignItems: "center",
                fontSize: "21px",
                fontWeight: 700,
                color: "#2c3d4f",
              },
              children: `${hostLabel}  →`,
            },
          },
        ],
      },
    },
    { width: 1200, height: 630, fonts },
  );

  const textPng = new Resvg(overlaySvg, { fitTo: { mode: "width", value: 1200 } }).render().asPng();

  return sharp(cache.postCanvasPng)
    .composite([{ input: textPng, left: 0, top: 0 }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}
