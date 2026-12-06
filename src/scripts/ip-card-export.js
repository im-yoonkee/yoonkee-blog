// 原创「Yoonkee 天光票根式 IP 信息卡」2.5x 超清 Canvas 渲染与 PNG 导出引擎

import { maskIpText } from "./ip-intel-core.js";

export function getScorePalette(score, isNight = false) {
  if (score >= 90) {
    return {
      verdict: "极净",
      sub: "四维满分",
      accent: isNight ? "#5eead4" : "#0f766e",
      dot: isNight ? "#34d399" : "#10b981",
    };
  }
  if (score >= 75) {
    return {
      verdict: "优良",
      sub: "环境正常",
      accent: isNight ? "#6ee7b7" : "#15803d",
      dot: isNight ? "#34d399" : "#16a34a",
    };
  }
  if (score >= 55) {
    return {
      verdict: "一般",
      sub: "存在扣分",
      accent: isNight ? "#fcd34d" : "#b45309",
      dot: "#f59e0b",
    };
  }
  return {
    verdict: "待检",
    sub: "风险偏高",
    accent: isNight ? "#fca5a5" : "#b91c1c",
    dot: "#ef4444",
  };
}

// 绘制两侧带票根半圆内凹缺口（Ticket Stub Notch）的圆角票面路径
function ticketPath(ctx, x, y, w, h, r, notchY, notchR) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, notchY - notchR);
  ctx.arc(x + w, notchY, notchR, -Math.PI / 2, Math.PI / 2, true);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, notchY + notchR);
  ctx.arc(x, notchY, notchR, Math.PI / 2, -Math.PI / 2, true);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

export async function renderIpCardCanvas(
  rep,
  client,
  { masked = false, darkCard = true, siteDomain = "yoonkee.com" } = {},
) {
  if (document.fonts?.ready) {
    try { await document.fonts.ready; } catch {}
  }

  // 外围留出透明微边距以承载柔和立体投影与透明票根切口
  const pad = 20;
  const cardW = 620;
  const cardH = 332;
  const W = cardW + pad * 2;
  const H = cardH + pad * 2;
  const dpr = 2.5;

  const canvas = document.createElement("canvas");
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const x0 = pad;
  const y0 = pad;
  const notchY = y0 + 178;
  const notchR = 10;
  const sp = getScorePalette(rep.totalScore, darkCard);
  const shownIp = maskIpText(rep.ip, masked);

  const theme = darkCard
    ? {
        baseTop: "#131829",
        baseBot: "#1b1c2e",
        glowA: "rgba(96, 165, 250, 0.20)",
        glowB: "rgba(244, 180, 140, 0.13)",
        border: "rgba(255, 255, 255, 0.15)",
        ink: "#fbf8f3",
        soft: "rgba(251, 248, 243, 0.72)",
        faint: "rgba(251, 248, 243, 0.44)",
        dash: "rgba(255, 255, 255, 0.14)",
        tickOff: "rgba(255, 255, 255, 0.13)",
      }
    : {
        baseTop: "#fcfbf8",
        baseBot: "#f3f6fb",
        glowA: "rgba(165, 216, 255, 0.48)",
        glowB: "rgba(253, 214, 186, 0.42)",
        border: "rgba(28, 25, 22, 0.10)",
        ink: "#1c1916",
        soft: "rgba(28, 25, 22, 0.68)",
        faint: "rgba(28, 25, 22, 0.42)",
        dash: "rgba(28, 25, 22, 0.13)",
        tickOff: "rgba(28, 25, 22, 0.11)",
      };

  // 1. 柔和票面投影 + 票根切口裁切
  ctx.save();
  ctx.shadowColor = darkCard ? "rgba(6, 8, 16, 0.42)" : "rgba(20, 20, 30, 0.12)";
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 8;
  ticketPath(ctx, x0, y0, cardW, cardH, 24, notchY, notchR);
  const bgGrad = ctx.createLinearGradient(x0, y0, x0 + cardW, y0 + cardH);
  bgGrad.addColorStop(0, theme.baseTop);
  bgGrad.addColorStop(1, theme.baseBot);
  ctx.fillStyle = bgGrad;
  ctx.fill();
  ctx.restore();

  // 2. 内部天光云影光晕与星点（复用博客昼夜天色意境）
  ctx.save();
  ticketPath(ctx, x0, y0, cardW, cardH, 24, notchY, notchR);
  ctx.clip();

  const orb1 = ctx.createRadialGradient(x0 + cardW - 90, y0 + 48, 8, x0 + cardW - 90, y0 + 48, 240);
  orb1.addColorStop(0, theme.glowA);
  orb1.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = orb1;
  ctx.fillRect(x0, y0, cardW, cardH);

  const orb2 = ctx.createRadialGradient(x0 + 120, y0 + cardH - 20, 10, x0 + 120, y0 + cardH - 20, 220);
  orb2.addColorStop(0, theme.glowB);
  orb2.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = orb2;
  ctx.fillRect(x0, y0, cardW, cardH);

  if (darkCard) {
    ctx.fillStyle = "rgba(255,255,255,0.45)";
    for (const [sx, sy, sr] of [[440, 34, 1], [510, 62, 1.3], [380, 82, 0.9], [568, 38, 1.1], [482, 112, 0.8]]) {
      ctx.beginPath();
      ctx.arc(x0 + sx, y0 + sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 3. 顶栏：站点观测标识 + 日期
  const L = x0 + 32;
  const R = x0 + cardW - 32;

  ctx.beginPath();
  ctx.arc(L + 4, y0 + 34, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = sp.dot;
  ctx.fill();

  ctx.fillStyle = theme.faint;
  ctx.font = "600 12px Figtree, 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText("IP 信息卡", L + 14, y0 + 38);

  const today = new Date().toISOString().slice(0, 10);
  ctx.textAlign = "right";
  ctx.font = "500 12px 'JetBrains Mono', ui-monospace, monospace";
  ctx.fillText(`${today} · ${rep.version}`, R, y0 + 38);
  ctx.textAlign = "left";

  // 4. 主视觉左区：大号等宽 IP + 地区行
  ctx.fillStyle = theme.ink;
  const ipSize = shownIp.length > 18 ? 24 : 35;
  ctx.font = `650 ${ipSize}px "JetBrains Mono", ui-monospace, monospace`;
  ctx.fillText(shownIp, L, y0 + 92);

  const locParts = [rep.cc ? `[${rep.cc}]` : "", rep.countryNameZh, rep.regionCity].filter(Boolean).join(" · ");
  ctx.fillStyle = theme.soft;
  ctx.font = "500 14.5px Figtree, 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(locParts || rep.timezone, L, y0 + 124);

  const traitText = rep.tags.map((t) => t.text).join("  /  ");
  ctx.fillStyle = sp.accent;
  ctx.font = "600 12.5px Figtree, 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(traitText, L, y0 + 150);

  // 5. 主视觉右区：Source Serif 4 艺术衬线大字分数
  ctx.textAlign = "right";
  ctx.fillStyle = sp.accent;
  ctx.font = "700 58px 'Source Serif 4', Georgia, serif";
  ctx.fillText(String(rep.totalScore), R, y0 + 102);

  ctx.fillStyle = theme.soft;
  ctx.font = "600 13px Figtree, 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(`纯净度 · ${sp.verdict}`, R, y0 + 128);

  ctx.fillStyle = theme.faint;
  ctx.font = "500 11.5px Figtree, 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(`${rep.fullCount}/4 项核查满分`, R, y0 + 149);
  ctx.textAlign = "left";

  // 6. 票根中腰精密虚线分隔（连接左右半圆切口）
  ctx.save();
  ctx.strokeStyle = theme.dash;
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 5]);
  ctx.beginPath();
  ctx.moveTo(x0 + notchR + 6, notchY);
  ctx.lineTo(x0 + cardW - notchR - 6, notchY);
  ctx.stroke();
  ctx.restore();

  // 7. 票根下半部三栏精密副券（自治域 / 路由与时区 / AI 平台连通）
  const stubY = notchY + 30;
  const col1 = L;
  const col2 = x0 + 246;
  const col3 = x0 + 434;

  ctx.fillStyle = theme.faint;
  ctx.font = "500 11.5px Figtree, 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText("自治域归属", col1, stubY);
  ctx.fillText("路由与时区", col2, stubY);
  ctx.fillText("AI 服务连通", col3, stubY);

  ctx.fillStyle = theme.ink;
  ctx.font = "650 14px 'JetBrains Mono', ui-monospace, monospace";
  ctx.fillText(rep.asnNum ? `AS${rep.asnNum}` : "ASN", col1, stubY + 24);

  ctx.font = "600 13.5px Figtree, 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.fillText(`${rep.l1Role.label} · ${rep.isNative ? "原生" : "广播"}`, col2, stubY + 24);

  const okAiCount = rep.aiList.filter((a) => a.status === "supported").length;
  ctx.fillText(`${okAiCount} / ${rep.aiList.length} 平台可用`, col3, stubY + 24);

  ctx.fillStyle = theme.soft;
  ctx.font = "400 12.5px Figtree, system-ui, sans-serif";
  const shortOrg = rep.asName.length > 24 ? `${rep.asName.slice(0, 23)}…` : rep.asName;
  ctx.fillText(shortOrg, col1, stubY + 45);
  ctx.fillText(rep.timezone, col2, stubY + 45);

  // 绘制四颗 AI 状态圆点微标
  let dotX = col3;
  rep.aiList.forEach((a) => {
    const c = a.status === "supported" ? sp.dot : a.status === "partial" ? "#f59e0b" : "#ef4444";
    ctx.beginPath();
    ctx.arc(dotX + 3.5, stubY + 41, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = c;
    ctx.fill();
    ctx.fillStyle = theme.soft;
    ctx.font = "500 11.5px Figtree, system-ui, sans-serif";
    const shortName = a.id === "chatgpt" ? "GPT" : a.name;
    ctx.fillText(shortName, dotX + 10, stubY + 45);
    dotX += ctx.measureText(shortName).width + 20;
  });

  // 8. 底栏：左侧客户端标识 + 中部 20 格相机曝光刻度尺 + 右侧域名签名
  const footY = y0 + cardH - 24;
  ctx.fillStyle = theme.faint;
  ctx.font = "500 12px Figtree, system-ui, sans-serif";
  ctx.fillText(`${client.browser} · ${client.os}`, L, footY);

  const ticks = 20;
  const lit = Math.round((Math.max(0, Math.min(100, rep.totalScore)) / 100) * ticks);
  const meterStartX = x0 + 246;
  for (let i = 0; i < ticks; i += 1) {
    const tx = meterStartX + i * 7.5;
    const th = i % 5 === 4 ? 10 : 7;
    ctx.fillStyle = i < lit ? sp.accent : theme.tickOff;
    ctx.fillRect(tx, footY - th + 1, 3, th);
  }

  ctx.textAlign = "right";
  ctx.fillStyle = theme.faint;
  ctx.font = "500 12px 'JetBrains Mono', ui-monospace, monospace";
  ctx.fillText(siteDomain, R, footY);
  ctx.textAlign = "left";

  ctx.restore();

  // 9. 外轮廓细腻高光描边
  ticketPath(ctx, x0, y0, cardW, cardH, 24, notchY, notchR);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  return canvas;
}

export async function downloadIpCardImage(rep, client, opts = {}) {
  const canvas = await renderIpCardCanvas(rep, client, opts);
  const dataUrl = canvas.toDataURL("image/png");
  const a = document.createElement("a");
  const safeIp = (opts.masked ? "masked" : rep.ip).replace(/[^a-zA-Z0-9.-]/g, "_");
  a.href = dataUrl;
  a.download = `ip-card-${safeIp}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function copyIpCardImage(rep, client, opts = {}) {
  if (!navigator.clipboard || typeof ClipboardItem === "undefined") {
    throw new Error("当前浏览器不支持直接复制图片，请点击下载 PNG");
  }
  const canvas = await renderIpCardCanvas(rep, client, opts);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("图片生成失败");
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}
