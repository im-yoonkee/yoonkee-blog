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
 * 仅在中日韩字符侧插入零宽断行点，保护英文单词不被劈开，同时遵循中文标点避头禁则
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

/**
 * 智能截断摘要：若截断点恰好切在英文单词/数字中间，自动顺延补全该单词（或回退）避免出现 Cur… / Gli…
 */
function clampText(text: string, maxChars: number) {
  const clean = text.replace(/\s+/g, " ").trim();
  const chars = [...clean];
  if (chars.length <= maxChars) return clean;
  let end = maxChars - 1;
  const isWordChar = (ch?: string) => Boolean(ch && /[A-Za-z0-9._-]/.test(ch));
  if (isWordChar(chars[end - 1]) && isWordChar(chars[end])) {
    let forward = end;
    while (forward < chars.length && isWordChar(chars[forward]) && forward - end <= 8) {
      forward++;
    }
    if (forward - end <= 8) {
      end = forward;
    } else {
      while (end > 0 && isWordChar(chars[end - 1])) {
        end--;
      }
    }
  }
  if (end >= chars.length) return clean;
  const sliced = chars.slice(0, end).join("").replace(/[，、；：,\s]+$/, "");
  return sliced + "…";
}

function resolvePublicFile(webPath?: string) {
  const rel = (webPath || "").trim().replace(/^\//, "");
  if (!rel) return null;
  const full = path.join(rootDir, "public", rel);
  return existsSync(full) ? full : null;
}

/**
 * 安全裁除 WebP 艺术素材最外圈可能残留的 2~4px 截图边线
 */
async function loadCleanArtPng(filePath: string, targetW: number, targetH: number, cropRight = 4) {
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

interface BaseAssets {
  skyBackdropPng: Buffer;
  farCloudPng: Buffer;
  sunPng: Buffer;
  frontCloudPng: Buffer;
  avatarDataUri: string | null;
  badgeIconDataUri: string;
}

let cachedAssetsPromise: Promise<BaseAssets> | null = null;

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

/**
 * 惰性初始化并缓存所有静态图像层
 */
async function getBaseAssets(): Promise<BaseAssets> {
  if (!cachedAssetsPromise) {
    cachedAssetsPromise = (async () => {
      // 卡片固定几何：x=56, y=52, width=732, height=526 (右边缘 788，底边缘 578，四周完整呼吸空间)
      // 右侧莫奈金日中心：cx=962, cy=200 (直径 252 => left=836, top=74)
      const backdropSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
        <defs>
          <linearGradient id="monetSky" x1="0.16" y1="0" x2="0.84" y2="1">
            <stop offset="0%" stop-color="#4e88bf"/>
            <stop offset="46%" stop-color="#82b5dc"/>
            <stop offset="82%" stop-color="#c3def0"/>
            <stop offset="100%" stop-color="#eaf2f9"/>
          </linearGradient>
          <radialGradient id="outerSunGlow" cx="962" cy="200" r="380" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#fff4c4" stop-opacity="0.82"/>
            <stop offset="44%" stop-color="#ffe194" stop-opacity="0.36"/>
            <stop offset="78%" stop-color="#ffd57e" stop-opacity="0.10"/>
            <stop offset="100%" stop-color="#ffd57e" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="innerSunCore" cx="962" cy="200" r="172" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#fffef2" stop-opacity="0.96"/>
            <stop offset="64%" stop-color="#ffebad" stop-opacity="0.54"/>
            <stop offset="100%" stop-color="#ffebad" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="bottomGlow" cx="420" cy="600" r="560" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.52"/>
            <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
          </radialGradient>
          <filter id="cardShadow" x="-12%" y="-12%" width="130%" height="136%">
            <feGaussianBlur in="SourceAlpha" stdDeviation="22"/>
            <feOffset dx="0" dy="16" result="offsetblur"/>
            <feComponentTransfer>
              <feFuncA type="linear" slope="0.18"/>
            </feComponentTransfer>
            <feMerge>
              <feMergeNode/>
            </feMerge>
          </filter>
        </defs>
        <rect width="1200" height="630" fill="url(#monetSky)"/>
        <rect width="1200" height="630" fill="url(#bottomGlow)"/>
        <circle cx="962" cy="200" r="380" fill="url(#outerSunGlow)"/>
        <circle cx="962" cy="200" r="172" fill="url(#innerSunCore)"/>
        <rect x="56" y="52" width="732" height="526" rx="38" fill="#0d2b4d" filter="url(#cardShadow)"/>
      </svg>`;

      const skyBackdropPng = await sharp(Buffer.from(backdropSvg)).png().toBuffer();

      const sunPath = path.join(rootDir, "public/art/sun.webp");
      const cloud1Path = path.join(rootDir, "public/art/cloud1.webp");
      const cloud2Path = path.join(rootDir, "public/art/cloud2.webp");

      const [sunPng, farCloudPng, frontCloudPng, badgeBuf] = await Promise.all([
        loadCleanArtPng(sunPath, 252, 252, 2),
        loadCleanArtPng(cloud2Path, 296, 112, 6),
        loadCleanArtPng(cloud1Path, 452, 170, 6),
        renderSiteBadgeIcon(128),
      ]);

      let avatarDataUri: string | null = null;
      const avatarFile = resolvePublicFile(site.author?.avatar);
      if (avatarFile) {
        const avatarBuf = await sharp(avatarFile)
          .resize(176, 176, { fit: "cover" })
          .png()
          .toBuffer();
        avatarDataUri = `data:image/png;base64,${avatarBuf.toString("base64")}`;
      }

      const badgeIconDataUri = `data:image/png;base64,${badgeBuf.toString("base64")}`;

      return {
        skyBackdropPng,
        farCloudPng,
        sunPng,
        frontCloudPng,
        avatarDataUri,
        badgeIconDataUri,
      };
    })();
  }
  return cachedAssetsPromise;
}

export interface RenderOgInput {
  kind?: "home" | "post";
  title: string;
  kicker?: string;
  detail?: string;
  description?: string;
  tags?: string[];
}

function buildDotBadge(label: string, dotColor: string) {
  return {
    type: "div",
    props: {
      style: {
        display: "flex",
        alignItems: "center",
        gap: "9px",
        padding: "8px 17px",
        borderRadius: "999px",
        background: "rgba(255, 255, 255, 0.88)",
        border: "1.5px solid rgba(116, 166, 212, 0.36)",
        color: "#1f3f63",
        fontSize: "19px",
        fontWeight: 700,
      },
      children: [
        {
          type: "div",
          props: {
            style: {
              width: "9px",
              height: "9px",
              borderRadius: "999px",
              background: dotColor,
            },
          },
        },
        {
          type: "div",
          props: {
            style: { display: "flex" },
            children: label,
          },
        },
      ],
    },
  };
}

export async function renderOg(input: RenderOgInput): Promise<Buffer> {
  const assets = await getBaseAssets();
  const kind = input.kind ?? (input.kicker ? "post" : "home");
  const brandTitle = (site.title || "Yoonkee").trim();
  const hostLabel = (() => {
    try {
      return new URL(site.url).hostname.replace(/^www\./, "");
    } catch {
      return "yoonkee.com";
    }
  })();

  const avatarSrc = assets.avatarDataUri || assets.badgeIconDataUri;
  const rawTitle = input.title.trim() || site.tagline || brandTitle;

  let cardChildren: unknown[];

  if (kind === "home") {
    const headline = (site.author?.headline || "AI & Agent 探索者 / Vibe Coding 实践")
      .trim()
      .replace(/\s*\/\s*/g, " · ");
    const bioSummary = clampText(
      input.description ||
        site.description ||
        (site as { footerBio?: string }).footerBio ||
        "记录大学期间从零探索 AI 与全栈开发的过程，留存踩过的真坑、顺手造的小工具与日常思考。",
      52,
    );
    const homeTitleSize = [...rawTitle].length > 12 ? 56 : 66;

    cardChildren = [
      // 顶部栏：手绘头像 + 品牌名称 + 域名胶囊 + 身份副标
      {
        type: "div",
        props: {
          style: {
            display: "flex",
            alignItems: "center",
            gap: "20px",
          },
          children: [
            {
              type: "img",
              props: {
                src: avatarSrc,
                width: 86,
                height: 86,
                style: {
                  width: "86px",
                  height: "86px",
                  borderRadius: "24px",
                  border: "3px solid #ffffff",
                  boxShadow: "0 8px 18px rgba(20, 50, 84, 0.12)",
                  objectFit: "cover",
                },
              },
            },
            {
              type: "div",
              props: {
                style: {
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                },
                children: [
                  {
                    type: "div",
                    props: {
                      style: {
                        display: "flex",
                        alignItems: "center",
                        gap: "12px",
                      },
                      children: [
                        {
                          type: "div",
                          props: {
                            style: {
                              display: "flex",
                              fontSize: "36px",
                              fontWeight: 700,
                              color: "#0f1824",
                              letterSpacing: "-0.02em",
                              lineHeight: 1.08,
                            },
                            children: brandTitle,
                          },
                        },
                        {
                          type: "div",
                          props: {
                            style: {
                              display: "flex",
                              alignItems: "center",
                              padding: "4px 14px",
                              borderRadius: "999px",
                              background: "rgba(37, 99, 235, 0.11)",
                              border: "1px solid rgba(37, 99, 235, 0.22)",
                              color: "#1d58a8",
                              fontSize: "19px",
                              fontWeight: 700,
                            },
                            children: hostLabel,
                          },
                        },
                      ],
                    },
                  },
                  {
                    type: "div",
                    props: {
                      style: {
                        display: "flex",
                        fontSize: "20px",
                        fontWeight: 400,
                        color: "#485a6e",
                      },
                      children: breakable(headline),
                    },
                  },
                ],
              },
            },
          ],
        },
      },

      // 中部视觉重心：超大号粗体主标题 + 温润简介
      {
        type: "div",
        props: {
          style: {
            display: "flex",
            flexDirection: "column",
            gap: "15px",
            maxWidth: "596px",
          },
          children: [
            {
              type: "div",
              props: {
                style: {
                  display: "flex",
                  fontSize: `${homeTitleSize}px`,
                  fontWeight: 700,
                  color: "#0e1724",
                  lineHeight: 1.14,
                  letterSpacing: "-0.025em",
                },
                children: breakable(rawTitle),
              },
            },
            {
              type: "div",
              props: {
                style: {
                  display: "flex",
                  fontSize: "23px",
                  fontWeight: 400,
                  color: "#3b4c5e",
                  lineHeight: 1.48,
                },
                children: breakable(bioSummary),
              },
            },
          ],
        },
      },

      // 底部特色胶囊栏
      {
        type: "div",
        props: {
          style: {
            display: "flex",
            alignItems: "center",
            gap: "12px",
          },
          children: [
            buildDotBadge("AI & Agent", "#f59e0b"),
            buildDotBadge("全栈与小工具", "#3b82f6"),
            buildDotBadge("独立开发笔记", "#10b981"),
          ],
        },
      },
    ];
  } else {
    // 文章详情分享卡模式
    const titleLen = [...rawTitle].length;
    const postTitleSize = titleLen > 26 ? 41 : titleLen > 16 ? 50 : 58;
    const categoryText = (input.kicker || "文章").trim();
    const dateText = (input.detail || "").trim();
    const postDesc = input.description ? clampText(input.description, 56) : "";

    cardChildren = [
      // 顶部：分类高亮胶囊 + 发布日期
      {
        type: "div",
        props: {
          style: {
            display: "flex",
            alignItems: "center",
            gap: "14px",
          },
          children: [
            {
              type: "div",
              props: {
                style: {
                  display: "flex",
                  alignItems: "center",
                  padding: "6px 18px",
                  borderRadius: "999px",
                  background: "#1b589e",
                  color: "#ffffff",
                  fontSize: "20px",
                  fontWeight: 700,
                },
                children: categoryText,
              },
            },
            dateText
              ? {
                  type: "div",
                  props: {
                    style: {
                      display: "flex",
                      fontSize: "21px",
                      fontWeight: 400,
                      color: "#4b5e73",
                    },
                    children: dateText,
                  },
                }
              : null,
          ].filter(Boolean),
        },
      },

      // 中部：文章大标题 + 精选摘要
      {
        type: "div",
        props: {
          style: {
            display: "flex",
            flexDirection: "column",
            gap: "14px",
            maxWidth: "596px",
          },
          children: [
            {
              type: "div",
              props: {
                style: {
                  display: "flex",
                  fontSize: `${postTitleSize}px`,
                  fontWeight: 700,
                  color: "#0e1724",
                  lineHeight: 1.22,
                  letterSpacing: "-0.02em",
                },
                children: breakable(clampText(rawTitle, 40)),
              },
            },
            postDesc
              ? {
                  type: "div",
                  props: {
                    style: {
                      display: "flex",
                      fontSize: "22px",
                      fontWeight: 400,
                      color: "#3d4f63",
                      lineHeight: 1.48,
                    },
                    children: breakable(postDesc),
                  },
                }
              : null,
          ].filter(Boolean),
        },
      },

      // 底部：作者头像 + 品牌署名 + 域名
      {
        type: "div",
        props: {
          style: {
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            maxWidth: "596px",
          },
          children: [
            {
              type: "div",
              props: {
                style: {
                  display: "flex",
                  alignItems: "center",
                  gap: "14px",
                },
                children: [
                  {
                    type: "img",
                    props: {
                      src: avatarSrc,
                      width: 52,
                      height: 52,
                      style: {
                        width: "52px",
                        height: "52px",
                        borderRadius: "15px",
                        border: "2.5px solid #ffffff",
                        objectFit: "cover",
                      },
                    },
                  },
                  {
                    type: "div",
                    props: {
                      style: {
                        display: "flex",
                        alignItems: "center",
                        gap: "10px",
                      },
                      children: [
                        {
                          type: "div",
                          props: {
                            style: {
                              display: "flex",
                              fontSize: "25px",
                              fontWeight: 700,
                              color: "#111b28",
                            },
                            children: brandTitle,
                          },
                        },
                        {
                          type: "div",
                          props: {
                            style: {
                              display: "flex",
                              fontSize: "20px",
                              color: "#526980",
                            },
                            children: `· ${hostLabel}`,
                          },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    ];
  }

  // 第 3 层：使用标准 Flex 容器与严格双层盒模型，确保卡片精确落在 x:56..788, y:52..578
  const cardSvg = await satori(
    {
      type: "div",
      props: {
        style: {
          width: "1200px",
          height: "630px",
          display: "flex",
          paddingTop: "52px",
          paddingLeft: "56px",
          background: "transparent",
          fontFamily: "Noto Sans SC",
          boxSizing: "border-box",
        },
        children: [
          {
            type: "div",
            props: {
              style: {
                width: "732px",
                height: "526px",
                borderRadius: "38px",
                padding: "42px 48px",
                boxSizing: "border-box",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                backgroundImage:
                  "linear-gradient(152deg, rgba(255, 255, 255, 0.94) 0%, rgba(245, 250, 255, 0.89) 54%, rgba(235, 246, 254, 0.91) 100%)",
                border: "2.5px solid rgba(255, 255, 255, 0.96)",
              },
              children: cardChildren,
            },
          },
        ],
      },
    },
    { width: 1200, height: 630, fonts },
  );

  const cardOverlayPng = new Resvg(cardSvg, { fitTo: { mode: "width", value: 1200 } }).render().asPng();

  // 四层高精度像素级合成：
  // 1) 莫奈晴空天光与太阳暖晕底布
  // 2) 右上远景薄云 + 完整无遮挡的莫奈印象派油彩日轮
  // 3) 液态玻璃亮色名片主卡（x:56..788, y:52..578，四周圆角呼吸感饱满）
  // 4) 前景厚涂莫奈流云（半托金日下缘并轻抚卡片右边框，彻底裁净原始截图边线）
  const finalPng = await sharp(assets.skyBackdropPng)
    .composite([
      { input: assets.farCloudPng, left: 868, top: 38 },
      { input: assets.sunPng, left: 836, top: 74 },
      { input: cardOverlayPng, left: 0, top: 0 },
      { input: assets.frontCloudPng, left: 730, top: 248 },
    ])
    .png({ compressionLevel: 9 })
    .toBuffer();

  return finalPng;
}
