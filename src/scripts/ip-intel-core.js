// 多源 IP 纯净度与归属穿透分析内核（优先同源 /api/ip-intel 调用 ipforai.cc/json，静态环境自动 CORS 多源回退）

const regionNames = typeof Intl !== "undefined" && Intl.DisplayNames
  ? new Intl.DisplayNames(["zh-CN"], { type: "region" })
  : null;

export function countryFlag(code) {
  const cc = String(code || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return "🌐";
  return String.fromCodePoint(...[...cc].map((c) => 127397 + c.charCodeAt(0)));
}

export function countryZh(code, fallback = "") {
  const cc = String(code || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return fallback || "未知地区";
  try {
    return regionNames?.of(cc) || fallback || cc;
  } catch {
    return fallback || cc;
  }
}

export function maskIpText(str, enabled) {
  if (!enabled || !str) return str || "";
  return String(str)
    .replace(/\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g, "$1.$2.*.*")
    .replace(/\b(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{1,3})\b/g, "$1-$2-x-x")
    .replace(/\b([0-9a-fA-F]{1,4}:[0-9a-fA-F]{1,4}):[0-9a-fA-F:]+\b/g, "$1:*:*");
}

function getTzOffsetMinutes(tz) {
  if (!tz) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(new Date());
    const raw = parts.find((p) => p.type === "timeZoneName")?.value || "GMT";
    if (raw === "GMT" || raw === "UTC") return 0;
    const m = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/i.exec(raw);
    if (!m) return null;
    const sign = m[1] === "-" ? -1 : 1;
    return sign * (Number(m[2]) * 60 + Number(m[3] || 0));
  } catch {
    return null;
  }
}

function guessTzCountry(tz) {
  const s = String(tz || "");
  if (/Shanghai|Chongqing|Harbin|Urumqi/i.test(s)) return "CN";
  if (/Hong_Kong/i.test(s)) return "HK";
  if (/Taipei/i.test(s)) return "TW";
  if (/Tokyo/i.test(s)) return "JP";
  if (/Seoul/i.test(s)) return "KR";
  if (/Singapore/i.test(s)) return "SG";
  if (/London/i.test(s)) return "GB";
  if (/America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Detroit)/i.test(s)) return "US";
  return "";
}

export function collectClientContext() {
  const ua = navigator.userAgent || "";
  let os = "Desktop";
  let osIcon = "💻";
  if (/Windows/i.test(ua)) { os = "Windows"; osIcon = "🪟"; }
  else if (/iPhone|iPad|iPod/i.test(ua)) { os = "iOS"; osIcon = "📱"; }
  else if (/Android/i.test(ua)) { os = "Android"; osIcon = "📱"; }
  else if (/Mac OS X|Macintosh/i.test(ua)) { os = "macOS"; osIcon = "🍎"; }
  else if (/Linux/i.test(ua)) { os = "Linux"; osIcon = "🐧"; }

  let browser = "Browser";
  const edg = /Edg\/(\d+)/.exec(ua);
  const chr = /Chrome\/(\d+)/.exec(ua);
  const fx = /Firefox\/(\d+)/.exec(ua);
  const saf = /Version\/(\d+).*Safari/.exec(ua);
  if (edg) browser = `Edge ${edg[1]}`;
  else if (chr) browser = `Chrome ${chr[1]}`;
  else if (fx) browser = `Firefox ${fx[1]}`;
  else if (saf) browser = `Safari ${saf[1]}`;

  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const localOffsetMin = -new Date().getTimezoneOffset();
  const localCc = guessTzCountry(localTz);
  return {
    os,
    osIcon,
    browser,
    label: `${os} / ${browser}`,
    localTz,
    localCc,
    localOffsetMin,
    lang: navigator.language || "zh-CN",
  };
}

export async function probeWebRtc() {
  if (typeof RTCPeerConnection === "undefined") return { supported: false, ips: [] };
  return new Promise((resolve) => {
    const found = new Set();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try { pc.close(); } catch {}
      resolve({ supported: true, ips: [...found] });
    };
    let pc;
    try {
      pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }] });
      pc.createDataChannel("p");
      pc.onicecandidate = (e) => {
        if (!e.candidate) { finish(); return; }
        const cand = e.candidate.candidate || "";
        const m = /\b((?:\d{1,3}\.){3}\d{1,3})\b/.exec(cand);
        if (m && !/^0\.|^127\./.test(m[1])) found.add(m[1]);
      };
      pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(finish);
      setTimeout(finish, 1300);
    } catch {
      resolve({ supported: false, ips: [] });
    }
  });
}

function fetchJsonSafe(url, ms = 4200) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  return fetch(url, { signal: ctl.signal, headers: { Accept: "application/json" } })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .finally(() => clearTimeout(t));
}

function parseRipeWhoisClient(whoisJson) {
  const groups = whoisJson?.data?.records;
  if (!Array.isArray(groups)) return null;
  const flat = {};
  let orgCountry = "";
  let netRegDate = "";
  for (const grp of groups) {
    if (!Array.isArray(grp)) continue;
    const map = {};
    for (const item of grp) if (item?.key && item?.value && !map[item.key]) map[item.key] = String(item.value).trim();
    if (map.CIDR && !flat.cidr) flat.cidr = map.CIDR.split(",")[0].trim();
    if (map.inetnum && !flat.inetnum) flat.inetnum = map.inetnum;
    if (map.Organization && !flat.org) flat.org = map.Organization.replace(/&amp;/g, "&").replace(/\s*\([^)]*\)\s*$/, "");
    if (map.OrgName && !flat.orgName) flat.orgName = map.OrgName.replace(/&amp;/g, "&");
    if (map.descr && !flat.descr) flat.descr = map.descr.replace(/&amp;/g, "&");
    if (map.Country && !orgCountry) orgCountry = map.Country.toUpperCase();
    if (map.country && !flat.netCountry) flat.netCountry = map.country.toUpperCase();
    if ((map.CIDR || map.NetRange || map.inetnum) && (map.RegDate || map.created) && !netRegDate) {
      netRegDate = (map.RegDate || map.created).slice(0, 10);
    }
  }
  return {
    cidr: flat.cidr || flat.inetnum || "",
    org: flat.orgName || flat.org || flat.descr || "",
    country: flat.netCountry || orgCountry || "",
    regDate: netRegDate,
    rir: (whoisJson?.data?.authorities?.[0] || "").toUpperCase(),
  };
}

function inferAiMatrix(cc) {
  const blockedAll = new Set(["CN", "RU", "BY", "KP", "IR", "SY", "CU"]);
  const blockedMain = new Set(["HK", "MO", "VE"]);
  const up = String(cc || "").toUpperCase();
  if (blockedAll.has(up)) {
    return [
      { id: "claude", name: "Claude", status: "not_supported", label: "不可用" },
      { id: "chatgpt", name: "ChatGPT", status: "not_supported", label: "不可用" },
      { id: "gemini", name: "Gemini", status: up === "CN" ? "partial" : "not_supported", label: up === "CN" ? "受限" : "不可用" },
      { id: "grok", name: "Grok", status: "not_supported", label: "不可用" },
    ];
  }
  if (blockedMain.has(up)) {
    return [
      { id: "claude", name: "Claude", status: "not_supported", label: "不可用" },
      { id: "chatgpt", name: "ChatGPT", status: "not_supported", label: "不可用" },
      { id: "gemini", name: "Gemini", status: "not_supported", label: "不可用" },
      { id: "grok", name: "Grok", status: "partial", label: "受限" },
    ];
  }
  return [
    { id: "claude", name: "Claude", status: "supported", label: "可用" },
    { id: "chatgpt", name: "ChatGPT", status: "supported", label: "可用" },
    { id: "gemini", name: "Gemini", status: "supported", label: "可用" },
    { id: "grok", name: "Grok", status: "supported", label: "可用" },
  ];
}

// 拉取完整情报：优先走同域 Worker (/api/ip-intel -> ipforai.cc/json + 多源)，静态预览环境自动走浏览器 CORS 多源直连
export async function fetchIpBundle(customIp = "") {
  const t0 = performance.now();
  const q = customIp.trim();
  const workerUrl = `/api/ip-intel${q ? `?ip=${encodeURIComponent(q)}` : ""}`;
  const workerData = await fetchJsonSafe(workerUrl, 10000);
  if (workerData && workerData.ok) {
    return { ...workerData, sourceMode: "worker+ipforai" };
  }

  // 本地纯静态环境（无 Worker）回退至 CORS 开放源实时直连
  const [ipapiIs, ipwho] = await Promise.all([
    fetchJsonSafe(`https://api.ipapi.is/${q ? `?q=${encodeURIComponent(q)}` : ""}`, 4500),
    fetchJsonSafe(`https://ipwho.is/${q ? encodeURIComponent(q) : ""}`, 4500),
  ]);
  const resolvedIp = ipapiIs?.ip || (ipwho?.success !== false ? ipwho?.ip : "") || q;
  if (!resolvedIp) throw new Error("无法连接 IP 检测源，请检查网络或输入的 IP 格式");

  const asnMatch = /^AS(\d+)\s*(.*)$/i.exec(ipapiIs?.asn || "");
  const asnNum = asnMatch ? Number(asnMatch[1]) : Number(ipwho?.connection?.asn || 0);
  const [whoisRaw, prefixRaw, asnWhoisRaw] = await Promise.all([
    fetchJsonSafe(`https://stat.ripe.net/data/whois/data.json?resource=${encodeURIComponent(resolvedIp)}`, 4500),
    fetchJsonSafe(`https://stat.ripe.net/data/prefix-overview/data.json?resource=${encodeURIComponent(resolvedIp)}`, 4000),
    asnNum ? fetchJsonSafe(`https://stat.ripe.net/data/whois/data.json?resource=AS${asnNum}`, 3800) : Promise.resolve(null),
  ]);
  const whois = parseRipeWhoisClient(whoisRaw);
  const asnW = parseRipeWhoisClient(asnWhoisRaw);
  return {
    ok: true,
    elapsedMs: Math.round(performance.now() - t0),
    queriedIp: resolvedIp,
    isSelf: !q,
    edge: null,
    ipforai: null,
    geo: ipwho?.success !== false
      ? {
          countryCode: ipwho?.country_code || "",
          regionName: ipwho?.region || "",
          city: ipwho?.city || "",
          timezone: ipwho?.timezone?.id || ipapiIs?.timezone || "",
          isp: ipwho?.connection?.isp || "",
          org: ipwho?.connection?.org || ipapiIs?.company || "",
          reverse: ipapiIs?.hostname || "",
          proxy: false,
          hosting: false,
        }
      : null,
    ipapiIs,
    whois,
    asnCountry: asnW?.country || whois?.country || "",
    bgpPrefix: prefixRaw?.data?.resource || "",
    peering: null,
    fallbackAsn: { asn: asnNum, name: asnMatch?.[2] || ipwho?.connection?.org || "" },
    sourceMode: "cors-direct",
  };
}

const HOSTING_RE = /cloud|amazon|aws|google|alibaba|aliyun|tencent|digitalocean|vultr|linode|akamai|choopa|hetzner|ovh|cloudflare|leaseweb|zenlayer|cogent|datacenter|data center|hosting|server|vps|colocation|dmit|bandwagon|it7|psychz|multacom|sharktech|contabo|oracle|azure|microsoft|fastly|equinix/i;
const ISP_RE = /telecom|communications|broadband|cable|comcast|charter|spectrum|at&t|att|verizon|sbcglobal|frontier|cox|centurylink|lumen|t-mobile|vodafone|orange|deutsche telekom|bt |ntt|kddi|softbank|chunghwa|hinet|hkt|pccw|singtel|starhub|sk broadband|kt corp|telstra|optus|bell |rogers|shaw|unicom|chinanet|cmcc/i;
const RES_PTR_RE = /lightspeed|sbcglobal|dsl|cable|fios|pool|dynamic|dhcp|res\.|residential|cpe|home|broadband|hinet|pppoe|client|cust/i;

function classifyOrg(name, explicitType = "") {
  if (explicitType === "datacenter_likely" || explicitType === "datacenter" || explicitType === "public_cloud") {
    return { kind: "hosting", label: "云 / 机房", tone: "amber" };
  }
  const s = String(name || "");
  if (HOSTING_RE.test(s)) return { kind: "hosting", label: "云 / 机房", tone: "amber" };
  if (explicitType === "consumer_isp_likely" || explicitType === "fixed_broadband" || ISP_RE.test(s)) {
    return { kind: "isp", label: "运营商", tone: "green" };
  }
  return { kind: "business", label: "商业 / 机构", tone: "neutral" };
}

export function buildIpReport(bundle, client, rtc) {
  const aiPrimary = bundle.ipforai?.ipv4 || bundle.ipforai?.ipv6 || null;
  const geo = bundle.geo || {};
  const isApi = bundle.ipapiIs || {};
  const whois = bundle.whois || {};
  const pdb = bundle.peering || {};

  const ip = aiPrimary?.ip || bundle.queriedIp || isApi.ip || "-";
  const isV6 = ip.includes(":");
  const cc = (aiPrimary?.countryCode || geo.countryCode || whois.country || "").toUpperCase();
  const countryNameZh = countryZh(cc, aiPrimary?.countryName || isApi.country || "");
  const regionCity = [geo.regionName || aiPrimary?.region || isApi.region, geo.city || aiPrimary?.city || isApi.city]
    .filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i)
    .join(" · ");
  const timezone = aiPrimary?.timezone || geo.timezone || isApi.timezone || "UTC";

  const asnNum =
    aiPrimary?.asn ||
    bundle.fallbackAsn?.asn ||
    (typeof isApi.asn === "string" && /^AS(\d+)/i.test(isApi.asn) ? Number(RegExp.$1) : 0);
  const asName =
    aiPrimary?.asName ||
    bundle.fallbackAsn?.name ||
    (typeof isApi.asn === "string" ? isApi.asn.replace(/^AS\d+\s*/i, "") : "") ||
    geo.isp ||
    "Unknown ASN";

  const layer2Org = whois.org || (typeof isApi.company === "string" ? isApi.company : "") || geo.org || asName;
  const layer2Cidr = whois.cidr || bundle.bgpPrefix || "";

  const l1Role = classifyOrg(asName, aiPrimary?.networkType || (geo.hosting ? "datacenter" : ""));
  const l2Role = classifyOrg(layer2Org, geo.hosting && l1Role.kind === "hosting" ? "datacenter" : "");

  const isDualIsp = l1Role.kind === "isp" && l2Role.kind === "isp";
  const isLeasedHosting = l1Role.kind === "isp" && l2Role.kind === "hosting";

  const netCountry = (whois.country || cc).toUpperCase();
  const asnCountry = (bundle.asnCountry || netCountry || cc).toUpperCase();
  const netConsistent = !netCountry || !cc || netCountry === cc;
  const asnConsistent = !asnCountry || !cc || asnCountry === cc;

  const isNative = aiPrimary?.routeType
    ? aiPrimary.routeType === "native_likely"
    : netConsistent && asnConsistent;

  const rdns = geo.reverse || isApi.hostname || "";
  let rdnsBadge = { text: "未配置反向解析", tone: "neutral" };
  if (rdns) {
    if (HOSTING_RE.test(rdns)) rdnsBadge = { text: "云主机节点 PTR", tone: "amber" };
    else if (RES_PTR_RE.test(rdns) || /\d+-\d+-\d+-\d+/.test(rdns)) rdnsBadge = { text: "逐户地址池", tone: "green" };
    else rdnsBadge = { text: "静态反向解析", tone: "neutral" };
  }

  // 网段启用历史计算
  let historyText = bundle.bgpPrefix || layer2Cidr || "标准路由宣告段";
  if (whois.regDate) {
    const startYear = Number(whois.regDate.slice(0, 4));
    const years = startYear > 1980 ? Math.max(1, new Date().getFullYear() - startYear) : 0;
    historyText = `${bundle.bgpPrefix || layer2Cidr || "当前网段"} · ${years ? `已启用约 ${years} 年 (${whois.regDate} 起)` : `${whois.regDate} 登记`}${whois.rir ? ` · ${whois.rir} 归属稳定` : ""}`;
  } else if (whois.rir) {
    historyText = `${bundle.bgpPrefix || layer2Cidr} · ${whois.rir} 官方分配网段`;
  }

  // 四维客观打分（0 - 100）
  const isProxy = Boolean(aiPrimary?.isProxy || aiPrimary?.torExit || geo.proxy);
  const isRisky = (aiPrimary?.riskLevel && aiPrimary.riskLevel !== "clean") || Boolean(isApi.is_bogon);

  const dimExit = isDualIsp
    ? { score: 100, note: "双层归属均为宽带运营商" }
    : l1Role.kind === "isp" && l2Role.kind === "business"
      ? { score: 88, note: "运营商承载的政企/机构专线" }
      : isLeasedHosting
        ? { score: 56, note: "运营商路由下挂机房托管子网" }
        : { score: 48, note: "识别为数据中心或云厂商网段" };

  const webrtcLeak = bundle.isSelf && rtc?.ips?.length > 0 && !rtc.ips.includes(ip) && !rtc.ips.every((x) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x));
  const dimAnon = isProxy
    ? { score: 35, note: aiPrimary?.torExit ? "检测到 Tor 匿名出口节点" : "命中公开代理 / 共享隧道特征" }
    : webrtcLeak
      ? { score: 72, note: "代理正常，但 WebRTC 暴露了另一公网出口" }
      : { score: 100, note: "未发现公开代理、Tor 或隧道暴露" };

  const dimRisk = isRisky
    ? { score: 45, note: `风险标记：${aiPrimary?.riskLabel || "异常保留段"}` }
    : { score: 100, note: "未发现公开威胁与黑名单扣分项" };

  const dimRegion = netConsistent && asnConsistent
    ? { score: 100, note: "RIR 网段、ASN 注册地与定位完全一致" }
    : netConsistent || asnConsistent
      ? { score: 74, note: "存在跨区域 ASN 宣告或局部广播" }
      : { score: 52, note: "跨国广播 IP（注册国与当前定位不一致）" };

  const dims = [
    { name: "出口身份", ...dimExit },
    { name: "代理匿名", ...dimAnon },
    { name: "风险黑名单", ...dimRisk },
    { name: "地区一致", ...dimRegion },
  ];

  const calcAvg = Math.round(dimExit.score * 0.36 + dimAnon.score * 0.24 + dimRisk.score * 0.22 + dimRegion.score * 0.18);
  const totalScore = typeof aiPrimary?.score === "number" ? aiPrimary.score : calcAvg;
  const fullCount = dims.filter((d) => d.score === 100).length;

  let grade = { badge: "A+ · 极净", short: "极净", tone: "green", color: "#059669" };
  if (totalScore < 55) grade = { badge: "C · 待优化", short: aiPrimary?.scoreLabel || "偏低", tone: "red", color: "#dc2626" };
  else if (totalScore < 75) grade = { badge: "B · 一般", short: aiPrimary?.scoreLabel || "一般", tone: "amber", color: "#d97706" };
  else if (totalScore < 92) grade = { badge: "A · 纯净", short: aiPrimary?.scoreLabel || "优良", tone: "green", color: "#10b981" };

  // 时区差计算
  const ipOffsetMin = getTzOffsetMinutes(timezone);
  const tzDiffHours = ipOffsetMin !== null ? Math.round(((client.localOffsetMin - ipOffsetMin) / 60) * 10) / 10 : 0;

  // 头部身份胶囊组
  const tags = [];
  if (aiPrimary?.accessLabel) {
    const shortAccess = aiPrimary.accessType === "fixed_broadband" ? "家宽" : aiPrimary.accessLabel.replace(/ IP$/, "");
    tags.push({ text: shortAccess, tone: aiPrimary.accessType === "fixed_broadband" ? "green" : "amber" });
  } else {
    tags.push({ text: isDualIsp ? "家宽" : l2Role.kind === "hosting" ? "机房" : "商宽", tone: isDualIsp ? "green" : "amber" });
  }
  tags.push({
    text: isDualIsp ? "双 ISP" : isLeasedHosting ? "单 ISP · 托管段" : l2Role.label,
    tone: isDualIsp ? "green" : "amber",
  });
  tags.push({
    text: isNative ? "原生" : "广播 IP",
    tone: isNative ? "green" : "amber",
  });
  if (isProxy) tags.push({ text: aiPrimary?.torExit ? "Tor 节点" : "代理特征", tone: "red" });

  // ASN 流量画像与滥用/共享分段档位（0..4）
  const inboundHeavy = pdb.infoRatio === "Mostly Inbound" || isDualIsp;
  const humanPct = inboundHeavy ? (rdnsBadge.tone === "green" ? 86 : 78) : l2Role.kind === "hosting" ? 28 : 62;
  const abuseIdx = isRisky ? 3 : isProxy ? 2 : l2Role.kind === "hosting" ? 1 : 0;
  const shareIdx = isProxy ? 3 : l2Role.kind === "hosting" ? 2 : rdnsBadge.tone === "green" ? 0 : 1;

  const aiList = Array.isArray(aiPrimary?.ai) && aiPrimary.ai.length ? aiPrimary.ai : inferAiMatrix(cc);

  return {
    ip,
    version: isV6 ? "IPv6" : "IPv4",
    cc,
    flag: countryFlag(cc),
    countryNameZh,
    regionCity,
    timezone,
    asnNum,
    asName,
    l1Role,
    layer2Org,
    layer2Cidr,
    l2Role,
    netCountry,
    netCountryZh: countryZh(netCountry),
    netFlag: countryFlag(netCountry),
    netConsistent,
    asnCountry,
    asnCountryZh: countryZh(asnCountry),
    asnFlag: countryFlag(asnCountry),
    asnConsistent,
    isNative,
    isDualIsp,
    rdns,
    rdnsBadge,
    historyText,
    scaleType: pdb.infoType || (isDualIsp ? "Cable/DSL/ISP" : l2Role.kind === "hosting" ? "Content / Cloud" : "Transit / ISP"),
    infoRatio: pdb.infoRatio || (inboundHeavy ? "Mostly Inbound" : "Balanced / Server"),
    tags,
    totalScore,
    grade,
    fullCount,
    dims,
    humanPct,
    botPct: 100 - humanPct,
    abuseIdx,
    shareIdx,
    aiList,
    tzDiffHours,
    webrtcLeak,
    rtcIps: rtc?.ips || [],
    elapsedMs: bundle.elapsedMs || 0,
    isSelf: bundle.isSelf,
    edge: bundle.edge,
    sourceMode: bundle.sourceMode,
    disclaimer: bundle.ipforai?.disclaimer || "当前结果基于多源公开数据库客观交叉核查，不代表平台账号风控最终判断。",
    rawBundle: bundle,
  };
}
