// 前后台共用的按需 Mermaid 矢量图表渲染运行时
// - 页面无 [data-mermaid] 节点时绝不加载 mermaid，普通文章零额外 JS 开销
// - 自动响应博客 24 小时昼夜主题（data-ink）及后台工作区深浅主题（data-theme）

let mermaidPromise = null;
let renderSeq = 0;

function isDarkMode() {
  const root = document.documentElement;
  if (root.classList.contains("is-notion")) {
    return root.dataset.theme === "dark";
  }
  return root.dataset.ink === "light" || root.dataset.theme === "dark";
}

async function getMermaid(dark) {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid").then((m) => m.default || m);
  }
  const mermaid = await mermaidPromise;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    fontFamily: "var(--sans), system-ui, -apple-system, sans-serif",
    theme: "base",
    themeVariables: dark
      ? {
          darkMode: true,
          background: "transparent",
          primaryColor: "#253145",
          primaryTextColor: "#eef2f8",
          primaryBorderColor: "#5e89c4",
          secondaryColor: "#222938",
          secondaryTextColor: "#dde6f5",
          secondaryBorderColor: "#4b5f80",
          tertiaryColor: "#1d222e",
          lineColor: "#8ea8cc",
          textColor: "#e6ecf5",
          mainBkg: "#232b3a",
          nodeBorder: "#5e89c4",
          clusterBkg: "rgba(94, 137, 196, 0.10)",
          clusterBorder: "rgba(142, 168, 204, 0.36)",
          edgeLabelBackground: "#1b202b",
          actorBkg: "#253145",
          actorBorder: "#6893ce",
          actorTextColor: "#eef2f8",
          signalColor: "#9ab4d8",
          labelBoxBkgColor: "#1f2634",
          noteBkgColor: "#2e2a1e",
          noteBorderColor: "#c49a3c",
          noteTextColor: "#f4e6c2",
        }
      : {
          darkMode: false,
          background: "transparent",
          primaryColor: "#eef4fb",
          primaryTextColor: "#1c2432",
          primaryBorderColor: "#5482b8",
          secondaryColor: "#f4f2ec",
          secondaryTextColor: "#24292f",
          secondaryBorderColor: "#9aa5b4",
          tertiaryColor: "#f8f7f3",
          lineColor: "#5a6b82",
          textColor: "#1f2328",
          mainBkg: "#f4f7fb",
          nodeBorder: "#5482b8",
          clusterBkg: "rgba(84, 130, 184, 0.07)",
          clusterBorder: "rgba(84, 130, 184, 0.34)",
          edgeLabelBackground: "#f8f7f4",
          actorBkg: "#eef4fb",
          actorBorder: "#5482b8",
          actorTextColor: "#1c2432",
          signalColor: "#4c5c72",
          labelBoxBkgColor: "#f4f6f9",
          noteBkgColor: "#fdf8e8",
          noteBorderColor: "#d4a63a",
          noteTextColor: "#4c3b11",
        },
  });
  return mermaid;
}

function bindMermaidControls(block, signal) {
  if (block.dataset.mermaidBound === "1") return;
  block.dataset.mermaidBound = "1";
  const toggleBtn = block.querySelector("[data-mermaid-toggle]");
  const stage = block.querySelector("[data-mermaid-stage]");
  const sourcePre = block.querySelector(".mermaid-source");
  if (!toggleBtn || !stage || !sourcePre) return;

  toggleBtn.addEventListener(
    "click",
    () => {
      const showingSource = !sourcePre.hidden;
      sourcePre.hidden = showingSource;
      stage.hidden = !showingSource;
      toggleBtn.textContent = showingSource ? "源码" : "图表";
      toggleBtn.classList.toggle("is-active", !showingSource);
    },
    signal ? { signal } : undefined,
  );
}

/** 扫描并渲染指定容器内的全部 Mermaid 图表块 */
export async function renderMermaidBlocks(root = document, { signal, force = false } = {}) {
  const blocks = [...root.querySelectorAll("[data-mermaid]")];
  if (!blocks.length) return;

  const dark = isDarkMode();
  const themeKey = dark ? "dark" : "light";
  const pending = blocks.filter((b) => {
    bindMermaidControls(b, signal);
    return force || b.dataset.mermaidTheme !== themeKey;
  });
  if (!pending.length) return;

  let mermaid;
  try {
    mermaid = await getMermaid(dark);
  } catch (err) {
    for (const block of pending) {
      const stage = block.querySelector("[data-mermaid-stage]");
      if (stage) {
        stage.innerHTML = `<div class="mermaid-error">Mermaid 渲染模块加载失败：${String(err?.message || err)}</div>`;
      }
    }
    return;
  }

  for (const block of pending) {
    if (signal?.aborted) return;
    const stage = block.querySelector("[data-mermaid-stage]");
    const codeEl = block.querySelector(".mermaid-source code");
    if (!stage || !codeEl) continue;
    const src = (codeEl.textContent || "").trim();
    if (!src) continue;

    renderSeq += 1;
    const id = `yk-mermaid-${renderSeq}`;
    try {
      const { svg, bindFunctions } = await mermaid.render(id, src);
      if (signal?.aborted) return;
      stage.innerHTML = svg;
      const svgEl = stage.querySelector("svg");
      if (svgEl) {
        svgEl.removeAttribute("height");
        svgEl.style.maxWidth = "100%";
        svgEl.style.height = "auto";
      }
      bindFunctions?.(stage);
      block.dataset.mermaidTheme = themeKey;
    } catch (err) {
      // 清理 mermaid 在语法报错时可能残留在 body 下的临时节点
      document.getElementById(`d${id}`)?.remove();
      const msg = String(err?.message || err || "语法解析错误").replace(/</g, "&lt;");
      stage.innerHTML = `<div class="mermaid-error"><strong>Mermaid 图表语法错误</strong><pre>${msg}</pre></div>`;
      block.dataset.mermaidTheme = themeKey;
    }
  }
}

/** 前台文章页自动挂载 Mermaid 懒加载与昼夜主题联动重绘 */
export function setupMermaid(signal) {
  if (!document.querySelector("[data-mermaid]")) return;
  void renderMermaidBlocks(document, { signal });

  let lastDark = isDarkMode();
  const onThemeChange = () => {
    const nextDark = isDarkMode();
    if (nextDark === lastDark) return;
    lastDark = nextDark;
    void renderMermaidBlocks(document, { signal, force: true });
  };
  window.addEventListener("inkchange", onThemeChange, { signal });
  window.addEventListener("skychange", onThemeChange, { signal });
}
