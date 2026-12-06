export function formatDate(date: Date) {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  return `${y} 年 ${m} 月 ${d} 日`;
}

export function formatMonth(date: Date) {
  return `${date.getUTCMonth() + 1} 月`;
}

export function formatDay(date: Date) {
  return `${date.getUTCDate()} 日`;
}

export function isoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

/** 带代码的技术中文按大约 230 字一分钟估计，拉丁文按词另计。代码块不计入。 */
export function readingMinutes(markdown: string) {
  const source = markdown ?? "";
  const noCode = source.replace(/```[\s\S]*?```/g, " ");
  const text = noCode
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/[#>*_[\]()`~]/g, " ");
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const words = text
    .replace(/[\u4e00-\u9fff]/g, " ")
    .split(/\s+/)
    .filter((word) => /[A-Za-z0-9]/.test(word)).length;
  return Math.max(1, Math.round(cjk / 230 + words / 180));
}

export function tagSlug(tag: string) {
  return tag;
}
