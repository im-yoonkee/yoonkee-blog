import {
  buildIpReport,
  collectClientContext,
  fetchIpBundle,
  maskIpText,
  probeWebRtc,
} from "./ip-intel-core.js";
import {
  copyIpCardImage,
  downloadIpCardImage,
  getScorePalette,
} from "./ip-card-export.js";

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const INLINE_FLAGS = {
  US: `<svg viewBox="0 0 24 17"><rect width="24" height="17" fill="#b22234"/><path d="M0 2.6h24M0 5.2h24M0 7.8h24M0 10.4h24M0 13h24M0 15.6h24" stroke="#fff" stroke-width="1.3"/><rect width="10.5" height="9.1" fill="#3c3b6e"/><g fill="#fff"><circle cx="2" cy="2" r=".7"/><circle cx="5.2" cy="2" r=".7"/><circle cx="8.4" cy="2" r=".7"/><circle cx="3.6" cy="4.5" r=".7"/><circle cx="6.8" cy="4.5" r=".7"/><circle cx="2" cy="7" r=".7"/><circle cx="5.2" cy="7" r=".7"/><circle cx="8.4" cy="7" r=".7"/></g></svg>`,
  CN: `<svg viewBox="0 0 24 17"><rect width="24" height="17" fill="#de2910"/><polygon points="4.5,2.2 5.3,4.7 7.9,4.7 5.8,6.2 6.6,8.7 4.5,7.1 2.4,8.7 3.2,6.2 1.1,4.7 3.7,4.7" fill="#ffde00"/><g fill="#ffde00"><circle cx="9.6" cy="2.2" r=".8"/><circle cx="11.2" cy="4" r=".8"/><circle cx="11.2" cy="6.5" r=".8"/><circle cx="9.6" cy="8.3" r=".8"/></g></svg>`,
  HK: `<svg viewBox="0 0 24 17"><rect width="24" height="17" fill="#de2910"/><circle cx="12" cy="8.5" r="4.2" fill="none" stroke="#fff" stroke-width="1.6" stroke-dasharray="3.2 2"/></svg>`,
  TW: `<svg viewBox="0 0 24 17"><rect width="24" height="17" fill="#fe0000"/><rect width="12" height="8.5" fill="#000095"/><circle cx="6" cy="4.25" r="2.2" fill="#fff"/></svg>`,
  JP: `<svg viewBox="0 0 24 17"><rect width="24" height="17" fill="#fff"/><circle cx="12" cy="8.5" r="4.6" fill="#bc002d"/></svg>`,
  KR: `<svg viewBox="0 0 24 17"><rect width="24" height="17" fill="#fff"/><circle cx="12" cy="8.5" r="4.2" fill="#cd2e3a"/><path d="M7.8 8.5a4.2 4.2 0 0 0 8.4 0 2.1 2.1 0 0 0-4.2 0 2.1 2.1 0 0 1-4.2 0z" fill="#0047a0"/></svg>`,
  SG: `<svg viewBox="0 0 24 17"><rect width="24" height="8.5" fill="#ef3340"/><rect y="8.5" width="24" height="8.5" fill="#fff"/><circle cx="5.6" cy="4.3" r="2.6" fill="#fff"/><circle cx="6.5" cy="4.3" r="2.3" fill="#ef3340"/></svg>`,
  GB: `<svg viewBox="0 0 24 17"><rect width="24" height="17" fill="#012169"/><path d="M0 0l24 17M24 0L0 17" stroke="#fff" stroke-width="3"/><path d="M0 0l24 17M24 0L0 17" stroke="#c8102e" stroke-width="1.4"/><path d="M12 0v17M0 8.5h24" stroke="#fff" stroke-width="4.8"/><path d="M12 0v17M0 8.5h24" stroke="#c8102e" stroke-width="2.8"/></svg>`,
  DE: `<svg viewBox="0 0 24 17"><rect width="24" height="5.7" fill="#000"/><rect y="5.7" width="24" height="5.7" fill="#dd0000"/><rect y="11.4" width="24" height="5.6" fill="#ffce00"/></svg>`,
  FR: `<svg viewBox="0 0 24 17"><rect width="8" height="17" fill="#002395"/><rect x="8" width="8" height="17" fill="#fff"/><rect x="16" width="8" height="17" fill="#ed2939"/></svg>`,
  NL: `<svg viewBox="0 0 24 17"><rect width="24" height="5.7" fill="#ae1c28"/><rect y="5.7" width="24" height="5.7" fill="#fff"/><rect y="11.4" width="24" height="5.6" fill="#21468b"/></svg>`,
  CA: `<svg viewBox="0 0 24 17"><rect width="6" height="17" fill="#d80621"/><rect x="6" width="12" height="17" fill="#fff"/><rect x="18" width="6" height="17" fill="#d80621"/><polygon points="12,4 13.8,8.5 12,8 12,12.5 11.4,12.5 11.4,8 10.2,8.5" fill="#d80621"/></svg>`,
  AU: `<svg viewBox="0 0 24 17"><rect width="24" height="17" fill="#00008b"/><path d="M0 0l12 8.5M12 0L0 8.5" stroke="#fff" stroke-width="2"/><path d="M6 0v8.5M0 4.25h12" stroke="#fff" stroke-width="2.6"/><path d="M6 0v8.5M0 4.25h12" stroke="#c8102e" stroke-width="1.4"/><circle cx="6" cy="13" r="1.4" fill="#fff"/><circle cx="18" cy="5" r="1" fill="#fff"/><circle cx="18" cy="12" r="1.1" fill="#fff"/></svg>`,
  RU: `<svg viewBox="0 0 24 17"><rect width="24" height="5.7" fill="#fff"/><rect y="5.7" width="24" height="5.7" fill="#0039a6"/><rect y="11.4" width="24" height="5.6" fill="#d52b1e"/></svg>`,
};

function flagBadge(code, w = 16) {
  const cc = String(code || "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return "";
  const h = Math.round((w * 17) / 24);
  if (INLINE_FLAGS[cc]) {
    const uri = `data:image/svg+xml,${encodeURIComponent(INLINE_FLAGS[cc].replace("<svg ", `<svg xmlns='http://www.w3.org/2000/svg' `))}`;
    return `<img class="ip-flag-svg" src="${uri}" width="${w}" height="${h}" alt="${cc}" />`;
  }
  return "";
}

function toneClass(tone) {
  if (tone === "green") return "ip-tone-green";
  if (tone === "amber") return "ip-tone-amber";
  if (tone === "red") return "ip-tone-red";
  return "";
}

function meterColor(score) {
  if (score >= 85) return "#0f766e";
  if (score >= 60) return "#d97706";
  return "#dc2626";
}

let activeController = null;

function mountIpPage() {
  const root = document.querySelector("[data-ip-app]");
  if (!root || root.dataset.ipMounted === "1") return;
  root.dataset.ipMounted = "1";

  if (activeController) activeController.abort();
  activeController = new AbortController();
  const { signal } = activeController;

  const siteDomain = root.dataset.siteDomain || "yoonkee.com";

  const dotEl = root.querySelector("[data-ip-dot]");
  const statusEl = root.querySelector("[data-ip-status]");
  const formEl = root.querySelector("[data-ip-form]");
  const inputEl = root.querySelector("[data-ip-input]");
  const selfBtn = root.querySelector("[data-ip-self]");
  const maskBtn = root.querySelector("[data-ip-mask]");
  const refreshBtn = root.querySelector("[data-ip-refresh]");

  const shareCardEl = root.querySelector("[data-share-card]");
  const downloadBtn = root.querySelector("[data-download-card]");
  const downloadLbl = root.querySelector("[data-download-label]");
  const copyCardBtn = root.querySelector("[data-copy-card]");
  const skinBtn = root.querySelector("[data-toggle-card-skin]");

  const tzBadgeEl = root.querySelector("[data-tz-badge]");
  const aiPanelEl = root.querySelector("[data-ai-panel]");
  const lensBody = root.querySelector("[data-lens-body]");
  const ipVerEl = root.querySelector("[data-ip-ver]");
  const routingBody = root.querySelector("[data-routing-body]");
  const puritySummaryEl = root.querySelector("[data-purity-summary]");
  const metricsBody = root.querySelector("[data-metrics-body]");

  const client = collectClientContext();
  // 默认以极具质感的星夜深靛票面开场，可随时一键翻转为晴昼白玉票面
  const state = {
    queryIp: new URLSearchParams(location.search).get("ip")?.trim() || "",
    masked: false,
    darkCard: true,
    lensTab: "narrative",
    report: null,
  };

  if (skinBtn) skinBtn.textContent = state.darkCard ? "晴昼卡面" : "星夜卡面";

  // 1. 渲染首屏左上的原创「天光票根标本卡」
  function renderShareCard() {
    const rep = state.report;
    if (!rep) return;

    shareCardEl.classList.toggle("is-day-card", !state.darkCard);
    const sp = getScorePalette(rep.totalScore, state.darkCard);
    shareCardEl.style.setProperty("--tc-accent", sp.accent);
    shareCardEl.style.setProperty("--tc-dot", sp.dot);

    const shownIp = maskIpText(rep.ip, state.masked);
    const locStr = [rep.countryNameZh, rep.regionCity].filter(Boolean).join(" · ") || rep.timezone;
    const traitStr = rep.tags.map((t) => t.text).join("  /  ");
    const today = new Date().toISOString().slice(0, 10);

    const ticks = 20;
    const lit = Math.round((Math.max(0, Math.min(100, rep.totalScore)) / 100) * ticks);
    const ticksHtml = Array.from({ length: ticks }, (_, i) => `<i class="${i < lit ? "is-lit" : ""}"></i>`).join("");

    const aiDotsHtml = rep.aiList
      .map((a) => {
        const c = a.status === "supported" ? sp.dot : a.status === "partial" ? "#f59e0b" : "#ef4444";
        const shortName = a.id === "chatgpt" ? "GPT" : a.name;
        return `<span><i style="background:${c}" aria-hidden="true"></i>${esc(shortName)}</span>`;
      })
      .join("");

    shareCardEl.innerHTML = `
      <div>
        <div class="ip-tc-top">
          <span class="ip-tc-brand"><i aria-hidden="true"></i>IP 信息卡</span>
          <span class="ip-tc-date">${today} · ${esc(rep.version)}</span>
        </div>

        <div class="ip-tc-hero">
          <div class="ip-tc-main">
            <div class="ip-tc-ip-line">
              <span class="ip-tc-ip">${esc(shownIp)}</span>
              <button type="button" class="ip-tc-copy" data-copy-ip>复制</button>
            </div>
            <div class="ip-tc-loc">
              ${flagBadge(rep.cc, 16)}
              <span>${esc(locStr)}</span>
            </div>
            <div class="ip-tc-traits">${esc(traitStr)}</div>
          </div>

          <div class="ip-tc-score">
            <strong class="ip-tc-score-num">${rep.totalScore}</strong>
            <span class="ip-tc-score-label">纯净度 · ${esc(sp.verdict)}</span>
            <span class="ip-tc-score-sub">${rep.fullCount}/4 项核查满分</span>
          </div>
        </div>
      </div>

      <div class="ip-tc-perf" aria-hidden="true"></div>

      <div>
        <div class="ip-tc-stub">
          <div>
            <span class="ip-tc-col-k">自治域归属</span>
            <strong class="ip-tc-col-v mono">${rep.asnNum ? `AS${rep.asnNum}` : "ASN"}</strong>
            <span class="ip-tc-col-s">${esc(rep.asName)}</span>
          </div>
          <div>
            <span class="ip-tc-col-k">路由与时区</span>
            <strong class="ip-tc-col-v">${esc(rep.l1Role.label)} · ${rep.isNative ? "原生" : "广播"}</strong>
            <span class="ip-tc-col-s">${esc(rep.timezone)}</span>
          </div>
          <div>
            <span class="ip-tc-col-k">AI 服务连通</span>
            <strong class="ip-tc-col-v">${rep.aiList.filter((a) => a.status === "supported").length} / ${rep.aiList.length} 平台可用</strong>
            <div class="ip-tc-ai-dots">${aiDotsHtml}</div>
          </div>
        </div>

        <div class="ip-tc-foot">
          <span>${esc(client.browser)} · ${esc(client.os)}</span>
          <span class="ip-tc-ticks" aria-hidden="true">${ticksHtml}</span>
          <span class="ip-tc-domain">${esc(siteDomain)}</span>
        </div>
      </div>
    `;

    downloadBtn.disabled = false;
    copyCardBtn.disabled = false;
  }

  // 2. 渲染右上「AI 服务地区准入」面板
  function renderAiPanel() {
    const rep = state.report;
    if (!rep) return;

    const tzDiffStr = rep.tzDiffHours === 0 ? "本地与出口时区一致" : `本地时差 ${Math.abs(rep.tzDiffHours)} 小时`;
    tzBadgeEl.textContent = tzDiffStr;

    const glyphs = { chatgpt: "OA", claude: "CL", gemini: "GM", grok: "GK" };
    aiPanelEl.innerHTML = `
      <ul class="ip-ai-list">
        ${rep.aiList
          .map((a) => {
            const tone = a.status === "supported" ? "is-green" : a.status === "partial" ? "is-amber" : "is-red";
            const g = glyphs[a.id] || a.name.slice(0, 2).toUpperCase();
            return `<li class="ip-ai-item">
              <span class="ip-ai-name">
                <span class="ip-ai-glyph" aria-hidden="true">${esc(g)}</span>
                <span>${esc(a.name)}</span>
              </span>
              <span class="ip-status-badge ${tone}">${esc(a.label)}</span>
            </li>`;
          })
          .join("")}
      </ul>
      <div class="ip-env-facts">
        <div class="ip-env-fact">
          <span>出口时区</span>
          <span>${esc(rep.timezone)}</span>
        </div>
        <div class="ip-env-fact">
          <span>本地时区</span>
          <span>${esc(client.localTz)}</span>
        </div>
        <div class="ip-env-fact">
          <span>WebRTC 探测</span>
          <span class="${rep.webrtcLeak ? "ip-tone-amber" : "ip-tone-green"}">${
            !rep.isSelf ? "仅本机适用" : rep.webrtcLeak ? "存在异网段候选" : "未见公网泄露"
          }</span>
        </div>
      </div>
    `;
  }

  // 3. 渲染中部通栏「网关视角暴露面」
  function renderLens() {
    const rep = state.report;
    if (!rep) return;
    const shownIp = maskIpText(rep.ip, state.masked);
    const accessDesc = rep.isDualIsp ? "家庭宽带" : rep.l2Role.kind === "hosting" ? "云或机房网段" : "专线/机构网络";
    const routeDesc = rep.isNative ? "原生 IP" : "广播 IP";
    const localFlag = client.localCc ? `${flagBadge(client.localCc, 14)} ` : "";
    const tzDiffStr = rep.tzDiffHours === 0 ? "与出口一致" : `与出口差 ${Math.abs(rep.tzDiffHours)} 小时`;
    const rtcPhrase = !rep.isSelf
      ? "指定外部地址查询"
      : rep.webrtcLeak
        ? `WebRTC 检出异网段候选 (${maskIpText(rep.rtcIps[0], state.masked)})`
        : "WebRTC 未见异网段暴露";

    if (state.lensTab === "narrative") {
      lensBody.innerHTML = `
        <p class="ip-narrative">
          在边缘网关看来，你正通过 <u class="ip-u u-edge">${flagBadge(rep.cc, 15)} ${esc(rep.countryNameZh)}的${esc(accessDesc)}（${esc(routeDesc)} · ${esc(shownIp)}）</u> 发起请求，路由归属
          <u class="ip-u u-db">${esc(rep.asName)}${rep.asnNum ? ` (AS${rep.asnNum})` : ""}</u>；客户端自报为
          <u class="ip-u u-ua">${esc(client.label)}</u>，${rep.tzDiffHours === 0 ? "本地时钟位于" : "但本地时钟停在"}
          <u class="ip-u u-ua">${localFlag}${esc(client.localTz)}（${esc(tzDiffStr)}）</u>，<u class="ip-u u-rtc">${esc(rtcPhrase)}</u>。
        </p>
        <div class="ip-source-key" aria-hidden="true">
          <span class="u-edge">边缘出口</span>
          <span class="u-db">RIR 与路由库</span>
          <span class="u-ua">浏览器脚本</span>
          <span class="u-rtc">本地探测</span>
        </div>
      `;
      return;
    }

    if (state.lensTab === "topo") {
      const coloStr = rep.edge?.colo ? ` · Cloudflare ${rep.edge.colo}` : "";
      lensBody.innerHTML = `
        <div class="ip-hops">
          <div class="ip-hop">
            <span class="ip-hop-step">01 · 本地终端</span>
            <strong>${esc(client.label)}</strong>
            <p>${esc(client.localTz)}（${esc(tzDiffStr)}）<br/>${esc(client.lang)} · ${esc(rtcPhrase)}</p>
          </div>
          <span class="ip-hop-arrow" aria-hidden="true">──▶</span>
          <div class="ip-hop">
            <span class="ip-hop-step">02 · 公网出口</span>
            <strong>${flagBadge(rep.cc, 15)} ${esc(shownIp)}</strong>
            <p>${rep.asnNum ? `AS${rep.asnNum} · ` : ""}${esc(rep.asName)}<br/>${esc(rep.countryNameZh)}${rep.regionCity ? ` · ${esc(rep.regionCity)}` : ""}${esc(coloStr)}</p>
          </div>
          <span class="ip-hop-arrow" aria-hidden="true">──▶</span>
          <div class="ip-hop">
            <span class="ip-hop-step">03 · 网关准入</span>
            <strong>纯净度 ${rep.totalScore} / 100</strong>
            <p>${rep.aiList.map((a) => `${esc(a.name)}: ${esc(a.label)}`).join(" · ")}</p>
          </div>
        </div>
      `;
      return;
    }

    const snapshot = {
      ip: shownIp,
      country: `${rep.cc} (${rep.countryNameZh})`,
      timezone: rep.timezone,
      localTimezone: client.localTz,
      timezoneDeltaHours: rep.tzDiffHours,
      client: client.label,
      asn: rep.asnNum ? `AS${rep.asnNum} ${rep.asName}` : rep.asName,
      whoisOrg: rep.layer2Org,
      cidr: rep.layer2Cidr,
      rdns: maskIpText(rep.rdns, state.masked) || null,
      score: rep.totalScore,
      ai: Object.fromEntries(rep.aiList.map((a) => [a.id, a.status])),
    };
    lensBody.innerHTML = `
      <div class="ip-raw-wrap">
        <button type="button" class="ip-raw-copy" data-copy-json>复制 JSON</button>
        <pre class="ip-raw-pre">${esc(JSON.stringify(snapshot, null, 2))}</pre>
      </div>
    `;
  }

  // 4. 渲染底部双栏平级卡片
  function renderBottomPanels() {
    const rep = state.report;
    if (!rep) return;

    ipVerEl.textContent = rep.version;
    puritySummaryEl.textContent = `${rep.fullCount}/4 维度满分`;
    const shownRdns = maskIpText(rep.rdns, state.masked);
    const shareLabels = ["<20 台", "20+", "100+", "1000+", "10000+"];

    routingBody.innerHTML = `
      <dl class="ip-dl">
        <div class="ip-dl-row">
          <dt>一层 ASN</dt>
          <dd>
            <span class="ip-dl-main">${rep.asnNum ? `AS${rep.asnNum} · ` : ""}${esc(rep.asName)}</span>
            <span class="${toneClass(rep.l1Role.tone)}">${esc(rep.l1Role.label)}</span>
          </dd>
        </div>
        <div class="ip-dl-row">
          <dt>二层网段</dt>
          <dd>
            <span class="ip-dl-main">${esc(rep.layer2Org)}${rep.layer2Cidr ? ` (${esc(rep.layer2Cidr)})` : ""}</span>
            <span class="${toneClass(rep.l2Role.tone)}">${esc(rep.l2Role.label)}</span>
          </dd>
        </div>
        <div class="ip-dl-row">
          <dt>网段注册地</dt>
          <dd>
            <span class="ip-dl-main">${flagBadge(rep.netCountry, 14)} ${esc(rep.netCountryZh)} (${esc(rep.netCountry || "-")})</span>
            <span class="${rep.netConsistent ? "ip-tone-green" : "ip-tone-amber"}">${rep.netConsistent ? "与定位一致" : "跨区广播段"}</span>
          </dd>
        </div>
        <div class="ip-dl-row">
          <dt>ASN 注册地</dt>
          <dd>
            <span class="ip-dl-main">${flagBadge(rep.asnCountry, 14)} ${esc(rep.asnCountryZh)} (${esc(rep.asnCountry || "-")})</span>
            <span class="${rep.asnConsistent ? "ip-tone-green" : "ip-tone-amber"}">${rep.asnConsistent ? "与定位一致" : "跨国宣告"}</span>
          </dd>
        </div>
        <div class="ip-dl-row">
          <dt>rDNS</dt>
          <dd>
            <span class="ip-dl-main mono">${esc(shownRdns || "未配置 PTR")}</span>
            <span class="${toneClass(rep.rdnsBadge.tone)}">${esc(rep.rdnsBadge.text)}</span>
          </dd>
        </div>
        <div class="ip-dl-row">
          <dt>网段历史</dt>
          <dd><span class="ip-dl-main">${esc(rep.historyText)}</span></dd>
        </div>
        <div class="ip-dl-row">
          <dt>网络规模</dt>
          <dd>
            <span class="ip-dl-main">${esc(rep.scaleType)}</span>
            ${
              rep.asnNum
                ? `<a class="ip-ext" href="https://bgp.he.net/AS${rep.asnNum}" target="_blank" rel="noopener noreferrer">AS${rep.asnNum} 档案 ↗\uFE0E</a>`
                : ""
            }
          </dd>
        </div>
      </dl>
    `;

    metricsBody.innerHTML = `
      <div class="ip-bars">
        ${rep.dims
          .map((d) => {
            const c = meterColor(d.score);
            return `<div>
              <div class="ip-bar-head">
                <span>${esc(d.name)}</span>
                <strong style="color:${c}">${d.score}</strong>
              </div>
              <div class="ip-bar-track">
                <div class="ip-bar-fill" style="width:${d.score}%;background:${c}"></div>
              </div>
              <div class="ip-bar-sub">${esc(d.note)}</div>
            </div>`;
          })
          .join("")}
      </div>

      <div class="ip-ratio-split">
        <div>
          <div class="ip-bar-head">
            <span>ASN 人机流量倾向</span>
            <strong class="${rep.humanPct >= 70 ? "ip-tone-green" : "ip-tone-amber"}">人 ${rep.humanPct}% · 机 ${rep.botPct}%</strong>
          </div>
          <div class="ip-dual-track">
            <span style="width:${rep.humanPct}%;background:#0f766e"></span>
            <span style="width:${rep.botPct}%;background:#94a3b8"></span>
          </div>
        </div>

        <div>
          <div class="ip-bar-head">
            <span>同段共用设备估算</span>
            <strong class="${rep.shareIdx <= 1 ? "ip-tone-green" : "ip-tone-amber"}">${shareLabels[rep.shareIdx]}</strong>
          </div>
          <div class="ip-scale-5">
            ${shareLabels.map((lb, idx) => `<span class="${idx === rep.shareIdx ? `is-on${rep.shareIdx >= 2 ? " is-warn" : ""}` : ""}">${lb}</span>`).join("")}
          </div>
        </div>
      </div>
    `;
  }

  function renderAll() {
    renderShareCard();
    renderAiPanel();
    renderLens();
    renderBottomPanels();
  }

  async function runCheck(targetIp = "") {
    state.queryIp = targetIp.trim();
    if (inputEl) inputEl.value = state.queryIp;
    if (selfBtn) selfBtn.hidden = !state.queryIp;
    dotEl?.classList.add("is-busy");
    if (statusEl) statusEl.textContent = state.queryIp ? `正在查询 ${state.queryIp} …` : "正在检测当前网络出口…";

    const url = new URL(location.href);
    if (state.queryIp) url.searchParams.set("ip", state.queryIp);
    else url.searchParams.delete("ip");
    history.replaceState(null, "", url);

    try {
      const [bundle, rtc] = await Promise.all([
        fetchIpBundle(state.queryIp),
        !state.queryIp ? probeWebRtc() : Promise.resolve({ supported: false, ips: [] }),
      ]);
      if (signal.aborted) return;
      state.report = buildIpReport(bundle, client, rtc);
      dotEl?.classList.remove("is-busy");
      const label = state.report.isSelf ? "当前出口" : `查询地址 ${maskIpText(state.report.ip, state.masked)}`;
      if (statusEl) statusEl.textContent = `${label} · 耗时 ${state.report.elapsedMs}ms · 数据源自 ipforai.cc 与 RIR`;
      renderAll();
    } catch (err) {
      if (signal.aborted) return;
      dotEl?.classList.remove("is-busy");
      if (statusEl) statusEl.textContent = `检测失败：${err?.message || err}`;
    }
  }

  formEl?.addEventListener("submit", (e) => {
    e.preventDefault();
    runCheck(inputEl?.value || "");
  }, { signal });

  selfBtn?.addEventListener("click", () => runCheck(""), { signal });
  refreshBtn?.addEventListener("click", () => runCheck(state.queryIp), { signal });

  maskBtn?.addEventListener("click", () => {
    state.masked = !state.masked;
    maskBtn.setAttribute("aria-pressed", String(state.masked));
    maskBtn.textContent = state.masked ? "显示" : "打码";
    renderAll();
  }, { signal });

  skinBtn?.addEventListener("click", () => {
    state.darkCard = !state.darkCard;
    skinBtn.textContent = state.darkCard ? "晴昼卡面" : "星夜卡面";
    renderShareCard();
  }, { signal });

  downloadBtn?.addEventListener("click", async () => {
    if (!state.report) return;
    downloadLbl.textContent = "正在生成…";
    try {
      await downloadIpCardImage(state.report, client, {
        masked: state.masked,
        darkCard: state.darkCard,
        siteDomain,
      });
      downloadLbl.textContent = "已下载 PNG ✓";
    } catch {
      downloadLbl.textContent = "下载失败";
    }
    setTimeout(() => { downloadLbl.textContent = "下载 PNG 信息卡"; }, 1800);
  }, { signal });

  copyCardBtn?.addEventListener("click", async () => {
    if (!state.report) return;
    copyCardBtn.textContent = "复制中…";
    try {
      await copyIpCardImage(state.report, client, {
        masked: state.masked,
        darkCard: state.darkCard,
        siteDomain,
      });
      copyCardBtn.textContent = "已复制图片 ✓";
    } catch {
      copyCardBtn.textContent = "请点左侧下载";
    }
    setTimeout(() => { copyCardBtn.textContent = "复制图片"; }, 1800);
  }, { signal });

  root.querySelectorAll("[data-view-tab]").forEach((tab) => {
    tab.addEventListener("click", () => {
      state.lensTab = tab.dataset.viewTab;
      root.querySelectorAll("[data-view-tab]").forEach((b) => {
        const on = b === tab;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-selected", String(on));
      });
      renderLens();
    }, { signal });
  });

  root.addEventListener("click", async (e) => {
    const copyIpBtn = e.target.closest("[data-copy-ip]");
    if (copyIpBtn && state.report) {
      await navigator.clipboard?.writeText(state.report.ip);
      copyIpBtn.textContent = "已复制";
      setTimeout(() => { copyIpBtn.textContent = "复制"; }, 1500);
      return;
    }
    const copyJsonBtn = e.target.closest("[data-copy-json]");
    if (copyJsonBtn && state.report) {
      const pre = lensBody.querySelector("pre")?.textContent || "";
      await navigator.clipboard?.writeText(pre);
      copyJsonBtn.textContent = "已复制";
      setTimeout(() => { copyJsonBtn.textContent = "复制 JSON"; }, 1500);
    }
  }, { signal });

  runCheck(state.queryIp);
}

document.addEventListener("astro:page-load", mountIpPage);
if (document.readyState !== "loading") mountIpPage();
else document.addEventListener("DOMContentLoaded", mountIpPage, { once: true });
