import { renderCardHtml, setupUnfurl } from "./unfurl.js";
import { renderMermaidBlocks } from "./mermaid-runtime.js";
import { shouldTranscodeAudio, transcodeAudioToMp3 } from "./audio-transcode.js";
import {
  CATEGORY_MAP,
  PROJ_CATEGORY_MAP,
  POSTER_PALETTES,
  REPO_OWNER,
  TOKEN_KEY,
  GitHubStore,
  LocalDevServerStore,
  LocalFolderStore,
  buildEntryFromRaw,
  esc,
  measureVideoDuration,
  probeLocalDevServer,
  recoverExistingToken,
  renderMarkdownPreview,
  serializeMarkdownDoc,
  slugifyInput,
  todayIso,
} from "./admin-core.js";

const SECTION_NAMES = {
  posts: "文章",
  projects: "项目展示",
  tools: "工具箱",
  music: "背景音乐",
  about: "关于页面",
  media: "媒体与视频",
  settings: "站点设置",
};

function getByPath(obj, dot) {
  return dot.split(".").reduce((a, k) => (a == null ? "" : a[k]), obj) ?? "";
}
function setByPath(obj, dot, val) {
  const parts = dot.split(".");
  const last = parts.pop();
  let cur = obj;
  for (const p of parts) {
    if (typeof cur[p] !== "object" || cur[p] === null) cur[p] = {};
    cur = cur[p];
  }
  cur[last] = val;
}
function mergeDefaults(target, defaults) {
  if (!defaults || typeof defaults !== "object") return target;
  const out = Array.isArray(defaults) ? (Array.isArray(target) ? target : [...defaults]) : { ...(target || {}) };
  if (!Array.isArray(defaults)) {
    for (const [k, v] of Object.entries(defaults)) {
      if (out[k] === undefined) out[k] = JSON.parse(JSON.stringify(v));
      else if (v && typeof v === "object" && !Array.isArray(v)) out[k] = mergeDefaults(out[k], v);
    }
  }
  return out;
}

function bootNotionAdmin() {
  const controller = new AbortController();
  const { signal } = controller;

  const savedTheme = localStorage.getItem("yoonkee.notion.theme") || "light";
  document.documentElement.dataset.theme = savedTheme;

  const unfurlCache = new Map();
  try {
    Object.entries(JSON.parse(document.getElementById("studio-unfurl-seed")?.textContent || "{}")).forEach(([k, v]) =>
      unfurlCache.set(k, v),
    );
  } catch {}
  let seedBundle = { docs: [], projects: [], links: [], site: {} };
  try {
    seedBundle = JSON.parse(document.getElementById("studio-local-seed")?.textContent || "{}");
  } catch {}

  const localBlobMap = new Map();
  let savedUi = {};
  try { savedUi = JSON.parse(sessionStorage.getItem("yoonkee.notion.ui") || "{}"); } catch {}

  const state = {
    store: null,
    section: SECTION_NAMES[savedUi.section] ? savedUi.section : "posts",
    subTab: savedUi.subTab || "all",
    search: "",
    openDocId: savedUi.openDocId || null, // 打开单篇 Markdown 文档时非空
    openProjIdx: typeof savedUi.openProjIdx === "number" ? savedUi.openProjIdx : null, // 打开单个项目详情页时非空
    projCatsOpen: false,
    splitPreview: false,
    docs: [],
    projects: [],
    projectsSha: null,
    projectsDirty: false,
    tools: [],
    toolsSha: null,
    toolsDirty: false,
    music: [],
    musicSha: null,
    musicDirty: false,
    siteConfig: {},
    siteSha: null,
    siteDirty: false,
    media: [],
    saving: false,
    autoCompressAudio: localStorage.getItem("yoonkee.notion.compress_audio") !== "0",
    pendingUploadHandler: null,
  };

  const $ = (s) => document.querySelector(s);
  const appEl = $("[data-app]");
  const canvas = $("[data-canvas]");
  const authGate = $("[data-auth-gate]");
  const toastEl = $("[data-toast]");
  const toastText = $("[data-toast-text]");
  const upCard = $("[data-up-card]");
  const upTitle = $("[data-up-title]");
  const upPct = $("[data-up-pct]");
  const upFill = $("[data-up-fill]");
  const upSub = $("[data-up-sub]");
  const upCancelBtn = $("[data-up-cancel]");
  let activeUploadCtl = null;
  const crumbRoot = $("[data-crumb-root]");
  const crumbSep = $("[data-crumb-sep]");
  const crumbLeaf = $("[data-crumb-leaf]");
  const syncLabel = $("[data-sync-label]");
  const splitBtn = $("[data-toggle-split]");
  const deleteBtn = $("[data-delete-btn]");
  const saveBtn = $("[data-save-btn]");
  const expandBtn = $("[data-expand-sidebar]");
  const pickImg = $("[data-pick-image]");
  const pickVid = $("[data-pick-video]");
  const pickAud = $("[data-pick-audio]");
  let previewAudio = null;

  let toastTimer = 0;
  function toast(msg, tone = "ok", ms = 2800) {
    toastEl.dataset.tone = tone;
    toastText.textContent = msg;
    toastEl.classList.add("is-visible");
    clearTimeout(toastTimer);
    if (ms > 0) toastTimer = setTimeout(() => toastEl.classList.remove("is-visible"), ms);
  }

  function fmtBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  }

  function showUploadProgress(title, ratio, subText) {
    if (!upCard) return;
    const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
    upCard.hidden = false;
    upTitle.textContent = title;
    upPct.textContent = `${pct}%`;
    upFill.style.width = `${pct}%`;
    upSub.textContent = subText;
  }

  function hideUploadProgress() {
    if (upCard) upCard.hidden = true;
    activeUploadCtl = null;
  }

  upCancelBtn?.addEventListener("click", () => {
    activeUploadCtl?.abort();
  }, { signal });

  function resolveAssetUrl(src) {
    if (!src) return "";
    if (localBlobMap.has(src)) return localBlobMap.get(src);
    return state.media.find((m) => m.publicUrl === src)?.previewUrl || src;
  }

  function resolveInternal(rawUrl) {
    const clean = rawUrl.replace(/^https?:\/\/[^/]+/i, "").replace(/\/$/, "");
    const m = /^\/(posts|notes)\/([a-z0-9-]+)$/i.exec(clean);
    if (!m) return null;
    const hit = state.docs.find((d) => d.kind === m[1] && d.slug === m[2]);
    if (!hit) return null;
    return {
      url: clean,
      badge: m[1] === "posts" ? `${CATEGORY_MAP[hit.meta.category] || "文章"} · 站内文章` : `短想法 · ${hit.meta.date}`,
      title: hit.meta.title || hit.slug,
      description: hit.meta.description || hit.body.slice(0, 90),
    };
  }

  function updateSidebarCounts() {
    const setC = (k, n) => { const el = $(`[data-cnt="${k}"]`); if (el) el.textContent = String(n); };
    setC("posts", state.docs.filter((d) => d.kind === "posts").length);
    setC("projects", state.projects.length);
    setC("tools", state.tools.length);
    setC("music", state.music.length);
    setC("media", state.media.length);
    document.querySelectorAll("[data-nav]").forEach((b) => b.classList.toggle("is-active", b.dataset.nav === state.section));
  }

  function syncTopbar() {
    crumbRoot.textContent = SECTION_NAMES[state.section] || "工作区";
    const doc = state.openDocId ? state.docs.find((d) => d.id === state.openDocId) : null;
    const proj = state.openProjIdx != null ? state.projects[state.openProjIdx] : null;

    if (doc) {
      crumbSep.hidden = false;
      crumbLeaf.hidden = false;
      crumbLeaf.textContent = doc.meta.title || doc.slug || "未命名";
      syncLabel.textContent = doc.isNew ? "未发布草稿" : doc.dirty ? "未保存修改" : "已同步";
      splitBtn.hidden = false;
      splitBtn.classList.toggle("is-active", state.splitPreview);
      deleteBtn.hidden = doc.kind === "pages";
      saveBtn.hidden = false;
      saveBtn.textContent = state.saving ? "保存中…" : doc.meta.draft ? "保存草稿" : "保存发布";
      saveBtn.disabled = state.saving;
    } else if (proj) {
      crumbSep.hidden = false;
      crumbLeaf.hidden = false;
      crumbLeaf.textContent = proj.name || "新项目";
      syncLabel.textContent = state.projectsDirty || state.siteDirty ? "未保存修改" : "已同步";
      splitBtn.hidden = true;
      deleteBtn.hidden = false;
      saveBtn.hidden = false;
      saveBtn.textContent = state.saving ? "保存中…" : "保存项目";
      saveBtn.disabled = state.saving;
    } else if (state.section === "settings") {
      crumbSep.hidden = true;
      crumbLeaf.hidden = true;
      syncLabel.textContent = state.siteDirty ? "未保存修改" : "已同步";
      splitBtn.hidden = true;
      deleteBtn.hidden = true;
      saveBtn.hidden = false;
      saveBtn.textContent = state.saving ? "保存中…" : "保存设置";
      saveBtn.disabled = state.saving;
    } else {
      const hasProjDirty = state.section === "projects" && state.projectsDirty;
      const hasToolsDirty = state.section === "tools" && state.toolsDirty;
      const hasMusicDirty = state.section === "music" && state.musicDirty;
      const hasDirty = hasProjDirty || hasToolsDirty || hasMusicDirty || state.siteDirty;
      crumbSep.hidden = true;
      crumbLeaf.hidden = true;
      syncLabel.textContent = hasDirty ? "未保存修改" : "已同步";
      splitBtn.hidden = true;
      deleteBtn.hidden = true;
      saveBtn.hidden = !hasDirty;
      saveBtn.textContent = state.saving ? "保存中…" : hasProjDirty && !state.siteDirty ? "保存排序" : "保存更改";
      saveBtn.disabled = state.saving;
    }
  }

  function catLabel(id) {
    return getByPath(state.siteConfig, `categories.${id}.label`) || CATEGORY_MAP[id] || id;
  }

  function ensureProjectCategories() {
    if (!Array.isArray(state.siteConfig.projectCategories) || !state.siteConfig.projectCategories.length) {
      state.siteConfig.projectCategories = [
        { id: "video", label: "视频演示" },
        { id: "web", label: "Web" },
        { id: "agent", label: "AI-Agent" },
        { id: "tool", label: "工具" },
      ];
    }
    return state.siteConfig.projectCategories;
  }

  function projCatLabel(id) {
    const hit = ensureProjectCategories().find((c) => c.id === id);
    return hit?.label || PROJ_CATEGORY_MAP[id] || id;
  }

  function ensureNavItems() {
    if (!Array.isArray(state.siteConfig.nav) || !state.siteConfig.nav.length) {
      state.siteConfig.nav = [
        { href: "/", label: "首页" },
        { href: "/projects", label: "项目" },
        { href: "/posts", label: "文章" },
        { href: "/tools", label: "工具" },
        { href: "/about", label: "关于" },
      ];
    }
    return state.siteConfig.nav;
  }

  function renderProjectCategoriesTable() {
    const cats = ensureProjectCategories();
    return `<table class="n-table">
      <thead>
        <tr>
          <th style="width:180px">分类显示名称</th>
          <th>分类英文标识 ID（用于筛选匹配）</th>
          <th style="width:74px">排序</th>
          <th style="width:42px"></th>
        </tr>
      </thead>
      <tbody>
        ${cats
          .map(
            (c, idx) => `<tr>
              <td><input type="text" class="n-inline-input" data-pcat="${idx}:label" value="${esc(c.label || "")}" placeholder="如 Web、AI-Agent…" /></td>
              <td><input type="text" class="n-inline-input" style="font-family:var(--mono)" data-pcat="${idx}:id" value="${esc(c.id || "")}" placeholder="如 web、agent…" /></td>
              <td>
                <button type="button" class="n-icon-btn" style="display:inline-grid;width:22px;height:22px" data-move-pcat="${idx}:-1" title="上移">↑</button>
                <button type="button" class="n-icon-btn" style="display:inline-grid;width:22px;height:22px" data-move-pcat="${idx}:1" title="下移">↓</button>
              </td>
              <td><button type="button" class="n-ghost-btn is-danger" style="padding:0 6px;height:24px" data-rm-pcat="${idx}" title="删除分类">×</button></td>
            </tr>`,
          )
          .join("")}
      </tbody>
    </table>`;
  }

  // ──── 主画布视图路由渲染 ────
  function renderCanvas() {
    try {
      sessionStorage.setItem(
        "yoonkee.notion.ui",
        JSON.stringify({ section: state.section, subTab: state.subTab, openDocId: state.openDocId, openProjIdx: state.openProjIdx }),
      );
    } catch {}
    updateSidebarCounts();
    syncTopbar();

    if (state.openDocId) {
      const doc = state.docs.find((d) => d.id === state.openDocId);
      if (doc) { renderDocEditor(doc); return; }
      state.openDocId = null;
    }
    if (state.openProjIdx != null) {
      const proj = state.projects[state.openProjIdx];
      if (proj) { renderProjectPage(proj, state.openProjIdx); return; }
      state.openProjIdx = null;
    }

    if (state.section === "posts" || state.section === "pages") {
      renderDocsDatabase();
    } else if (state.section === "projects") {
      renderProjectsDatabase();
    } else if (state.section === "tools") {
      renderToolsDatabase();
    } else if (state.section === "music") {
      renderMusicDatabase();
    } else if (state.section === "media") {
      renderMediaDatabase();
    } else if (state.section === "settings") {
      renderSettingsPage();
    }
  }

  // 1. Notion Database 表格视图：文章 / 短想法 / 关于与近况
  function renderDocsDatabase() {
    const sec = state.section;
    const isPosts = sec === "posts";
    const q = state.search.trim().toLowerCase();
    let rows = state.docs.filter((d) => d.kind === sec);
    if (isPosts && state.subTab !== "all") {
      rows = state.subTab === "draft" ? rows.filter((d) => d.meta.draft) : rows.filter((d) => d.meta.category === state.subTab);
    }
    if (q) rows = rows.filter((d) => `${d.slug} ${d.meta.title} ${d.body}`.toLowerCase().includes(q));
    rows.sort((a, b) => String(b.meta.date || "").localeCompare(String(a.meta.date || "")));

    const tabsHtml = isPosts
      ? `<div class="n-db-tabs">
          ${[
            ["all", "全部"],
            ["notes", catLabel("notes")],
            ["agent", catLabel("agent")],
            ["tools", catLabel("tools")],
            ["project", catLabel("project")],
            ["draft", "草稿"],
          ]
            .map(([id, label]) => `<button type="button" class="n-db-tab${state.subTab === id ? " is-active" : ""}" data-subtab="${id}">${esc(label)}</button>`)
            .join("")}
        </div>`
      : `<div class="n-db-tabs"><span class="n-db-tab is-active">全部条目 (${rows.length})</span></div>`;

    const postsTitle = getByPath(state.siteConfig, "pages.posts.title") || "文章";
    const postsLead = getByPath(state.siteConfig, "pages.posts.lead");

    canvas.innerHTML = `<div class="n-page-wrap">
      <div class="n-db-header">
        ${
          isPosts
            ? `<div class="n-db-head-copy">
                <input type="text" class="n-db-title-input" data-sf="pages.posts.title" value="${esc(postsTitle)}" placeholder="文章页大标题…" title="点击直接修改 /posts 页面大标题" />
                <textarea rows="1" class="n-db-lead-input" data-sf="pages.posts.lead" placeholder="点击编辑 /posts 页面顶部副标题导语（留空则不显示）…">${esc(postsLead)}</textarea>
              </div>
              <button type="button" class="n-primary-btn" style="margin-top:6px;flex:none" data-create-doc="posts">新建文章</button>`
            : `<h1 class="n-db-title">${SECTION_NAMES[sec]}</h1>`
        }
      </div>
      <div class="n-db-bar">
        ${tabsHtml}
        <input type="search" class="n-db-search" placeholder="搜索…" value="${esc(state.search)}" data-db-search />
      </div>
      <table class="n-table">
        <thead>
          <tr>
            <th>标题</th>
            ${isPosts ? "<th style='width:120px'>分类</th>" : ""}
            <th style="width:120px">日期</th>
            <th style="width:90px">状态</th>
          </tr>
        </thead>
        <tbody>
          ${
            rows.length
              ? rows
                  .map((d) => {
                    const t = d.meta.title || d.slug;
                    return `<tr class="n-row-click" data-open-doc="${esc(d.id)}">
                      <td>
                        <div class="n-cell-title">
                          <span>${esc(t)}</span>
                          ${d.meta.description ? `<span class="n-cell-sub">— ${esc(d.meta.description)}</span>` : ""}
                        </div>
                      </td>
                      ${isPosts ? `<td><span class="n-tag">${esc(catLabel(d.meta.category))}</span></td>` : ""}
                      <td style="color:var(--n-muted);font-variant-numeric:tabular-nums">${esc(d.meta.date || "")}</td>
                      <td>${d.meta.draft ? '<span class="n-tag is-amber">草稿</span>' : '<span class="n-tag is-blue">已发布</span>'}</td>
                    </tr>`;
                  })
                  .join("")
              : `<tr><td colspan="4" style="color:var(--n-faint);padding:28px 10px">暂无条目</td></tr>`
          }
        </tbody>
      </table>
    </div>`;
    canvas.querySelectorAll(".n-db-lead-input").forEach((el) => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    });
  }

  // 2. Notion 单页无框文档编辑页（文章 / 短想法 / 页面）
  function renderDocEditor(doc) {
    const isPost = doc.kind === "posts";
    const isNote = doc.kind === "notes";
    const isPage = doc.kind === "pages";
    const prefix = isPost ? "/posts/" : isNote ? "/notes/" : "/";

    canvas.innerHTML = `<div class="n-doc-wrap${state.splitPreview ? " is-split" : ""}">
      <textarea rows="1" class="n-doc-title" data-doc-title placeholder="${isNote ? "无标题短想法（可选填标题）" : "无标题"}">${esc(doc.meta.title)}</textarea>

      <div class="n-props">
        <div class="n-prop-row">
          <div class="n-prop-key">日期</div>
          <div class="n-prop-val"><input type="date" data-doc-date value="${esc(isPage ? doc.meta.updated : doc.meta.date)}" /></div>
        </div>
        ${
          isPost
            ? `<div class="n-prop-row">
                <div class="n-prop-key">分类</div>
                <div class="n-prop-val">
                  <select data-doc-cat>
                    <option value="notes"${doc.meta.category === "notes" ? " selected" : ""}>${esc(catLabel("notes"))}</option>
                    <option value="agent"${doc.meta.category === "agent" ? " selected" : ""}>${esc(catLabel("agent"))}</option>
                    <option value="tools"${doc.meta.category === "tools" ? " selected" : ""}>${esc(catLabel("tools"))}</option>
                    <option value="project"${doc.meta.category === "project" ? " selected" : ""}>${esc(catLabel("project"))}</option>
                  </select>
                </div>
              </div>
              <div class="n-prop-row">
                <div class="n-prop-key">标签</div>
                <div class="n-prop-val">
                  <input type="text" data-doc-tags value="${esc((doc.meta.tags || []).join(", "))}" placeholder="用逗号分隔，如 TypeScript, Agent" />
                </div>
              </div>`
            : ""
        }
        ${
          !isNote
            ? `<div class="n-prop-row">
                <div class="n-prop-key">摘要</div>
                <div class="n-prop-val"><input type="text" data-doc-desc value="${esc(doc.meta.description)}" placeholder="用于列表与搜索的一句话摘要…" /></div>
              </div>`
            : ""
        }
        <div class="n-prop-row">
          <div class="n-prop-key">路径别名</div>
          <div class="n-prop-val" style="font-family:var(--mono);font-size:12.5px">
            <span style="color:var(--n-faint)">${prefix}</span>
            <input type="text" data-doc-slug value="${esc(doc.slug)}" ${!doc.isNew || isPage ? "readonly" : ""} style="font-family:var(--mono)" />
          </div>
        </div>
        ${
          !isPage
            ? `<div class="n-prop-row">
                <div class="n-prop-key">草稿状态</div>
                <div class="n-prop-val">
                  <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer">
                    <input type="checkbox" data-doc-draft ${doc.meta.draft ? "checked" : ""} />
                    <span style="color:var(--n-muted);font-size:13px">勾选后仅存为草稿，不公开显示</span>
                  </label>
                </div>
              </div>`
            : ""
        }
      </div>

      <div class="n-format-strip">
        <button type="button" class="n-fmt-btn" data-fmt="h2" title="二级标题">H2</button>
        <button type="button" class="n-fmt-btn" data-fmt="h3" title="三级标题">H3</button>
        <button type="button" class="n-fmt-btn" data-fmt="bold" title="粗体"><strong>B</strong></button>
        <button type="button" class="n-fmt-btn" data-fmt="italic" title="斜体"><em>I</em></button>
        <button type="button" class="n-fmt-btn" data-fmt="strike" title="删除线"><s>S</s></button>
        <button type="button" class="n-fmt-btn" data-fmt="mark" title="荧光高亮">高亮</button>
        <button type="button" class="n-fmt-btn" data-fmt="code" title="行内代码">代码</button>
        <button type="button" class="n-fmt-btn" data-fmt="codeblock" title="代码块（支持 title / ln / 高亮行）">代码块</button>
        <button type="button" class="n-fmt-btn" data-fmt="table" title="插入 GFM 表格">表格</button>
        <button type="button" class="n-fmt-btn" data-fmt="task" title="插入任务清单">清单</button>
        <button type="button" class="n-fmt-btn" data-fmt="quote" title="引用块">引用</button>
        <button type="button" class="n-fmt-btn" data-fmt="alert" title="插入 GitHub Alert 提示框">提示框</button>
        <button type="button" class="n-fmt-btn" data-fmt="details" title="插入可折叠详情块">折叠</button>
        <button type="button" class="n-fmt-btn" data-fmt="math" title="插入 LaTeX 数学公式">公式</button>
        <button type="button" class="n-fmt-btn" data-fmt="mermaid" title="插入 Mermaid 流程图">图表</button>
        <button type="button" class="n-fmt-btn" data-fmt="footnote" title="插入脚注">脚注</button>
        <button type="button" class="n-fmt-btn" data-fmt="hr" title="插入分割线">分割线</button>
        <button type="button" class="n-fmt-btn" data-fmt="image" title="上传并插入图片">插入图片</button>
        <span style="margin-left:auto;font-size:12px;color:var(--n-faint)">支持 GFM 表格、公式、Mermaid、Alerts、单行链接卡片与粘贴截图</span>
      </div>

      <div class="n-editor-grid${state.splitPreview ? " is-split" : ""}">
        <textarea class="n-body-area" data-doc-body placeholder="输入正文内容…">${esc(doc.body)}</textarea>
        ${state.splitPreview ? `<div class="n-preview-pane prose" data-doc-preview></div>` : ""}
      </div>
    </div>`;

    const area = canvas.querySelector("[data-doc-body]");
    const titleArea = canvas.querySelector("[data-doc-title]");
    if (titleArea) {
      titleArea.style.height = "auto";
      titleArea.style.height = `${titleArea.scrollHeight}px`;
    }
    const autoGrow = () => {
      if (!area) return;
      area.style.height = "auto";
      area.style.height = `${Math.max(420, area.scrollHeight)}px`;
    };
    autoGrow();
    if (state.splitPreview) refreshDocPreview(doc);
  }

  let mermaidPreviewTimer = 0;
  function refreshDocPreview(doc) {
    const box = canvas.querySelector("[data-doc-preview]");
    if (!box) return;
    box.innerHTML = renderMarkdownPreview(doc.body, { resolveAssetUrl, resolveInternal, unfurlCache });
    setupUnfurl(signal);

    // 绑定预览区代码块与 Mermaid 块一键复制按钮
    box.querySelectorAll(".copy").forEach((btn) => {
      if (btn.dataset.bound) return;
      btn.dataset.bound = "1";
      btn.addEventListener("click", async () => {
        const direct = btn.dataset.copyText;
        const pre = btn.closest(".codeblock, .mermaid-block")?.querySelector("pre");
        const text = direct || pre?.innerText || "";
        if (!text) return;
        try {
          await navigator.clipboard.writeText(text);
          btn.classList.add("is-done");
          window.setTimeout(() => btn.classList.remove("is-done"), 1500);
        } catch {}
      }, { signal });
    });

    // 若正文包含 Mermaid 图表，防抖按需渲染为矢量 SVG（不影响普通文字打字帧率）
    clearTimeout(mermaidPreviewTimer);
    if (box.querySelector("[data-mermaid]")) {
      mermaidPreviewTimer = window.setTimeout(() => {
        void renderMermaidBlocks(box, { signal });
      }, 180);
    }
  }

  // 3. Notion Database 表格视图：项目展示
  function renderProjectsDatabase() {
    const q = state.search.trim().toLowerCase();
    const pCats = ensureProjectCategories();
    const rows = state.projects
      .map((p, idx) => ({ p, idx }))
      .filter(({ p }) => state.subTab === "all" || p.category === state.subTab)
      .filter(({ p }) => !q || `${p.name} ${p.summary} ${p.description}`.toLowerCase().includes(q));
    const projTitle = getByPath(state.siteConfig, "pages.projects.title") || "项目";
    const projLead = getByPath(state.siteConfig, "pages.projects.lead");

    canvas.innerHTML = `<div class="n-page-wrap">
      <div class="n-db-header">
        <div class="n-db-head-copy">
          <input type="text" class="n-db-title-input" data-sf="pages.projects.title" value="${esc(projTitle)}" placeholder="项目页大标题…" title="点击直接修改 /projects 页面大标题" />
          <textarea rows="1" class="n-db-lead-input" data-sf="pages.projects.lead" placeholder="点击编辑 /projects 页面顶部副标题导语（留空则不显示）…">${esc(projLead)}</textarea>
        </div>
        <button type="button" class="n-primary-btn" style="margin-top:6px;flex:none" data-create-proj>新建项目</button>
      </div>

      <details class="n-cat-panel" data-proj-cats-panel ${state.projCatsOpen ? "open" : ""}>
        <summary>
          <span>管理作品分类（共 ${pCats.length} 个：${esc(pCats.map((c) => c.label).join(" · "))}）</span>
          <span style="font-size:12px;color:var(--n-accent)">展开编辑分类 / 增删排序</span>
        </summary>
        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
            <span style="font-size:12px;color:var(--n-muted)">修改分类名称、标识或顺序将同步作用于前台作品页筛选器与项目卡片标签</span>
            <button type="button" class="n-mini-action" data-add-pcat>+ 添加作品分类</button>
          </div>
          ${renderProjectCategoriesTable()}
        </div>
      </details>

      <div class="n-db-bar">
        <div class="n-db-tabs">
          <button type="button" class="n-db-tab${state.subTab === "all" ? " is-active" : ""}" data-subtab="all">全部 (${state.projects.length})</button>
          ${pCats
            .map(
              (c) => `<button type="button" class="n-db-tab${state.subTab === c.id ? " is-active" : ""}" data-subtab="${esc(c.id)}">${esc(c.label)}</button>`,
            )
            .join("")}
        </div>
        <input type="search" class="n-db-search" placeholder="搜索项目…" value="${esc(state.search)}" data-db-search />
      </div>
      <table class="n-table">
        <thead>
          <tr>
            <th>项目名称</th>
            <th style="width:120px">分类</th>
            <th style="width:100px">语言</th>
            <th style="width:90px">精选</th>
            <th style="width:90px">演示视频</th>
            <th style="width:80px">排序</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              ({ p, idx }) => `<tr class="n-row-click" data-open-proj="${idx}">
                <td>
                  <div class="n-cell-title">
                    <span>${esc(p.name)}</span>
                    <span class="n-cell-sub">— ${esc(p.summary || p.description)}</span>
                  </div>
                </td>
                <td><span class="n-tag">${esc(projCatLabel(p.category))}</span></td>
                <td style="color:var(--n-muted)">${esc(p.language || "-")}</td>
                <td>${p.featured ? '<span class="n-tag is-amber">首页精选</span>' : '<span style="color:var(--n-faint)">-</span>'}</td>
                <td>${p.video ? `<span class="n-tag is-blue">${esc(p.duration || "有视频")}</span>` : '<span style="color:var(--n-faint)">无</span>'}</td>
                <td>
                  <button type="button" class="n-icon-btn" style="display:inline-grid;width:22px;height:22px" data-move-proj="${idx}:-1" title="上移">↑</button>
                  <button type="button" class="n-icon-btn" style="display:inline-grid;width:22px;height:22px" data-move-proj="${idx}:1" title="下移">↓</button>
                </td>
              </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
    canvas.querySelectorAll(".n-db-lead-input").forEach((el) => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    });
    canvas.querySelector("[data-proj-cats-panel]")?.addEventListener("toggle", (ev) => {
      state.projCatsOpen = ev.currentTarget.open;
    });
  }

  // 4. Notion 单页无边框项目详情页（GitHub 自动拉取 + 视频/海报上传）
  function renderProjectPage(p) {
    const posterUrl = resolveAssetUrl(p.poster || "/posters/local-rag.svg");
    const videoUrl = p.video ? resolveAssetUrl(p.video) : "";

    canvas.innerHTML = `<div class="n-doc-wrap">
      <input type="text" class="n-doc-title" data-pf="name" value="${esc(p.name)}" placeholder="输入项目仓库名称…" />

      <div class="n-props">
        <div class="n-prop-row">
          <div class="n-prop-key">GitHub 导入</div>
          <div class="n-prop-val">
            <input type="text" data-gh-url placeholder="粘贴 https://github.com/owner/repo 自动填入下方属性…" />
            <button type="button" class="n-mini-action" data-gh-pull>自动拉取</button>
          </div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">短标题</div>
          <div class="n-prop-val"><input type="text" data-pf="summary" value="${esc(p.summary || "")}" placeholder="项目页冒号后半句，如：Agent 自动整理 PR" /></div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">首页大标题</div>
          <div class="n-prop-val"><input type="text" data-pf="title" value="${esc(p.title || "")}" placeholder="登上首页精选卡片时显示的大标题" /></div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">项目简介</div>
          <div class="n-prop-val"><input type="text" data-pf="description" value="${esc(p.description || "")}" placeholder="一句话说明项目用途…" /></div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">仓库标识</div>
          <div class="n-prop-val"><input type="text" data-pf="repo" value="${esc(p.repo || "")}" placeholder="仓库名、owner/repo 或完整网址" /></div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">跳转链接</div>
          <div class="n-prop-val"><input type="text" data-pf="url" value="${esc(p.url || "")}" placeholder="可选：自定义线上访问地址（如 https://... 或 /tools/ip），留空则跳转 GitHub 仓库" /></div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">项目分类</div>
          <div class="n-prop-val">
            <select data-pf="category">
              ${(() => {
                const cats = ensureProjectCategories();
                const hasCur = cats.some((c) => c.id === p.category);
                const list = hasCur || !p.category ? cats : [...cats, { id: p.category, label: p.category }];
                return list
                  .map(
                    (c) =>
                      `<option value="${esc(c.id)}"${p.category === c.id ? " selected" : ""}>${esc(c.label)} (${esc(c.id)})</option>`,
                  )
                  .join("");
              })()}
            </select>
            <button type="button" class="n-mini-action" data-jump-pcat>管理分类</button>
          </div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">主要语言</div>
          <div class="n-prop-val"><input type="text" data-pf="language" value="${esc(p.language || "")}" placeholder="TypeScript / Python" /></div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">技术标签</div>
          <div class="n-prop-val"><input type="text" data-pf-tags value="${esc((p.tags || []).join(", "))}" placeholder="逗号分隔，如 TypeScript, Agent" /></div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">首页精选</div>
          <div class="n-prop-val">
            <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer">
              <input type="checkbox" data-pf-feat ${p.featured ? "checked" : ""} />
              <span style="color:var(--n-muted)">在博客首页「精选项目」展示</span>
            </label>
          </div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">封面海报</div>
          <div class="n-prop-val">
            <input type="text" data-pf="poster" value="${esc(p.poster || "")}" placeholder="/posters/xxx.svg" />
            <button type="button" class="n-mini-action" data-up-poster>上传图片</button>
            <button type="button" class="n-mini-action" data-gen-poster>生成渐变</button>
          </div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">演示视频</div>
          <div class="n-prop-val">
            <input type="text" data-pf="video" value="${esc(p.video || "")}" placeholder="留空则为图文项目；或上传 MP4 视频" />
            <button type="button" class="n-mini-action" data-up-video>上传 MP4</button>
          </div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">视频时长</div>
          <div class="n-prop-val"><input type="text" data-pf="duration" value="${esc(p.duration || "")}" placeholder="上传视频后自动测算，如 02:36" /></div>
        </div>
      </div>

      <div style="margin-top:24px">
        <div style="font-size:12px;color:var(--n-faint);margin-bottom:10px">卡片预览</div>
        ${(() => {
          if (videoUrl) {
            return `<video src="${esc(videoUrl)}" poster="${esc(posterUrl)}" controls playsinline style="width:100%;max-width:560px;border-radius:8px;border:1px solid var(--n-border)"></video>`;
          }
          const rawRepo = String(p.repo || "").trim();
          const isGh =
            rawRepo &&
            (/^https?:\/\/(?:www\.)?github\.com\//i.test(rawRepo) || !/^https?:\/\//i.test(rawRepo));
          if (isGh) {
            const full = rawRepo
              .replace(/^https?:\/\/(?:www\.)?github\.com\//i, "")
              .replace(/\.git$|\/$/g, "");
            const repoFullName = full.includes("/") ? full : `${REPO_OWNER}/${full}`;
            return `<div style="max-width:540px">${renderCardHtml({
              kind: "github",
              url: p.url || `https://github.com/${repoFullName}`,
              repoFullName,
              description: p.description || "",
              language: p.language || "",
              stars: p.stars ?? 0,
              forks: p.forks ?? 0,
              license: p.license || undefined,
              pushedAt: p.pushedAt || new Date().toISOString(),
            })}</div>`;
          }
          return `<img src="${esc(posterUrl)}" alt="" style="width:100%;max-width:560px;border-radius:8px;border:1px solid var(--n-border)" />`;
        })()}
      </div>
    </div>`;
  }

  // 4.5 工具箱卡片管理视图
  function renderToolsDatabase() {
    const toolsTitle = getByPath(state.siteConfig, "pages.tools.title") || "工具箱";
    const toolsLead = getByPath(state.siteConfig, "pages.tools.lead");
    canvas.innerHTML = `<div class="n-page-wrap">
      <div class="n-db-header">
        <div class="n-db-head-copy">
          <input type="text" class="n-db-title-input" data-sf="pages.tools.title" value="${esc(toolsTitle)}" placeholder="工具箱页面标题…" />
          <textarea rows="1" class="n-db-lead-input" data-sf="pages.tools.lead" placeholder="点击编辑 /tools 页面顶部副标题导语…">${esc(toolsLead)}</textarea>
        </div>
        <button type="button" class="n-primary-btn" style="margin-top:6px;flex:none" data-create-tool>添加工具卡片</button>
      </div>
      <table class="n-table">
        <thead>
          <tr>
            <th style="width:150px">工具名称</th>
            <th style="width:120px">分类标签</th>
            <th style="width:140px">跳转路径</th>
            <th>一句话说明</th>
            <th style="width:84px">首页展示</th>
            <th style="width:46px"></th>
          </tr>
        </thead>
        <tbody>
          ${state.tools
            .map(
              (item, idx) => `<tr>
                <td><input class="n-inline-input" data-tf="${idx}:name" value="${esc(item.name || "")}" /></td>
                <td><input class="n-inline-input" data-tf="${idx}:category" value="${esc(item.category || "")}" /></td>
                <td><input class="n-inline-input" style="font-family:var(--mono)" data-tf="${idx}:href" value="${esc(item.href || "")}" /></td>
                <td><input class="n-inline-input" data-tf="${idx}:description" value="${esc(item.description || "")}" /></td>
                <td style="text-align:center"><input type="checkbox" data-tf-feat="${idx}" ${item.featured ? "checked" : ""} title="勾选后自动展示在首页右侧栏" /></td>
                <td><button type="button" class="n-ghost-btn is-danger" style="padding:0 6px;height:24px" data-rm-tool="${idx}">×</button></td>
              </tr>`,
            )
            .join("")}
        </tbody>
      </table>
    </div>`;
    canvas.querySelectorAll(".n-db-lead-input").forEach((el) => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    });
  }

  // 4.6 背景音乐歌单与音源上传管理视图
  function renderMusicDatabase() {
    const spClientId = getByPath(state.siteConfig, "spotify.clientId");
    canvas.innerHTML = `<div class="n-page-wrap">
      <div class="n-db-header">
        <div class="n-db-head-copy">
          <h1 class="n-db-title">背景音乐</h1>
          <p style="margin:4px 0 0;font-size:13.5px;color:var(--n-muted)">默认向所有访客播放下方本地歌单；填写 Spotify Client ID 后，点击前台播放器右上角 Spotify 图标即可使用 PKCE 登录 Spotify Premium 搜索与播放。</p>
        </div>
        <div style="display:flex;align-items:center;gap:10px;margin-top:6px;flex:none;flex-wrap:wrap">
          <label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--n-muted);cursor:pointer;user-select:none" title="将 .flac / .wav 等无损大文件在浏览器本地极速压为 256kbps 高音质 MP3，避开 GitHub 与 Cloudflare 25MB 限制并大幅提速">
            <input type="checkbox" data-music-compress ${state.autoCompressAudio ? "checked" : ""} />
            <span>自动压缩无损大音频</span>
          </label>
          <button type="button" class="n-ghost-btn" style="border:1px solid var(--n-border-strong)" data-create-music-link>添加外链</button>
          <button type="button" class="n-primary-btn" data-upload-music>上传音频文件</button>
        </div>
      </div>
      <div class="n-props" style="margin:0 0 14px;padding:6px 0 10px">
        <div class="n-prop-row">
          <div class="n-prop-key">Spotify ID</div>
          <div class="n-prop-val" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <input type="text" style="max-width:300px;font-family:var(--mono)" data-sf="spotify.clientId" value="${esc(spClientId)}" placeholder="粘贴 Spotify Dashboard 的 Client ID…" />
            <span style="font-size:12px;color:var(--n-faint)">Redirect URIs 填：<code style="font-family:var(--mono)">http://127.0.0.1:43123/</code> 与 <code style="font-family:var(--mono)">https://yoonkee.com/</code></span>
          </div>
        </div>
      </div>
      <table class="n-table">
        <thead>
          <tr>
            <th style="width:180px">曲目名称</th>
            <th style="width:140px">歌手 / 备注</th>
            <th>音源地址 (/audio/... 或 https://)</th>
            <th style="width:150px">封面（可选）</th>
            <th style="width:74px">排序</th>
            <th style="width:42px"></th>
          </tr>
        </thead>
        <tbody>
          ${
            state.music.length
              ? state.music
                  .map(
                    (m, idx) => `<tr>
                      <td><input class="n-inline-input" data-mf="${idx}:title" value="${esc(m.title || "")}" placeholder="歌名…" /></td>
                      <td><input class="n-inline-input" data-mf="${idx}:artist" value="${esc(m.artist || "")}" placeholder="歌手…" /></td>
                      <td>
                        <div style="display:flex;align-items:center;gap:6px">
                          <input class="n-inline-input" style="font-family:var(--mono)" data-mf="${idx}:src" value="${esc(m.src || "")}" placeholder="/audio/xxx.mp3" />
                          <button type="button" class="n-mini-action" data-audition-music="${idx}">试听</button>
                        </div>
                      </td>
                      <td>
                        <div style="display:flex;align-items:center;gap:6px">
                          ${m.cover ? `<img src="${esc(resolveAssetUrl(m.cover))}" alt="" width="22" height="22" style="border-radius:4px;object-fit:cover;flex:none" />` : `<span style="font-size:11.5px;color:var(--n-faint)">自动渐变</span>`}
                          <button type="button" class="n-mini-action" data-music-cover="${idx}">传图</button>
                        </div>
                      </td>
                      <td>
                        <button type="button" class="n-icon-btn" style="display:inline-grid;width:22px;height:22px" data-move-music="${idx}:-1" title="上移">↑</button>
                        <button type="button" class="n-icon-btn" style="display:inline-grid;width:22px;height:22px" data-move-music="${idx}:1" title="下移">↓</button>
                      </td>
                      <td><button type="button" class="n-ghost-btn is-danger" style="padding:0 6px;height:24px" data-rm-music="${idx}">×</button></td>
                    </tr>`,
                  )
                  .join("")
              : `<tr><td colspan="6" style="color:var(--n-faint);padding:28px 10px">当前歌单为空（点击右上角「上传音频文件」即可添加你的歌曲）</td></tr>`
          }
        </tbody>
      </table>
    </div>`;
  }

  // 5. 媒体与视频平铺视图
  function renderMediaDatabase() {
    const list = state.subTab === "all" ? state.media : state.media.filter((m) => m.bucket === state.subTab);
    canvas.innerHTML = `<div class="n-page-wrap">
      <div class="n-db-header">
        <h1 class="n-db-title">媒体与视频</h1>
        <div style="display:flex;gap:8px">
          <button type="button" class="n-ghost-btn" style="border:1px solid var(--n-border-strong)" data-media-up-vid>上传视频</button>
          <button type="button" class="n-primary-btn" data-media-up-img>上传图片</button>
        </div>
      </div>
      <div class="n-db-bar">
        <div class="n-db-tabs">
          ${[
            ["all", "全部"],
            ["images", "文章配图"],
            ["posters", "项目海报"],
            ["media", "演示视频"],
            ["audio", "背景音频"],
          ]
            .map(([id, label]) => `<button type="button" class="n-db-tab${state.subTab === id ? " is-active" : ""}" data-subtab="${id}">${label}</button>`)
            .join("")}
        </div>
      </div>
      <div class="n-media-grid">
        ${
          list.length
            ? list
                .map(
                  (m) => `<div class="n-media-item">
                    <div class="n-media-thumb">
                      ${
                        m.isVideo
                          ? `<video src="${esc(m.previewUrl)}" muted playsinline preload="metadata"></video>`
                          : m.isAudio
                            ? `<audio src="${esc(m.previewUrl)}" controls preload="metadata" style="width:88%;height:32px"></audio>`
                            : `<img src="${esc(m.previewUrl)}" alt="" loading="lazy" />`
                      }
                    </div>
                    <div class="n-media-meta">
                      <span title="${esc(m.publicUrl)}">${esc(m.name)}</span>
                      <button type="button" class="n-mini-action" data-copy-path="${m.isVideo || m.isAudio ? esc(m.publicUrl) : `![${esc(m.name)}](${esc(m.publicUrl)})`}">复制</button>
                    </div>
                  </div>`,
                )
                .join("")
            : `<p style="color:var(--n-faint);grid-column:1/-1">暂无文件</p>`
        }
      </div>
    </div>`;
  }

  // 6. Notion 无边框属性行：全站文案与设置
  function syncWorkspaceLogo() {
    const rawLogo = (getByPath(state.siteConfig, "logo") || "").trim();
    const resolved = rawLogo ? resolveAssetUrl(rawLogo) : "";
    const initials = getByPath(state.siteConfig, "author.initials") || "Y";
    document.querySelectorAll("[data-ws-icon]").forEach((el) => {
      if (resolved) {
        el.innerHTML = `<img src="${esc(resolved)}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" />`;
      } else {
        el.textContent = initials;
      }
    });
    const iconLink = document.querySelector('link[rel="icon"]');
    if (iconLink) iconLink.href = resolved || "/favicon.svg";
  }

  function ensureTechStack() {
    if (!Array.isArray(state.siteConfig.techStack)) {
      state.siteConfig.techStack = [
        { icon: "ts", name: "TypeScript / JS", level: "Web 与全栈主力" },
        { icon: "python", name: "Python", level: "AI 实验与脚本" },
        { icon: "astro", name: "Astro & React", level: "现代前端与静态架构" },
        { icon: "ai", name: "LLM & Agent", level: "核心探索方向" },
        { icon: "cloudflare", name: "Cloudflare Workers", level: "边缘计算与部署" },
        { icon: "terminal", name: "Claude Code / Codex", level: "日常开发主力流" },
      ];
    }
    return state.siteConfig.techStack;
  }

  function ensureHomePicks() {
    if (!state.siteConfig.home || typeof state.siteConfig.home !== "object") {
      state.siteConfig.home = {};
    }
    if (!Array.isArray(state.siteConfig.home.picks)) {
      state.siteConfig.home.picks = [];
    }
    return state.siteConfig.home.picks;
  }

  function renderSharePreviewHtml() {
    const brand = (getByPath(state.siteConfig, "title") || "Yoonkee").trim();
    const tagline = (getByPath(state.siteConfig, "tagline") || "").trim();
    const defaultTitle = tagline ? `${brand} · ${tagline}` : brand;
    const shareTitle = (getByPath(state.siteConfig, "share.title") || "").trim() || defaultTitle;
    const shareDesc =
      (getByPath(state.siteConfig, "share.description") || "").trim() ||
      (getByPath(state.siteConfig, "description") || "").trim() ||
      (getByPath(state.siteConfig, "footerBio") || "").trim() ||
      (getByPath(state.siteConfig, "author.bio") || "").trim() ||
      "暂无简介";
    const mode = (getByPath(state.siteConfig, "share.mode") || "homepage").trim();
    const customImg = (getByPath(state.siteConfig, "share.image") || "").trim();
    const curLogo = (getByPath(state.siteConfig, "logo") || "").trim();
    const logoUrl = curLogo ? resolveAssetUrl(curLogo) : "/favicon.svg";

    let thumbUrl = "";
    if (mode === "homepage") thumbUrl = "/og/home-preview.png";
    else if (mode === "sky") thumbUrl = "/og/monet-sky.png";
    else if (mode === "custom") thumbUrl = customImg ? resolveAssetUrl(customImg) : "/og/home-preview.png";

    return `<div style="margin-top:8px;padding:14px 18px;border-radius:8px;background:#222222;border:1px solid #3c3c3c;max-width:560px;color:#d4d4d4;font-family:system-ui,-apple-system,sans-serif">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
        <span style="width:18px;height:18px;border-radius:4px;background:linear-gradient(145deg,#9cc7e8 0%,#d2e7f7 55%,#f5f9fd 100%);border:1px solid rgba(255,255,255,0.8);display:inline-grid;place-items:center;overflow:hidden;flex:none;padding:2px">
          <img src="${esc(logoUrl)}" alt="" style="width:100%;height:100%;object-fit:contain;display:block" />
        </span>
        <span style="font-size:13px;color:#a6a6a6">${esc(brand)}</span>
        <span style="margin-left:auto;font-size:11px;color:#737373">深色论坛卡片实时预览</span>
      </div>
      <div style="display:flex;align-items:flex-start;gap:16px;flex-wrap:wrap">
        ${
          thumbUrl
            ? `<img src="${esc(thumbUrl)}" alt="" style="width:144px;height:76px;border-radius:4px;object-fit:cover;flex:none;background:#303841" />`
            : ""
        }
        <div style="flex:1;min-width:200px">
          <div style="font-size:16px;font-weight:700;color:#3b9eff;line-height:1.35;margin-bottom:6px">${esc(shareTitle)}</div>
          <div style="font-size:13px;color:#d4d4d4;line-height:1.5;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden">${esc(shareDesc)}</div>
        </div>
      </div>
    </div>`;
  }

  function renderSettingsPage() {
    const groups = [
      {
        title: "首页、关于名片与页脚文案",
        fields: [
          ["博客标题", "title", "text"],
          ["首页大标语", "tagline", "text"],
          ["首页导语", "description", "text"],
          ["主按钮文案", "home.primaryCta", "text"],
          ["次按钮文案", "home.secondaryCta", "text"],
          ["精选栏标题", "home.featuredHeading", "text"],
          ["文章栏标题", "home.latestHeading", "text"],
          ["作者署名", "author.name", "text"],
          ["身份副标题", "author.headline", "text"],
          ["个人简介", "author.bio", "text"],
          ["所在位置", "author.location", "text"],
          ["徽标缩写", "author.initials", "text"],
          ["GitHub 账号", "author.github", "text"],
          ["X / 推特链接", "social.twitter", "url"],
          ["联系邮箱", "author.email", "email"],
          ["页脚站点简介", "footerBio", "text"],
          ["页脚版权附注", "footerNote", "text"],
        ],
      },
      {
        title: "各栏目页面标题与副标题（导语）",
        fields: [
          ["项目页标题", "pages.projects.title", "text"],
          ["项目页导语", "pages.projects.lead", "text"],
          ["文章页标题", "pages.posts.title", "text"],
          ["文章页导语", "pages.posts.lead", "text"],
          ["归档页标题", "pages.archive.title", "text"],
          ["归档页导语", "pages.archive.lead", "text"],
          ["分类页标题", "pages.categories.title", "text"],
          ["分类页导语", "pages.categories.lead", "text"],
          ["标签页标题", "pages.tags.title", "text"],
          ["标签页导语", "pages.tags.lead", "text"],
          ["工具箱标题", "pages.tools.title", "text"],
          ["工具箱导语", "pages.tools.lead", "text"],
          ["IP 检测标题", "pages.ip.title", "text"],
          ["IP 检测导语", "pages.ip.lead", "text"],
        ],
      },
      {
        title: "文章四大分类名称与说明（/categories）",
        fields: [
          ["分类 1 名称", "categories.notes.label", "text"],
          ["分类 1 说明", "categories.notes.description", "text"],
          ["分类 2 名称", "categories.agent.label", "text"],
          ["分类 2 说明", "categories.agent.description", "text"],
          ["分类 3 名称", "categories.tools.label", "text"],
          ["分类 3 说明", "categories.tools.description", "text"],
          ["分类 4 名称", "categories.project.label", "text"],
          ["分类 4 说明", "categories.project.description", "text"],
        ],
      },
      {
        title: "站点域名、评论与统计集成",
        fields: [
          ["站点域名", "url", "url"],
          ["Giscus 仓库", "giscus.repo", "text"],
          ["Giscus RepoID", "giscus.repoId", "text"],
          ["Giscus 分类", "giscus.category", "text"],
          ["Giscus CatID", "giscus.categoryId", "text"],
          ["Umami 脚本", "umami.scriptUrl", "url"],
          ["Umami ID", "umami.websiteId", "text"],
          ["Spotify ID", "spotify.clientId", "text"],
        ],
      },
    ];
    const navItems = ensureNavItems();
    const techItems = ensureTechStack();
    const pickItems = ensureHomePicks();
    const techIconOptions = [
      ["ts", "TypeScript"],
      ["python", "Python"],
      ["astro", "Astro"],
      ["ai", "AI / 星芒"],
      ["cloudflare", "Cloudflare"],
      ["terminal", "终端 Agent"],
      ["code", "通用代码"],
    ];
    const iconOptions = [
      ["auto", "自动匹配"],
      ["home", "首页图标"],
      ["projects", "作品网格"],
      ["posts", "文章文档"],
      ["tools", "工具扳手"],
      ["about", "关于人物"],
      ["archive", "归档时钟"],
      ["tags", "标签吊牌"],
      ["link", "外部链接"],
    ];

    canvas.innerHTML = `<div class="n-doc-wrap">
      <h1 class="n-db-title" style="margin-bottom:8px">站点设置与页面文案</h1>
      <p style="color:var(--n-muted);margin:0 0 18px">集中管理站点品牌 Logo、全局导航栏菜单、作品分类、各页面标题导语与第三方集成配置。</p>

      <div class="n-sec-heading"><span>站点品牌 Logo（显示在顶栏“${esc(getByPath(state.siteConfig, "title") || "Yoonkee")}”左侧与浏览器标签页图标）</span></div>
      <div class="n-props" style="border-bottom:0;margin-bottom:10px;padding-bottom:6px">
        <div class="n-prop-row">
          <div class="n-prop-key">站点 Logo</div>
          <div class="n-prop-val" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span data-logo-preview style="width:28px;height:28px;border-radius:7px;border:1px solid var(--n-border-strong);display:inline-grid;place-items:center;overflow:hidden;flex:none;background:var(--n-hover);font-size:12px;font-weight:700">
              ${(() => {
                const curLogo = (getByPath(state.siteConfig, "logo") || "").trim();
                return curLogo
                  ? `<img src="${esc(resolveAssetUrl(curLogo))}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" />`
                  : esc(getByPath(state.siteConfig, "author.initials") || "Y");
              })()}
            </span>
            <input type="text" data-sf="logo" value="${esc(getByPath(state.siteConfig, "logo") || "")}" placeholder="/images/logo.png 或 /favicon.svg（留空则顶栏仅显示文字）" style="flex:1;min-width:200px" />
            <button type="button" class="n-mini-action" data-up-logo>上传 Logo</button>
            <button type="button" class="n-mini-action" data-clear-logo>清除</button>
          </div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">个人名片头像</div>
          <div class="n-prop-val" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span data-avatar-preview style="width:28px;height:28px;border-radius:50%;border:1px solid var(--n-border-strong);display:inline-grid;place-items:center;overflow:hidden;flex:none;background:var(--n-hover);font-size:12px;font-weight:700">
              ${(() => {
                const curAv = (getByPath(state.siteConfig, "author.avatar") || "").trim();
                return curAv
                  ? `<img src="${esc(resolveAssetUrl(curAv))}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" />`
                  : esc(getByPath(state.siteConfig, "author.initials") || "Y");
              })()}
            </span>
            <input type="text" data-sf="author.avatar" value="${esc(getByPath(state.siteConfig, "author.avatar") || "")}" placeholder="/images/avatar.jpg 或 https://...（显示在 /about 个人名片）" style="flex:1;min-width:200px" />
            <button type="button" class="n-mini-action" data-up-avatar>上传头像</button>
          </div>
        </div>
      </div>

      <div class="n-sec-heading"><span>社交分享与外部引用卡片（论坛 / 微信 / X 粘贴官网链接时的展示内容，与页面正文独立解耦）</span></div>
      <div class="n-props" style="border-bottom:0;margin-bottom:12px;padding-bottom:6px">
        <div class="n-prop-row">
          <div class="n-prop-key">分享卡片标题</div>
          <div class="n-prop-val">
            <input type="text" data-sf="share.title" value="${esc(getByPath(state.siteConfig, "share.title") || "")}" placeholder="留空则默认展示「博客标题 · 首页大标语」" />
          </div>
        </div>
        <div class="n-prop-row" style="align-items:flex-start">
          <div class="n-prop-key" style="padding-top:7px">分享卡片简介</div>
          <div class="n-prop-val">
            <textarea rows="2" data-sf="share.description" style="resize:vertical;line-height:1.5" placeholder="留空则默认使用页脚站点简介（修改此处不会影响网站首页大标题下方的留白）">${esc(getByPath(state.siteConfig, "share.description") || "")}</textarea>
          </div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">左侧配图样式</div>
          <div class="n-prop-val">
            <select data-sf="share.mode">
              ${[
                ["homepage", "网站首页实景画面（默认推荐）"],
                ["none", "仅保留 Favicon 图标与文字（无海报配图，极简清爽）"],
                ["sky", "纯莫奈暖光晴空画幅（无字纯视觉）"],
                ["custom", "使用下方自定义上传图片"],
              ]
                .map(
                  ([val, txt]) =>
                    `<option value="${val}"${(getByPath(state.siteConfig, "share.mode") || "homepage") === val ? " selected" : ""}>${txt}</option>`,
                )
                .join("")}
            </select>
          </div>
        </div>
        <div class="n-prop-row">
          <div class="n-prop-key">自定义配图</div>
          <div class="n-prop-val" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <input type="text" data-sf="share.image" value="${esc(getByPath(state.siteConfig, "share.image") || "")}" placeholder="/images/share.png 或 https://...（上传后自动切换至自定义配图模式）" style="flex:1;min-width:200px" />
            <button type="button" class="n-mini-action" data-up-share-img>上传配图</button>
            <button type="button" class="n-mini-action" data-clear-share-img>恢复首页图</button>
          </div>
        </div>
        <div data-share-preview-box>${renderSharePreviewHtml()}</div>
      </div>

      <div class="n-sec-heading">
        <span>全局导航栏菜单（桌面顶栏 & 手机底栏）</span>
        <button type="button" class="n-mini-action" data-add-nav>+ 添加导航项</button>
      </div>
      <table class="n-table" style="margin-bottom:8px">
        <thead>
          <tr>
            <th style="width:150px">导航名称</th>
            <th>跳转路径（如 /projects 或 https://）</th>
            <th style="width:124px">手机端图标</th>
            <th style="width:74px">排序</th>
            <th style="width:42px"></th>
          </tr>
        </thead>
        <tbody>
          ${navItems
            .map(
              (item, idx) => `<tr>
                <td><input type="text" class="n-inline-input" data-navf="${idx}:label" value="${esc(item.label || "")}" placeholder="如 项目、归档…" /></td>
                <td><input type="text" class="n-inline-input" style="font-family:var(--mono)" data-navf="${idx}:href" value="${esc(item.href || "")}" placeholder="/projects" /></td>
                <td>
                  <select class="n-inline-input" data-navf="${idx}:icon">
                    ${iconOptions
                      .map(
                        ([val, txt]) =>
                          `<option value="${val}"${(item.icon || "auto") === val ? " selected" : ""}>${txt}</option>`,
                      )
                      .join("")}
                  </select>
                </td>
                <td>
                  <button type="button" class="n-icon-btn" style="display:inline-grid;width:22px;height:22px" data-move-nav="${idx}:-1" title="上移">↑</button>
                  <button type="button" class="n-icon-btn" style="display:inline-grid;width:22px;height:22px" data-move-nav="${idx}:1" title="下移">↓</button>
                </td>
                <td><button type="button" class="n-ghost-btn is-danger" style="padding:0 6px;height:24px" data-rm-nav="${idx}" title="删除导航项">×</button></td>
              </tr>`,
            )
            .join("")}
        </tbody>
      </table>

      <div class="n-sec-heading">
        <span>作品分类筛选栏（/projects 页面与卡片标签）</span>
        <button type="button" class="n-mini-action" data-add-pcat>+ 添加作品分类</button>
      </div>
      <div style="margin-bottom:8px">
        ${renderProjectCategoriesTable()}
      </div>

      <div class="n-sec-heading">
        <span>首页侧栏 · 附加收藏链接（可选，留空则仅展示首页精选项目与工具）</span>
        <button type="button" class="n-mini-action" data-add-pick>+ 添加收藏链接</button>
      </div>
      <table class="n-table" style="margin-bottom:8px">
        <thead>
          <tr>
            <th style="width:150px">卡片标题</th>
            <th style="width:180px">跳转链接（/path 或 https://）</th>
            <th style="width:130px">角标域名（可留空自动解析）</th>
            <th>一句话说明</th>
            <th style="width:74px">排序</th>
            <th style="width:42px"></th>
          </tr>
        </thead>
        <tbody>
          ${
            pickItems.length
              ? pickItems
                  .map(
                    (item, idx) => `<tr>
                      <td><input type="text" class="n-inline-input" data-pickf="${idx}:title" value="${esc(item.title || "")}" placeholder="如 常用手册…" /></td>
                      <td><input type="text" class="n-inline-input" style="font-family:var(--mono)" data-pickf="${idx}:href" value="${esc(item.href || "")}" placeholder="https://..." /></td>
                      <td><input type="text" class="n-inline-input" data-pickf="${idx}:domain" value="${esc(item.domain || "")}" placeholder="自动提取" /></td>
                      <td><input type="text" class="n-inline-input" data-pickf="${idx}:description" value="${esc(item.description || "")}" placeholder="简短描述…" /></td>
                      <td>
                        <button type="button" class="n-icon-btn" style="display:inline-grid;width:22px;height:22px" data-move-pick="${idx}:-1" title="上移">↑</button>
                        <button type="button" class="n-icon-btn" style="display:inline-grid;width:22px;height:22px" data-move-pick="${idx}:1" title="下移">↓</button>
                      </td>
                      <td><button type="button" class="n-ghost-btn is-danger" style="padding:0 6px;height:24px" data-rm-pick="${idx}" title="删除">×</button></td>
                    </tr>`,
                  )
                  .join("")
              : `<tr><td colspan="6" style="color:var(--n-faint);padding:14px 10px">暂无附加收藏链接（首页右侧默认直接同步「项目展示」中的精选项目与「工具箱」中勾选首页展示的工具）</td></tr>`
          }
        </tbody>
      </table>

      <div class="n-sec-heading">
        <span>关于页面 · 技术栈卡片矩阵（/about）</span>
        <button type="button" class="n-mini-action" data-add-tech>+ 添加技术项</button>
      </div>
      <table class="n-table" style="margin-bottom:8px">
        <thead>
          <tr>
            <th style="width:128px">图标样式</th>
            <th style="width:200px">技术栈 / 工具名称</th>
            <th>熟练度或用途说明</th>
            <th style="width:74px">排序</th>
            <th style="width:42px"></th>
          </tr>
        </thead>
        <tbody>
          ${techItems
            .map(
              (item, idx) => `<tr>
                <td>
                  <select class="n-inline-input" data-techf="${idx}:icon">
                    ${techIconOptions
                      .map(
                        ([val, txt]) =>
                          `<option value="${val}"${(item.icon || "code") === val ? " selected" : ""}>${txt}</option>`,
                      )
                      .join("")}
                  </select>
                </td>
                <td><input type="text" class="n-inline-input" data-techf="${idx}:name" value="${esc(item.name || "")}" placeholder="如 TypeScript / Astro" /></td>
                <td><input type="text" class="n-inline-input" data-techf="${idx}:level" value="${esc(item.level || "")}" placeholder="如 主力栈 / 正在深耕" /></td>
                <td>
                  <button type="button" class="n-icon-btn" style="display:inline-grid;width:22px;height:22px" data-move-tech="${idx}:-1" title="上移">↑</button>
                  <button type="button" class="n-icon-btn" style="display:inline-grid;width:22px;height:22px" data-move-tech="${idx}:1" title="下移">↓</button>
                </td>
                <td><button type="button" class="n-ghost-btn is-danger" style="padding:0 6px;height:24px" data-rm-tech="${idx}" title="删除">×</button></td>
              </tr>`,
            )
            .join("")}
        </tbody>
      </table>

      ${groups
        .map(
          (g) => `<div class="n-sec-heading"><span>${g.title}</span></div>
          <div class="n-props" style="border-bottom:0;margin-bottom:6px;padding-bottom:6px">
            ${g.fields
              .map(
                ([label, key, type]) => `<div class="n-prop-row">
                  <div class="n-prop-key">${label}</div>
                  <div class="n-prop-val"><input type="${type}" data-sf="${key}" value="${esc(getByPath(state.siteConfig, key))}" placeholder="留空则不显示或使用默认" /></div>
                </div>`,
              )
              .join("")}
          </div>`,
        )
        .join("")}
    </div>`;
  }

  // ──── 保存与上传操作 ────
  async function saveCurrent() {
    if (!state.store || state.saving) return;
    state.saving = true;
    syncTopbar();
    toast("正在保存提交…", "busy", 0);

    try {
      if (state.openDocId) {
        const doc = state.docs.find((d) => d.id === state.openDocId);
        if (doc.kind === "posts" && !doc.meta.title.trim()) {
          state.saving = false; syncTopbar(); toast("请填写文章标题", "warn"); return;
        }
        if (doc.isNew && doc.kind !== "pages") {
          const slug = slugifyInput(doc.slug || doc.meta.title, "post");
          doc.slug = slug;
          doc.path = `src/content/${doc.kind}/${slug}.md`;
          doc.id = doc.path;
          state.openDocId = doc.id;
        }
        const raw = serializeMarkdownDoc(doc.kind, doc.meta, doc.body);
        const res = await state.store.saveFile(doc.path, raw, doc.sha, `content(${doc.kind}): 更新 ${doc.meta.title || doc.slug}`);
        doc.sha = res.sha || doc.sha; doc.isNew = false; doc.dirty = false; doc.savedRaw = raw;
      } else {
        if (state.openProjIdx != null || state.projectsDirty) {
          const fallbackCat = ensureProjectCategories()[0]?.id || "web";
          const clean = state.projects.map((p) => ({
            slug: slugifyInput(p.slug || p.name, "project"),
            name: p.name || "unnamed",
            summary: p.summary || p.title || p.name || "",
            title: p.title || p.summary || p.name || "",
            description: p.description || "",
            category: p.category || fallbackCat,
            tags: Array.isArray(p.tags) ? p.tags : [],
            repo: p.repo || p.name || "",
            stars: Number(p.stars) || 0,
            language: p.language || "TypeScript",
            featured: Boolean(p.featured),
            poster: p.poster || "/posters/local-rag.svg",
            ...(p.video?.trim() ? { video: p.video.trim() } : {}),
            ...(p.duration?.trim() ? { duration: p.duration.trim() } : {}),
          }));
          const res = await state.store.saveFile("src/data/projects.json", `${JSON.stringify(clean, null, 2)}\n`, state.projectsSha, "content(projects): 更新项目列表");
          state.projectsSha = res.sha || state.projectsSha; state.projectsDirty = false;
        }
        if (state.section === "tools" && state.toolsDirty) {
          const res = await state.store.saveFile("src/data/tools.json", `${JSON.stringify(state.tools, null, 2)}\n`, state.toolsSha, "content(tools): 更新工具箱列表");
          state.toolsSha = res.sha || state.toolsSha; state.toolsDirty = false;
        }
        if (state.section === "music" && state.musicDirty) {
          const cleanMusic = state.music
            .filter((m) => m.src?.trim())
            .map((m, idx) => ({
              id: slugifyInput(m.id || m.title, `track-${idx + 1}`),
              title: m.title?.trim() || `曲目 ${idx + 1}`,
              artist: m.artist?.trim() || "",
              src: m.src.trim(),
              cover: m.cover?.trim() || "",
            }));
          const res = await state.store.saveFile("src/data/music.json", `${JSON.stringify(cleanMusic, null, 2)}\n`, state.musicSha, "content(music): 更新背景音乐歌单");
          state.musicSha = res.sha || state.musicSha; state.musicDirty = false;
        }
        if (state.siteDirty || state.section === "settings") {
          if (Array.isArray(state.siteConfig.nav)) {
            state.siteConfig.nav = state.siteConfig.nav
              .filter((n) => n && (n.label?.trim() || n.href?.trim()))
              .map((n) => ({
                href: (n.href || "/").trim(),
                label: (n.label || "页面").trim(),
                ...(n.icon && n.icon !== "auto" ? { icon: n.icon } : {}),
              }));
          }
          if (Array.isArray(state.siteConfig.projectCategories)) {
            const seen = new Set();
            state.siteConfig.projectCategories = state.siteConfig.projectCategories
              .filter((c) => c && (c.label?.trim() || c.id?.trim()))
              .map((c, idx) => {
                let id = slugifyInput(c.id || c.label, `cat-${idx + 1}`);
                if (id === "all") id = "cat-all";
                while (seen.has(id)) id = `${id}-2`;
                seen.add(id);
                return { id, label: (c.label || id).trim() };
              });
          }
          if (Array.isArray(state.siteConfig.techStack)) {
            state.siteConfig.techStack = state.siteConfig.techStack
              .filter((t) => t && t.name?.trim())
              .map((t) => ({
                icon: (t.icon || "code").trim(),
                name: t.name.trim(),
                level: (t.level || "").trim(),
              }));
          }
          const res = await state.store.saveFile("src/data/site.json", `${JSON.stringify(state.siteConfig, null, 2)}\n`, state.siteSha, "config: 更新站点文案与设置");
          state.siteSha = res.sha || state.siteSha; state.siteDirty = false;
        }
      }
      state.saving = false;
      syncTopbar();
      toast(state.store?.mode === "local-hmr" ? "已写入本地磁盘（前台已实时热更新）" : "已保存并同步至仓库", "ok");
    } catch (err) {
      state.saving = false;
      syncTopbar();
      toast(`保存失败：${err?.message || err}`, "error", 4500);
    }
  }

  function triggerUpload(isVideo, bucket, onDone) {
    state.pendingUploadHandler = async (files) => {
      const ctl = new AbortController();
      activeUploadCtl = ctl;
      try {
        for (let idx = 0; idx < files.length; idx += 1) {
          const f = files[idx];
          const prefix = files.length > 1 ? `(${idx + 1}/${files.length}) ` : "";
          const ext = (f.name.split(".").pop() || (isVideo ? "mp4" : "png")).toLowerCase().replace(/[^a-z0-9]/g, "");
          const safe = `${slugifyInput(f.name.replace(/\.[^.]+$/, ""), bucket)}-${String(Date.now()).slice(-4)}.${ext}`;
          showUploadProgress(`${prefix}正在上传 · ${f.name}`, 0.02, `准备传输 (${fmtBytes(f.size)})…`);
          const up = await state.store.uploadAsset(f, bucket, safe, {
            signal: ctl.signal,
            onProgress: ({ loaded, total, ratio, speedBps }) => {
              showUploadProgress(
                `${prefix}正在上传 · ${f.name}`,
                ratio,
                `${fmtBytes(loaded)} / ${fmtBytes(total)} · ${fmtBytes(speedBps)}/s`,
              );
            },
          });
          localBlobMap.set(up.publicUrl, up.previewUrl);
          state.media.unshift(up);
          updateSidebarCounts();
          await onDone(up);
          toast(`上传成功：${up.publicUrl}`, "ok");
        }
      } catch (err) {
        if (err?.name === "AbortError") toast("已取消上传", "warn", 2000);
        else toast(`上传失败：${err?.message || err}`, "error", 4500);
      } finally {
        hideUploadProgress();
      }
    };
    if (isVideo) pickVid.click();
    else pickImg.click();
  }

  pickImg?.addEventListener("change", () => {
    if (pickImg.files?.length && state.pendingUploadHandler) state.pendingUploadHandler([...pickImg.files]);
    pickImg.value = "";
  }, { signal });
  pickVid?.addEventListener("change", () => {
    if (pickVid.files?.length && state.pendingUploadHandler) state.pendingUploadHandler([...pickVid.files]);
    pickVid.value = "";
  }, { signal });
  pickAud?.addEventListener("change", () => {
    if (pickAud.files?.length && state.pendingUploadHandler) state.pendingUploadHandler([...pickAud.files]);
    pickAud.value = "";
  }, { signal });

  // ──── 全局委托事件 ────
  document.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.section = btn.dataset.nav;
      state.subTab = "all";
      state.search = "";
      state.openProjIdx = null;
      if (state.section === "about") {
        const ab = state.docs.find((d) => d.path === "src/content/pages/about.md");
        state.openDocId = ab ? ab.id : null;
      } else {
        state.openDocId = null;
      }
      if (window.innerWidth <= 860) {
        appEl.classList.add("is-collapsed");
        if (expandBtn) expandBtn.hidden = false;
      }
      renderCanvas();
    }, { signal });
  });

  if (window.innerWidth <= 860) {
    appEl.classList.add("is-collapsed");
    if (expandBtn) expandBtn.hidden = false;
  }

  crumbRoot?.addEventListener("click", () => {
    state.openDocId = null;
    state.openProjIdx = null;
    renderCanvas();
  }, { signal });

  $("[data-collapse-sidebar]")?.addEventListener("click", () => { appEl.classList.add("is-collapsed"); expandBtn.hidden = false; }, { signal });
  expandBtn?.addEventListener("click", () => { appEl.classList.remove("is-collapsed"); expandBtn.hidden = true; }, { signal });

  $("[data-toggle-theme]")?.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("yoonkee.notion.theme", next);
    const previewBox = canvas?.querySelector("[data-doc-preview]");
    if (previewBox && previewBox.querySelector("[data-mermaid]")) {
      void renderMermaidBlocks(previewBox, { signal, force: true });
    }
  }, { signal });

  splitBtn?.addEventListener("click", () => {
    state.splitPreview = !state.splitPreview;
    renderCanvas();
  }, { signal });

  saveBtn?.addEventListener("click", saveCurrent, { signal });

  deleteBtn?.addEventListener("click", async () => {
    if (state.openDocId) {
      const doc = state.docs.find((d) => d.id === state.openDocId);
      if (!doc || !window.confirm(`确定删除「${doc.meta.title || doc.slug}」吗？`)) return;
      if (!doc.isNew && doc.sha) await state.store.deleteFile(doc.path, doc.sha, `content: 删除 ${doc.slug}`);
      state.docs = state.docs.filter((d) => d !== doc);
      state.openDocId = null;
      renderCanvas();
      toast("已删除", "ok");
    } else if (state.openProjIdx != null) {
      const p = state.projects[state.openProjIdx];
      if (!p || !window.confirm(`移除项目「${p.name}」吗？（移除后点击保存项目生效）`)) return;
      state.projects.splice(state.openProjIdx, 1);
      state.projectsDirty = true;
      state.openProjIdx = null;
      renderCanvas();
    }
  }, { signal });

  canvas?.addEventListener("click", async (e) => {
    const t = e.target;
    const tab = t.closest("[data-subtab]");
    if (tab) { state.subTab = tab.dataset.subtab; renderCanvas(); return; }

    const moveP = t.closest("[data-move-proj]");
    if (moveP) {
      e.stopPropagation();
      const [i, d] = moveP.dataset.moveProj.split(":").map(Number);
      const ni = i + d;
      if (ni >= 0 && ni < state.projects.length) {
        const [m] = state.projects.splice(i, 1);
        state.projects.splice(ni, 0, m);
        state.projectsDirty = true;
        renderCanvas();
      }
      return;
    }

    const openDoc = t.closest("[data-open-doc]");
    if (openDoc) { state.openDocId = openDoc.dataset.openDoc; renderCanvas(); return; }

    const openProj = t.closest("[data-open-proj]");
    if (openProj) { state.openProjIdx = Number(openProj.dataset.openProj); renderCanvas(); return; }

    const createDoc = t.closest("[data-create-doc]");
    if (createDoc) {
      const kind = createDoc.dataset.createDoc;
      const date = todayIso();
      const slug = `${kind === "notes" ? `${date}-note` : "post"}-${String(Date.now()).slice(-4)}`;
      const path = `src/content/${kind}/${slug}.md`;
      const entry = { id: path, path, slug, kind, sha: null, isNew: true, dirty: true, meta: { title: "", description: "", date, updated: date, category: "notes", tags: [], draft: false }, body: "", savedRaw: "" };
      state.docs.unshift(entry);
      state.openDocId = path;
      renderCanvas();
      canvas.querySelector("[data-doc-title]")?.focus();
      return;
    }

    if (t.closest("[data-create-proj]")) {
      const firstCat = ensureProjectCategories()[0]?.id || "web";
      state.projects.unshift({ slug: `project-${Date.now().toString().slice(-4)}`, name: "new-project", summary: "", title: "", description: "", category: firstCat, tags: ["TypeScript"], repo: "", stars: 0, language: "TypeScript", featured: false, poster: "/posters/local-rag.svg", video: "", duration: "" });
      state.projectsDirty = true;
      state.openProjIdx = 0;
      renderCanvas();
      return;
    }

    if (t.closest("[data-jump-pcat]")) {
      state.openProjIdx = null;
      state.section = "projects";
      state.projCatsOpen = true;
      renderCanvas();
      return;
    }

    if (t.closest("[data-add-pcat]")) {
      const cats = ensureProjectCategories();
      cats.push({ id: `cat-${String(Date.now()).slice(-4)}`, label: "新分类" });
      state.siteDirty = true;
      state.projCatsOpen = true;
      renderCanvas();
      return;
    }

    const movePcat = t.closest("[data-move-pcat]");
    if (movePcat) {
      const cats = ensureProjectCategories();
      const [i, d] = movePcat.dataset.movePcat.split(":").map(Number);
      const ni = i + d;
      if (ni >= 0 && ni < cats.length) {
        const [item] = cats.splice(i, 1);
        cats.splice(ni, 0, item);
        state.siteDirty = true;
        renderCanvas();
      }
      return;
    }

    const rmPcat = t.closest("[data-rm-pcat]");
    if (rmPcat) {
      const cats = ensureProjectCategories();
      if (cats.length <= 1) {
        toast("至少保留一个作品分类", "warn");
        return;
      }
      const idx = Number(rmPcat.dataset.rmPcat);
      const removed = cats[idx];
      if (removed && !window.confirm(`确定移除作品分类「${removed.label}」吗？`)) return;
      cats.splice(idx, 1);
      state.siteDirty = true;
      if (state.subTab === removed?.id) state.subTab = "all";
      renderCanvas();
      return;
    }

    if (t.closest("[data-add-nav]")) {
      const nav = ensureNavItems();
      nav.push({ href: "/", label: "新导航", icon: "auto" });
      state.siteDirty = true;
      renderCanvas();
      return;
    }

    const moveNav = t.closest("[data-move-nav]");
    if (moveNav) {
      const nav = ensureNavItems();
      const [i, d] = moveNav.dataset.moveNav.split(":").map(Number);
      const ni = i + d;
      if (ni >= 0 && ni < nav.length) {
        const [item] = nav.splice(i, 1);
        nav.splice(ni, 0, item);
        state.siteDirty = true;
        renderCanvas();
      }
      return;
    }

    const rmNav = t.closest("[data-rm-nav]");
    if (rmNav) {
      const nav = ensureNavItems();
      if (nav.length <= 1) {
        toast("至少保留一个导航项", "warn");
        return;
      }
      nav.splice(Number(rmNav.dataset.rmNav), 1);
      state.siteDirty = true;
      renderCanvas();
      return;
    }

    if (t.closest("[data-create-tool]")) {
      state.tools.push({ slug: `tool-${Date.now().toString().slice(-4)}`, href: "/tools/", name: "新工具", subtitle: "", badge: "实用工具", status: "实时在线", icon: "tool", description: "", tags: [] });
      state.toolsDirty = true;
      renderCanvas();
      return;
    }

    const rmTool = t.closest("[data-rm-tool]");
    if (rmTool) { state.tools.splice(Number(rmTool.dataset.rmTool), 1); state.toolsDirty = true; renderCanvas(); return; }

    if (t.matches("[data-music-compress]")) {
      state.autoCompressAudio = t.checked;
      localStorage.setItem("yoonkee.notion.compress_audio", state.autoCompressAudio ? "1" : "0");
      return;
    }

    if (t.closest("[data-upload-music]")) {
      state.pendingUploadHandler = async (files) => {
        const ctl = new AbortController();
        activeUploadCtl = ctl;
        try {
          for (let idx = 0; idx < files.length; idx += 1) {
            const origFile = files[idx];
            const prefix = files.length > 1 ? `(${idx + 1}/${files.length}) ` : "";
            const rawStemWithAlbum = origFile.name.replace(/\.[^.]+$/, "").trim();
            const hasBracketAlbum = /(?:\[[^\]]+\]|【[^】]+】)\s*$/.test(rawStemWithAlbum);
            const cleanStem = rawStemWithAlbum.replace(/\s*(?:\[[^\]]+\]|【[^】]+】)\s*$/g, "").trim();

            let uploadFile = origFile;
            const needCompress = shouldTranscodeAudio(origFile, state.autoCompressAudio);
            if (needCompress) {
              showUploadProgress(
                `${prefix}压缩音频 · ${origFile.name}`,
                0.02,
                `原始体积 ${fmtBytes(origFile.size)} → 正在解码…`,
              );
              uploadFile = await transcodeAudioToMp3(origFile, {
                signal: ctl.signal,
                onProgress: (r, detail) => {
                  // 压缩阶段占总进度条前 42%，上传阶段占后 58%
                  showUploadProgress(
                    `${prefix}压缩音频 · ${origFile.name}`,
                    r * 0.42,
                    `原 ${fmtBytes(origFile.size)} · ${detail}`,
                  );
                },
              });
            }

            const ext = (uploadFile.name.split(".").pop() || "mp3").toLowerCase().replace(/[^a-z0-9]/g, "");
            const safe = `${slugifyInput(cleanStem, "track")}-${String(Date.now()).slice(-4)}.${ext}`;
            const baseRatio = needCompress ? 0.42 : 0;
            const spanRatio = needCompress ? 0.58 : 1;

            showUploadProgress(
              `${prefix}正在上传 · ${uploadFile.name}`,
              baseRatio + 0.02,
              needCompress
                ? `已压至 ${fmtBytes(uploadFile.size)}（省 ${Math.max(0, Math.round((1 - uploadFile.size / origFile.size) * 100))}%），开始传输…`
                : `准备上传 ${fmtBytes(uploadFile.size)}…`,
            );

            const up = await state.store.uploadAsset(uploadFile, "audio", safe, {
              signal: ctl.signal,
              onProgress: ({ loaded, total, ratio, speedBps }) => {
                showUploadProgress(
                  `${prefix}正在上传 · ${uploadFile.name}`,
                  baseRatio + ratio * spanRatio,
                  `${fmtBytes(loaded)} / ${fmtBytes(total)} · ${fmtBytes(speedBps)}/s`,
                );
              },
            });

            localBlobMap.set(up.publicUrl, up.previewUrl);
            state.media.unshift(up);

            let artist = "";
            let title = cleanStem || "未命名曲目";
            if (cleanStem.includes(" - ")) {
              const parts = cleanStem.split(" - ");
              if (hasBracketAlbum) {
                // 诸如 "Closer - The Chainsmokers[Closer].flac" 的曲库导出格式：前为歌名、后为歌手
                title = parts[0].trim() || title;
                artist = parts.slice(1).join(" - ").trim();
              } else {
                artist = parts[0].trim();
                title = parts.slice(1).join(" - ").trim() || title;
              }
            }

            state.music.push({
              id: slugifyInput(title, "track") + "-" + String(Date.now()).slice(-4),
              title,
              artist,
              src: up.publicUrl,
              cover: "",
            });
            state.musicDirty = true;
            renderCanvas();
            const sizeNote = needCompress ? `（${fmtBytes(origFile.size)} → ${fmtBytes(uploadFile.size)}）` : "";
            toast(`已上传 ${title}${sizeNote}，请点右上角「保存更改」`, "ok", 3800);
          }
        } catch (err) {
          if (err?.name === "AbortError") toast("已取消音频上传", "warn", 2200);
          else toast(`音频上传失败：${err?.message || err}`, "error", 5000);
        } finally {
          hideUploadProgress();
        }
      };
      pickAud?.click();
      return;
    }

    if (t.closest("[data-create-music-link]")) {
      state.music.push({ id: `track-${Date.now().toString().slice(-4)}`, title: "新曲目", artist: "", src: "https://", cover: "" });
      state.musicDirty = true;
      renderCanvas();
      return;
    }

    const audBtn = t.closest("[data-audition-music]");
    if (audBtn) {
      const idx = Number(audBtn.dataset.auditionMusic);
      const track = state.music[idx];
      if (!track?.src) { toast("请先填写或上传音源地址", "warn"); return; }
      const resolved = resolveAssetUrl(track.src);
      if (previewAudio && previewAudio.dataset.trackIdx === String(idx) && !previewAudio.paused) {
        previewAudio.pause();
        audBtn.textContent = "试听";
        return;
      }
      if (previewAudio) previewAudio.pause();
      canvas.querySelectorAll("[data-audition-music]").forEach((b) => { b.textContent = "试听"; });
      previewAudio = new Audio(resolved);
      previewAudio.dataset.trackIdx = String(idx);
      previewAudio.addEventListener("ended", () => { audBtn.textContent = "试听"; });
      audBtn.textContent = "停止";
      previewAudio.play().catch((err) => {
        audBtn.textContent = "试听";
        toast(`试听失败：${err?.message || "无法播放该音源"}`, "error");
      });
      return;
    }

    const covBtn = t.closest("[data-music-cover]");
    if (covBtn) {
      const idx = Number(covBtn.dataset.musicCover);
      triggerUpload(false, "images", (up) => {
        if (state.music[idx]) {
          state.music[idx].cover = up.publicUrl;
          state.musicDirty = true;
          renderCanvas();
        }
      });
      return;
    }

    const moveM = t.closest("[data-move-music]");
    if (moveM) {
      const [i, d] = moveM.dataset.moveMusic.split(":").map(Number);
      const ni = i + d;
      if (ni >= 0 && ni < state.music.length) {
        if (previewAudio) { previewAudio.pause(); previewAudio = null; }
        const [item] = state.music.splice(i, 1);
        state.music.splice(ni, 0, item);
        state.musicDirty = true;
        renderCanvas();
      }
      return;
    }

    const rmMusic = t.closest("[data-rm-music]");
    if (rmMusic) {
      if (previewAudio) { previewAudio.pause(); previewAudio = null; }
      state.music.splice(Number(rmMusic.dataset.rmMusic), 1);
      state.musicDirty = true;
      renderCanvas();
      return;
    }

    if (t.closest("[data-gh-pull]")) {
      const raw = canvas.querySelector("[data-gh-url]")?.value?.trim();
      const p = state.projects[state.openProjIdx];
      if (!raw || !p) return;
      const m = /github\.com\/([^/]+\/[^/?#]+?)(?:\.git|\/)?$/i.exec(raw);
      const owner = state.siteConfig?.author?.github || REPO_OWNER;
      const slug = m ? m[1] : raw.includes("/") ? raw : `${owner}/${raw}`;
      toast(`正在读取 ${slug}…`, "busy", 0);
      try {
        const res = await fetch(`https://api.github.com/repos/${slug}`, { headers: state.store?.token ? { Authorization: `Bearer ${state.store.token}` } : {} });
        if (!res.ok) throw new Error("未找到仓库");
        const d = await res.json();
        p.name = d.name; p.slug = slugifyInput(d.name, "project"); p.repo = d.owner?.login === owner ? d.name : d.full_name;
        p.description = d.description || ""; p.summary = p.summary || (d.description || d.name).slice(0, 16); p.title = p.title || p.summary;
        p.language = d.language || "TypeScript"; p.stars = d.stargazers_count ?? 0;
        if (d.topics?.length) p.tags = d.topics.slice(0, 4);
        state.projectsDirty = true; renderCanvas(); toast(`已导入 ${d.full_name}`, "ok");
      } catch (err) { toast(`导入失败：${err.message}`, "error"); }
      return;
    }

    if (t.closest("[data-up-poster]")) {
      const p = state.projects[state.openProjIdx];
      triggerUpload(false, "posters", (up) => { p.poster = up.publicUrl; state.projectsDirty = true; renderCanvas(); });
      return;
    }

    if (t.closest("[data-gen-poster]")) {
      const p = state.projects[state.openProjIdx];
      const c = POSTER_PALETTES[Math.floor(Math.random() * POSTER_PALETTES.length)];
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 750" width="1200" height="750"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c[0]}"/><stop offset="0.5" stop-color="${c[1]}"/><stop offset="1" stop-color="${c[2]}"/></linearGradient></defs><rect width="1200" height="750" fill="url(#g)"/></svg>`;
      const name = `${slugifyInput(p.slug || p.name, "poster")}-${String(Date.now()).slice(-4)}.svg`;
      const up = await state.store.uploadAsset(new File([svg], name, { type: "image/svg+xml" }), "posters", name);
      localBlobMap.set(up.publicUrl, up.previewUrl); state.media.unshift(up); p.poster = up.publicUrl; state.projectsDirty = true; renderCanvas(); toast("已生成渐变封面", "ok");
      return;
    }

    if (t.closest("[data-up-video]")) {
      const p = state.projects[state.openProjIdx];
      triggerUpload(true, "media", async (up) => {
        const dur = await measureVideoDuration(up.previewUrl);
        p.video = up.publicUrl; if (dur) p.duration = dur; p.category = "video"; state.projectsDirty = true; renderCanvas();
      });
      return;
    }

    if (t.closest("[data-up-logo]")) {
      triggerUpload(false, "images", (up) => {
        setByPath(state.siteConfig, "logo", up.publicUrl);
        state.siteDirty = true;
        syncWorkspaceLogo();
        renderCanvas();
        syncTopbar();
      });
      return;
    }

    if (t.closest("[data-up-avatar]")) {
      triggerUpload(false, "images", (up) => {
        setByPath(state.siteConfig, "author.avatar", up.publicUrl);
        state.siteDirty = true;
        renderCanvas();
        syncTopbar();
      });
      return;
    }

    if (t.closest("[data-add-pick]")) {
      ensureHomePicks().push({ domain: "", title: "新收藏", description: "", href: "https://" });
      state.siteDirty = true;
      renderCanvas();
      syncTopbar();
      return;
    }

    const movePick = t.closest("[data-move-pick]");
    if (movePick) {
      const [rawIdx, rawDir] = movePick.dataset.movePick.split(":");
      const idx = Number(rawIdx);
      const next = idx + Number(rawDir);
      const list = ensureHomePicks();
      if (next >= 0 && next < list.length) {
        const [picked] = list.splice(idx, 1);
        list.splice(next, 0, picked);
        state.siteDirty = true;
        renderCanvas();
        syncTopbar();
      }
      return;
    }

    const rmPick = t.closest("[data-rm-pick]");
    if (rmPick) {
      ensureHomePicks().splice(Number(rmPick.dataset.rmPick), 1);
      state.siteDirty = true;
      renderCanvas();
      syncTopbar();
      return;
    }

    if (t.closest("[data-add-tech]")) {
      ensureTechStack().push({ icon: "code", name: "新技术", level: "日常使用" });
      state.siteDirty = true;
      renderCanvas();
      syncTopbar();
      return;
    }

    const moveTech = t.closest("[data-move-tech]");
    if (moveTech) {
      const [rawIdx, rawDir] = moveTech.dataset.moveTech.split(":");
      const idx = Number(rawIdx);
      const next = idx + Number(rawDir);
      const list = ensureTechStack();
      if (next >= 0 && next < list.length) {
        const [picked] = list.splice(idx, 1);
        list.splice(next, 0, picked);
        state.siteDirty = true;
        renderCanvas();
        syncTopbar();
      }
      return;
    }

    const rmTech = t.closest("[data-rm-tech]");
    if (rmTech) {
      ensureTechStack().splice(Number(rmTech.dataset.rmTech), 1);
      state.siteDirty = true;
      renderCanvas();
      syncTopbar();
      return;
    }

    if (t.closest("[data-clear-logo]")) {
      setByPath(state.siteConfig, "logo", "");
      state.siteDirty = true;
      syncWorkspaceLogo();
      renderCanvas();
      syncTopbar();
      return;
    }

    if (t.closest("[data-up-share-img]")) {
      triggerUpload(false, "images", (up) => {
        setByPath(state.siteConfig, "share.image", up.publicUrl);
        setByPath(state.siteConfig, "share.mode", "custom");
        state.siteDirty = true;
        renderCanvas();
        syncTopbar();
      });
      return;
    }

    if (t.closest("[data-clear-share-img]")) {
      setByPath(state.siteConfig, "share.image", "");
      setByPath(state.siteConfig, "share.mode", "homepage");
      state.siteDirty = true;
      renderCanvas();
      syncTopbar();
      return;
    }

    if (t.closest("[data-media-up-img]")) { triggerUpload(false, "images", () => renderCanvas()); return; }
    if (t.closest("[data-media-up-vid]")) { triggerUpload(true, "media", () => renderCanvas()); return; }

    const copyBtn = t.closest("[data-copy-path]");
    if (copyBtn) { await navigator.clipboard.writeText(copyBtn.dataset.copyPath); toast("已复制", "ok", 1600); return; }

    const fmt = t.closest("[data-fmt]");
    if (fmt) {
      const area = canvas.querySelector("[data-doc-body]");
      if (!area) return;
      const cmd = fmt.dataset.fmt;
      if (cmd === "image") {
        triggerUpload(false, "images", (up) => {
          const pos = area.selectionStart ?? area.value.length;
          area.setRangeText(`\n![${up.name}](${up.publicUrl})\n`, pos, pos, "end");
          area.dispatchEvent(new Event("input", { bubbles: true }));
        });
        return;
      }
      const s = area.selectionStart ?? 0; const end = area.selectionEnd ?? 0; const sel = area.value.slice(s, end);
      const map = {
        h2: ["\n## ", "\n", "二级标题"],
        h3: ["\n### ", "\n", "三级标题"],
        bold: ["**", "**", "粗体文本"],
        italic: ["*", "*", "斜体文本"],
        strike: ["~~", "~~", "删除线文本"],
        mark: ["==", "==", "重点高亮"],
        code: ["`", "`", "code"],
        codeblock: ['\n```ts title="example.ts" ln {2}\n', "\n```\n", "// 在这里编写代码\nconst greeting = 'Hello YoonGlass';"],
        table: ["\n| 字段 | 说明 | 备注 |\n| :--- | :---: | ---: |\n| ", " | 居中对齐 | 右对齐 |\n| 示例 | 支持 `行内代码` | 100% |\n", "左对齐"],
        task: ["\n- [x] 已完成事项\n- [ ] ", "\n", "待办事项"],
        quote: ["\n> ", "\n", "引用正文"],
        alert: ["\n> [!TIP] 小贴士\n> ", "\n", "在这里写下重点提示或避坑指南。"],
        details: ["\n:::details[点击展开详细内容]\n", "\n:::\n", "这里可以放长日志、配置清单或补充说明。"],
        math: ["\n$$\n", "\n$$\n", "E = mc^2, \\quad \\int_0^1 x^2 \\, dx = \\frac{1}{3}"],
        mermaid: ["\n```mermaid\n", "\n```\n", "flowchart LR\n  A[输入 Markdown] --> B{解析引擎}\n  B --> C[表格 / 公式 / 图表]"],
        footnote: ["正文中引用脚注[^1]\n\n[^1]: ", "\n", "这里填写脚注补充说明。"],
        hr: ["\n---\n", "", ""],
      };
      const [pre, suf, ph] = map[cmd] || ["", "", ""];
      area.setRangeText(`${pre}${sel || ph}${suf}`, s, end, "select");
      area.focus(); area.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }, { signal });

  canvas?.addEventListener("input", (e) => {
    const t = e.target;
    if (t.matches("[data-db-search]")) {
      state.search = t.value;
      const pos = t.selectionStart;
      renderCanvas();
      const next = canvas.querySelector("[data-db-search]");
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      return;
    }

    if (state.openDocId) {
      const doc = state.docs.find((d) => d.id === state.openDocId);
      if (!doc) return;
      if (t.matches("[data-doc-title]")) {
        doc.meta.title = t.value.replace(/\r?\n/g, " ");
        t.style.height = "auto";
        t.style.height = `${t.scrollHeight}px`;
      }
      else if (t.matches("[data-doc-date]")) { if (doc.kind === "pages") doc.meta.updated = t.value; else doc.meta.date = t.value; }
      else if (t.matches("[data-doc-cat]")) doc.meta.category = t.value;
      else if (t.matches("[data-doc-tags]")) doc.meta.tags = t.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
      else if (t.matches("[data-doc-desc]")) doc.meta.description = t.value;
      else if (t.matches("[data-doc-slug]")) doc.slug = t.value.trim();
      else if (t.matches("[data-doc-draft]")) doc.meta.draft = t.checked;
      else if (t.matches("[data-doc-body]")) {
        doc.body = t.value;
        t.style.height = "auto";
        t.style.height = `${Math.max(420, t.scrollHeight)}px`;
        if (state.splitPreview) refreshDocPreview(doc);
      }
      doc.dirty = true;
      syncTopbar();
      return;
    }

    if (state.openProjIdx != null) {
      const p = state.projects[state.openProjIdx];
      if (!p) return;
      if (t.dataset.pf) p[t.dataset.pf] = t.value;
      else if (t.matches("[data-pf-tags]")) p.tags = t.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
      else if (t.matches("[data-pf-feat]")) p.featured = t.checked;
      state.projectsDirty = true;
      syncTopbar();
      return;
    }

    if (t.matches("[data-tf-feat]")) {
      const idx = Number(t.dataset.tfFeat);
      if (state.tools[idx]) {
        state.tools[idx].featured = t.checked;
        state.toolsDirty = true;
        syncTopbar();
      }
      return;
    }

    if (t.dataset.tf) {
      const [idx, key] = t.dataset.tf.split(":");
      const target = state.tools[Number(idx)];
      if (target) {
        target[key] = key === "tags" ? t.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean) : t.value;
        state.toolsDirty = true;
        syncTopbar();
      }
      return;
    }

    if (t.dataset.mf) {
      const [idx, key] = t.dataset.mf.split(":");
      const target = state.music[Number(idx)];
      if (target) {
        target[key] = t.value;
        state.musicDirty = true;
        syncTopbar();
      }
      return;
    }

    if (t.dataset.pcat) {
      const [idx, key] = t.dataset.pcat.split(":");
      const cats = ensureProjectCategories();
      const target = cats[Number(idx)];
      if (target) {
        if (key === "id") {
          const oldId = target.id;
          const nextId = t.value.trim();
          target.id = nextId;
          if (oldId && nextId && oldId !== nextId) {
            let migrated = false;
            state.projects.forEach((p) => {
              if (p.category === oldId) {
                p.category = nextId;
                migrated = true;
              }
            });
            if (migrated) state.projectsDirty = true;
          }
        } else {
          target[key] = t.value;
        }
        state.siteDirty = true;
        syncTopbar();
      }
      return;
    }

    if (t.dataset.pickf) {
      const [idx, key] = t.dataset.pickf.split(":");
      const list = ensureHomePicks();
      const target = list[Number(idx)];
      if (target) {
        target[key] = t.value;
        state.siteDirty = true;
        syncTopbar();
      }
      return;
    }

    if (t.dataset.techf) {
      const [idx, key] = t.dataset.techf.split(":");
      const list = ensureTechStack();
      const target = list[Number(idx)];
      if (target) {
        target[key] = t.value;
        state.siteDirty = true;
        syncTopbar();
      }
      return;
    }

    if (t.dataset.navf) {
      const [idx, key] = t.dataset.navf.split(":");
      const nav = ensureNavItems();
      const target = nav[Number(idx)];
      if (target) {
        target[key] = t.value;
        state.siteDirty = true;
        syncTopbar();
      }
      return;
    }

    if (t.dataset.sf) {
      const key = t.dataset.sf;
      const val = t.tagName === "TEXTAREA" ? t.value.replace(/\r?\n/g, " ") : t.value;
      setByPath(state.siteConfig, key, val);
      if (key === "author.github") setByPath(state.siteConfig, "social.github", `https://github.com/${val.trim()}`);
      if (key === "author.email") setByPath(state.siteConfig, "social.email", `mailto:${val.trim()}`);
      if (key === "author.avatar") {
        const avBox = canvas.querySelector("[data-avatar-preview]");
        if (avBox) {
          const curAv = (getByPath(state.siteConfig, "author.avatar") || "").trim();
          avBox.innerHTML = curAv
            ? `<img src="${esc(resolveAssetUrl(curAv))}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" />`
            : esc(getByPath(state.siteConfig, "author.initials") || "Y");
        }
      }
      if (key === "logo" || key === "author.initials") {
        syncWorkspaceLogo();
        const prevBox = canvas.querySelector("[data-logo-preview]");
        if (prevBox) {
          const curLogo = (getByPath(state.siteConfig, "logo") || "").trim();
          prevBox.innerHTML = curLogo
            ? `<img src="${esc(resolveAssetUrl(curLogo))}" alt="" style="width:100%;height:100%;object-fit:cover;display:block" />`
            : esc(getByPath(state.siteConfig, "author.initials") || "Y");
        }
      }
      if (t.classList.contains("n-db-lead-input")) {
        t.style.height = "auto";
        t.style.height = `${t.scrollHeight}px`;
      }
      if (
        key.startsWith("share.") ||
        key === "title" ||
        key === "tagline" ||
        key === "description" ||
        key === "footerBio" ||
        key === "logo"
      ) {
        const shareBox = canvas.querySelector("[data-share-preview-box]");
        if (shareBox) shareBox.innerHTML = renderSharePreviewHtml();
      }
      state.siteDirty = true;
      syncTopbar();
    }
  }, { signal });

  // 正文区粘贴截图直传
  canvas?.addEventListener("paste", (e) => {
    const area = e.target.closest?.("[data-doc-body]");
    if (!area || !state.store) return;
    const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === "file" && i.type.startsWith("image/")).map((i) => i.getAsFile()).filter(Boolean);
    if (!files.length) return;
    e.preventDefault();
    state.pendingUploadHandler = async (list) => {
      for (const f of list) {
        const ext = (f.name.split(".").pop() || "png").toLowerCase();
        const safe = `${todayIso().replace(/-/g, "")}-${String(Date.now()).slice(-4)}.${ext}`;
        toast(`正在上传粘贴图片…`, "busy", 0);
        const up = await state.store.uploadAsset(f, "images", safe);
        localBlobMap.set(up.publicUrl, up.previewUrl);
        state.media.unshift(up);
        const pos = area.selectionStart ?? area.value.length;
        area.setRangeText(`\n![image](${up.publicUrl})\n`, pos, pos, "end");
        area.dispatchEvent(new Event("input", { bubbles: true }));
        toast("图片已插入", "ok");
      }
    };
    state.pendingUploadHandler(files);
  }, { signal });

  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveCurrent();
      return;
    }
    // 编辑正文时按 Tab 键插入两个空格，方便编写嵌套列表与缩进代码
    if (e.key === "Tab" && e.target instanceof HTMLTextAreaElement && e.target.matches("[data-doc-body]")) {
      e.preventDefault();
      const area = e.target;
      const start = area.selectionStart ?? 0;
      const end = area.selectionEnd ?? 0;
      area.setRangeText("  ", start, end, "end");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }, { signal });

  // ──── 登录与恢复连接 ────
  async function connect(store) {
    toast("正在读取工作区…", "busy", 0);
    try {
      const prof = await store.loadProfile();
      const d = await store.listAll(seedBundle);
      d.siteConfig = mergeDefaults(d.siteConfig, seedBundle.site);
      Object.assign(state, { store, ...d, projectsDirty: false, toolsDirty: false, musicDirty: false, siteDirty: false });
      const nameEl = $("[data-user-name]");
      const avEl = $("[data-user-avatar]");
      if (nameEl) nameEl.textContent = prof.name;
      if (avEl && prof.avatar) avEl.outerHTML = `<img src="${esc(prof.avatar)}" alt="" width="20" height="20" />`;
      authGate.hidden = true;
      renderCanvas();
      toast("工作区已同步", "ok", 1800);
    } catch (err) {
      authGate.hidden = false;
      toast(`连接失败：${err?.message || err}`, "error", 4500);
    }
  }

  $("[data-login-github]")?.addEventListener("click", () => {
    const popup = window.open("/api/auth?provider=github&scope=repo", "notion_oauth", "width=600,height=680");
    if (!popup) { toast("请允许登录弹窗", "warn"); return; }
    const onMsg = (ev) => {
      if (ev.origin !== location.origin || typeof ev.data !== "string") return;
      if (ev.data === "authorizing:github") { popup.postMessage("authorizing:github", ev.origin); return; }
      const m = /^authorization:github:(success|error):(.+)$/.exec(ev.data);
      if (!m) return;
      window.removeEventListener("message", onMsg);
      const p = JSON.parse(m[2]);
      if (m[1] === "success" && p.token) { localStorage.setItem(TOKEN_KEY, p.token); connect(new GitHubStore(p.token)); }
      else toast(`登录失败：${p.error || ""}`, "error");
    };
    window.addEventListener("message", onMsg, { signal });
  }, { signal });

  const isLocal = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  const devBtn = $("[data-login-dev]");
  const ghBtn = $("[data-login-github]");

  const localBtn = $("[data-login-local]");
  if (localBtn) {
    localBtn.hidden = !isLocal || !("showDirectoryPicker" in window);
    localBtn.addEventListener("click", async () => {
      try {
        sessionStorage.removeItem("yoonkee.notion.manual_logout");
        connect(new LocalFolderStore(await window.showDirectoryPicker({ mode: "readwrite" })));
      } catch {}
    }, { signal });
  }

  const demoBtn = $("[data-login-demo]");
  if (demoBtn) {
    demoBtn.hidden = !isLocal;
    demoBtn.addEventListener("click", () => {
      sessionStorage.removeItem("yoonkee.notion.manual_logout");
      connect({
        mode: "demo",
        async loadProfile() { return { name: "沙盒演示（不写磁盘）", login: "demo", avatar: "" }; },
        async listAll(seed) {
          return {
            docs: (seed.docs || []).map((i) => buildEntryFromRaw(i.path, serializeMarkdownDoc(i.path.includes("/notes/") ? "notes" : i.path.includes("/pages/") ? "pages" : "posts", i, i.body), "demo")),
            media: [],
            projects: JSON.parse(JSON.stringify(seed.projects || [])), projectsSha: "demo",
            tools: JSON.parse(JSON.stringify(seed.tools || [])), toolsSha: "demo",
            music: JSON.parse(JSON.stringify(seed.music || [])), musicSha: "demo",
            siteConfig: JSON.parse(JSON.stringify(seed.site || {})), siteSha: "demo",
          };
        },
        async saveFile() { return { sha: "demo" }; },
        async deleteFile() {},
        async uploadAsset(f, b, name) { return { name, bucket: b, isVideo: /\.(mp4|webm|mov)$/i.test(name), isAudio: /\.(mp3|m4a|aac|ogg|wav|flac|opus)$/i.test(name), path: `public/${b}/${name}`, sha: "demo", publicUrl: `/${b}/${name}`, previewUrl: URL.createObjectURL(f) }; },
      });
    }, { signal });
  }

  $("[data-token-connect]")?.addEventListener("click", () => {
    const tk = $("[data-token-input]")?.value?.trim();
    if (tk) {
      sessionStorage.setItem("yoonkee.notion.prefer_github", "1");
      sessionStorage.removeItem("yoonkee.notion.manual_logout");
      localStorage.setItem(TOKEN_KEY, tk);
      connect(new GitHubStore(tk));
    }
  }, { signal });

  $("[data-logout]")?.addEventListener("click", () => {
    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem("yoonkee.notion.prefer_github");
    sessionStorage.setItem("yoonkee.notion.manual_logout", "1");
    state.store = null;
    authGate.hidden = false;
  }, { signal });

  (async () => {
    const hasHmrBridge = await probeLocalDevServer();
    if (devBtn && hasHmrBridge) {
      devBtn.hidden = false;
      ghBtn?.classList.remove("is-solid");
      devBtn.addEventListener("click", () => {
        sessionStorage.removeItem("yoonkee.notion.prefer_github");
        sessionStorage.removeItem("yoonkee.notion.manual_logout");
        connect(new LocalDevServerStore());
      }, { signal });
    }
    const manualLogout = sessionStorage.getItem("yoonkee.notion.manual_logout") === "1";
    const preferGh = sessionStorage.getItem("yoonkee.notion.prefer_github") === "1";
    if (hasHmrBridge && !preferGh && !manualLogout) {
      connect(new LocalDevServerStore());
      return;
    }
    const tk = !manualLogout ? await recoverExistingToken() : null;
    if (tk) connect(new GitHubStore(tk));
    else authGate.hidden = false;
  })();
}

bootNotionAdmin();
