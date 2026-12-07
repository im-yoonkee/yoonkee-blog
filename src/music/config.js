/**
 * 音乐播放器平台优先级、超时阈值与音质映射独立配置文件
 * （严禁在此处或任何框架代码中硬编码第三方音乐平台域名或 API 地址）
 */

/**
 * 聚合搜索去重时的平台优先顺序（tx 主力源排最前，kw 酷我与 qs 汽水次之；未列出的新平台按注册先后排序）
 */
export const PLATFORM_PRIORITY = ["tx", "kw", "qs", "wy", "mg", "kg"];

/** 平台代号 -> 可读名称映射 */
export const PLATFORM_LABELS = {
  kw: "酷我",
  qs: "汽水",
  mg: "咪咕",
  wy: "网易",
  tx: "QQ",
  kg: "酷狗",
};

/** 聚合搜索单平台独立超时阈值（毫秒） */
export const SEARCH_TIMEOUT_MS = 3500;

/** 回退链 getUrl / getPic 单节点独立超时阈值（毫秒） */
export const CHAIN_NODE_TIMEOUT_MS = 4500;

/** 音质标识 -> 界面展示信息映射表 */
export const QUALITY_MAP = {
  "128k": { label: "128k", badge: "标准 128k", order: 1 },
  "192k": { label: "192k", badge: "较高 192k", order: 2 },
  "320k": { label: "320k", badge: "高品 320k", order: 3 },
  aac: { label: "AAC", badge: "AAC", order: 4 },
  ogg: { label: "OGG", badge: "OGG", order: 5 },
  flac: { label: "FLAC", badge: "无损 FLAC", order: 6 },
  flac24bit: { label: "Hi-Res", badge: "Hi-Res 24bit", order: 7 },
  hires: { label: "Hi-Res", badge: "Hi-Res", order: 8 },
  master: { label: "母带", badge: "臻品母带", order: 9 },
};

/**
 * 兼容不同数据源格式的 qualitys 字段，统一归一化为：
 * Array<{ type: string, label: string, badge: string, size?: string }>
 */
export function normalizeQualities(rawQualities) {
  const out = [];
  const seen = new Set();

  const pushType = (rawType, size = "") => {
    const type = String(rawType || "").trim();
    if (!type || seen.has(type)) return;
    seen.add(type);
    const meta = QUALITY_MAP[type] || QUALITY_MAP[type.toLowerCase()];
    out.push({
      type,
      label: meta ? meta.label : type.toUpperCase(),
      badge: meta ? meta.badge : type.toUpperCase(),
      ...(size ? { size: String(size) } : {}),
    });
  };

  if (Array.isArray(rawQualities)) {
    for (const item of rawQualities) {
      if (typeof item === "string") {
        pushType(item);
      } else if (item && typeof item === "object") {
        const key = item.type || item.quality || item.id || item.format || "";
        pushType(key, item.size || "");
      }
    }
  } else if (rawQualities && typeof rawQualities === "object") {
    for (const [key, val] of Object.entries(rawQualities)) {
      if (!val) continue;
      const size = typeof val === "object" && val !== null ? val.size || "" : "";
      pushType(key, size);
    }
  }

  return out;
}

/** 获取单个音质标识的可读展示名 */
export function getQualityBadge(quality) {
  const q = String(quality || "").trim();
  if (!q) return "";
  const meta = QUALITY_MAP[q] || QUALITY_MAP[q.toLowerCase()];
  return meta ? meta.badge : q.toUpperCase();
}

/** 获取音源平台可读名称 */
export function getSourceLabel(sourceId) {
  const id = String(sourceId || "").trim();
  return PLATFORM_LABELS[id] || id;
}
