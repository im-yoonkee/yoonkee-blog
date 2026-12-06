import { readFileSync } from "node:fs";
import path from "node:path";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { site } from "../config";

const fontDir = path.join(process.cwd(), "assets/fonts");
const regular = readFileSync(path.join(fontDir, "noto-sans-sc-400.ttf"));
const bold = readFileSync(path.join(fontDir, "noto-sans-sc-700.ttf"));

const fonts = [
  { name: "Noto Sans SC", data: regular, weight: 400 as const, style: "normal" as const },
  { name: "Noto Sans SC", data: bold, weight: 700 as const, style: "normal" as const },
];

function breakable(text: string) {
  return [...text].join("\u200b");
}

export async function renderOg(input: { title: string; kicker?: string; detail?: string }) {
  const title = input.title.trim();
  const size = title.length > 28 ? 46 : title.length > 18 ? 56 : 64;
  const brandInitials = site.author.initials || "Y";
  const brandTitle = site.title || "Yoonkee";
  const svg = await satori(
    {
      type: "div",
      props: {
        style: {
          width: "1200px",
          height: "630px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px",
          backgroundImage: "linear-gradient(165deg, #a8bed1 0%, #8badc8 48%, #9ab7ce 100%)",
          color: "#1c1916",
          fontFamily: "Noto Sans SC",
        },
        children: [
          {
            type: "div",
            props: {
              style: { display: "flex", alignItems: "center", gap: "14px", fontSize: "28px", fontWeight: 700 },
              children: [
                {
                  type: "div",
                  props: {
                    style: {
                      width: "48px",
                      height: "48px",
                      borderRadius: "14px",
                      background: "#1c1916",
                      color: "#f4f1ec",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: "20px",
                    },
                    children: brandInitials,
                  },
                },
                { type: "div", props: { style: { display: "flex" }, children: brandTitle } },
              ],
            },
          },
          {
            type: "div",
            props: {
              style: {
                display: "flex",
                flexDirection: "column",
                gap: "18px",
                maxWidth: "1000px",
              },
              children: [
                input.kicker
                  ? {
                      type: "div",
                      props: {
                        style: { display: "flex", fontSize: "24px", fontWeight: 400, opacity: 0.72 },
                        children: input.kicker,
                      },
                    }
                  : null,
                {
                  type: "div",
                  props: {
                    style: {
                      display: "flex",
                      fontSize: `${size}px`,
                      fontWeight: 700,
                      lineHeight: 1.18,
                      letterSpacing: "-0.03em",
                    },
                    children: breakable(title),
                  },
                },
              ].filter(Boolean),
            },
          },
          {
            type: "div",
            props: {
              style: { display: "flex", fontSize: "26px", opacity: 0.75 },
              children: input.detail ?? (site.tagline || "欢迎来到我的世界"),
            },
          },
        ],
      },
    },
    { width: 1200, height: 630, fonts },
  );
  const png = new Resvg(svg, { fitTo: { mode: "width", value: 1200 } }).render().asPng();
  return png;
}
