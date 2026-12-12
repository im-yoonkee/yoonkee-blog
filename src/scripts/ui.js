import { mountCelestial } from "./celestial.js";
import { setupUnfurl } from "./unfurl.js";
import { mountBgmPlayer } from "./bgm.js";
import { mountGlass } from "./glass.js";
import { setupLightbox } from "./lightbox.js";
import { setupMermaid } from "./mermaid-runtime.js";
import { KEY_EN_MAP, PHRASE_EN_MAP, TERM_EN_MAP, getSavedLang } from "../lib/i18n";
import { mountAutoTranslateObserver, syncAutoPageTranslation } from "../lib/auto-translate";

const EN_MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const EN_MONTHS_FULL = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const ABOUT_PROSE_EN_HTML = `<h2>Why I Write</h2>
<p>Every framework's starter demo works out of the box. Yet the moment a real requirement shifts, it is easy to lose track of which layer to touch. Writing things down lets my future self trace why a decision was made — rather than leaving behind nothing more than a working repository.</p>
<p>So you won't find hot-take news here. If a single post clearly unpacks one agent loop, one architectural trade-off, one real pitfall, or one small utility built along the way, it has done its job.</p>
<h2>About This Site</h2>
<p>This blog runs with zero external databases: every post, project, and setting lives inside a single GitHub repository, statically generated with Astro and served at the edge via Cloudflare Workers. Whenever free time allows, I keep adding new experiments and notes to this quiet corner.</p>`;

function applyDomI18n() {
  const lang = getSavedLang();
  const isEn = lang === "en";
  document.documentElement.dataset.lang = lang;
  document.documentElement.lang = isEn ? "en" : "zh-CN";

  // 1. 显式键值节点 [data-i18n]
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    if (el.dataset.zhOrig === undefined) el.dataset.zhOrig = el.textContent || "";
    const key = el.getAttribute("data-i18n") || "";
    if (isEn && KEY_EN_MAP[key]) {
      el.textContent = KEY_EN_MAP[key];
    } else if (!isEn) {
      el.textContent = el.dataset.zhOrig;
    }
  });

  // 2. 界面常见词汇与描述自动双语映射（保留自定义中文原样恢复）
  const selectors = [
    ".page-title",
    ".page-lead",
    ".hero h1",
    ".hero .lede",
    ".actions .btn",
    ".home-actions .btn-pill-label",
    ".section-head h2",
    ".section-head .text-link",
    ".board-head h2",
    ".board-head .text-link",
    ".post-list .meta-side",
    ".editorial-cat",
    ".editorial-title",
    ".editorial-excerpt",
    ".pick-title",
    ".pick-desc",
    ".badge",
    ".pill",
    ".gh-repo-desc",
    ".unfurl-kicker",
    ".tool-item-copy h2",
    ".tool-item-copy p",
    ".about-headline span:not(.about-sep)",
    ".about-bio",
    ".tech-copy span",
    ".copy-label",
    ".copy-done",
    ".empty",
  ].join(",");

  document.querySelectorAll(selectors).forEach((el) => {
    if (el.hasAttribute("data-i18n")) return;
    if (el.children.length > 0) return;
    if (el.dataset.zhOrig === undefined) el.dataset.zhOrig = el.textContent || "";
    const orig = el.dataset.zhOrig.trim();
    if (!orig) return;
    const countMatch = /^(?:共\s*)?(\d+)\s*篇$/.exec(orig);
    const matchedStatic =
      orig === "复制" ||
      orig === "已复制" ||
      Boolean(TERM_EN_MAP[orig]) ||
      Boolean(PHRASE_EN_MAP[orig]) ||
      Boolean(countMatch);

    if (!matchedStatic) return;
    el.dataset.staticI18n = "1";

    if (isEn) {
      if (orig === "复制") el.textContent = "Copy";
      else if (orig === "已复制") el.textContent = "Copied";
      else if (TERM_EN_MAP[orig]) el.textContent = TERM_EN_MAP[orig];
      else if (PHRASE_EN_MAP[orig]) el.textContent = PHRASE_EN_MAP[orig];
      else if (countMatch) {
        const n = Number(countMatch[1]);
        el.textContent = `${n} ${n === 1 ? "post" : "posts"}`;
      }
    } else {
      el.textContent = el.dataset.zhOrig;
    }
  });

  // 2.5 输入框 placeholder 双语同步
  document.querySelectorAll("[data-placeholder-en]").forEach((el) => {
    if (el.dataset.zhPlaceholder === undefined) {
      el.dataset.zhPlaceholder = el.getAttribute("placeholder") || "";
    }
    el.setAttribute(
      "placeholder",
      isEn ? el.getAttribute("data-placeholder-en") || "" : el.dataset.zhPlaceholder,
    );
  });

  // 3. 日期标签中英格式化（排除首页实时时钟 #clock-time）
  document.querySelectorAll("time[datetime]:not(#clock-time)").forEach((el) => {
    if (el.dataset.zhOrig === undefined) el.dataset.zhOrig = el.textContent || "";
    if (!isEn) {
      el.textContent = el.dataset.zhOrig;
      return;
    }
    const d = new Date(el.getAttribute("datetime") || "");
    if (Number.isNaN(d.getTime())) return;
    const m = EN_MONTHS_SHORT[d.getUTCMonth()];
    const day = d.getUTCDate();
    if (el.closest(".timeline")) {
      el.textContent = `${m} ${String(day).padStart(2, "0")}`;
    } else {
      el.textContent = `${m} ${day}, ${d.getUTCFullYear()}`;
    }
  });

  // 4. 归档页月份标题（如“12 月” <-> “December”）
  document.querySelectorAll(".month h3").forEach((el) => {
    if (el.dataset.zhOrig === undefined) el.dataset.zhOrig = el.textContent || "";
    if (!isEn) {
      el.textContent = el.dataset.zhOrig;
      return;
    }
    const mMatch = /^(\d{1,2})\s*月$/.exec(el.dataset.zhOrig.trim());
    if (mMatch) {
      const idx = Number(mMatch[1]) - 1;
      if (EN_MONTHS_FULL[idx]) el.textContent = EN_MONTHS_FULL[idx];
    }
  });

  // 5. 关于页总字数单位（1.2w <-> 12k）与默认随笔正文切换
  document.querySelectorAll("[data-word-count]").forEach((el) => {
    if (el.dataset.zhOrig === undefined) el.dataset.zhOrig = el.textContent || "";
    if (!isEn) {
      el.textContent = el.dataset.zhOrig;
      return;
    }
    const n = Number(el.getAttribute("data-word-count") || 0);
    if (n >= 1000) el.textContent = `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  });

  const aboutProse = document.querySelector(".about-prose");
  if (aboutProse) {
    if (aboutProse.dataset.zhHtml === undefined) {
      aboutProse.dataset.zhHtml = aboutProse.innerHTML;
    }
    if (aboutProse.dataset.zhHtml.includes("为什么写")) {
      aboutProse.setAttribute("data-no-translate", "");
      if (isEn) {
        aboutProse.innerHTML = ABOUT_PROSE_EN_HTML;
      } else {
        aboutProse.innerHTML = aboutProse.dataset.zhHtml;
      }
    } else {
      aboutProse.removeAttribute("data-no-translate");
    }
  }

  // 6. 触发全站动态内容（长文章正文、标题、摘要、推文与异步工具面板）双向自动互译
  syncAutoPageTranslation();
}

function setupProgress(signal) {
  const bar = document.querySelector(".read-progress span");
  const article = document.querySelector("[data-progress]");
  if (!bar || !article) return;
  const tick = () => {
    const start = article.getBoundingClientRect().top + window.scrollY;
    const height = article.offsetHeight - window.innerHeight * 0.4;
    const seen = window.scrollY - start + 80;
    const value = height <= 0 ? 0 : Math.min(1, Math.max(0, seen / height));
    bar.style.transform = `scaleX(${value})`;
  };
  tick();
  document.addEventListener("scroll", tick, { passive: true, signal });
  window.addEventListener("resize", tick, { signal });
}

function setupToc(signal) {
  document.querySelectorAll("[data-toc]").forEach((toc) => {
    const links = [...toc.querySelectorAll("a")];
    const bar = toc.querySelector(".toc-bar");
    const heads = links
      .map((link) => document.getElementById(decodeURIComponent(link.getAttribute("href")?.slice(1) || "")))
      .filter(Boolean);
    if (!links.length || !heads.length) return;
    const place = (id) => {
      links.forEach((link) => link.classList.toggle("is-active", link.getAttribute("href") === `#${id}`));
      const active = toc.querySelector("a.is-active");
      if (bar && active) bar.style.transform = `translateY(${active.offsetTop + 8}px)`;
    };
    const onScroll = () => {
      const line = window.scrollY + 120;
      let current = heads[0];
      heads.forEach((head) => {
        if (head.offsetTop <= line) current = head;
      });
      if (current) place(current.id);
    };
    onScroll();
    document.addEventListener("scroll", onScroll, { passive: true, signal });
    links.forEach((link) => {
      link.addEventListener(
        "click",
        (ev) => {
          const id = decodeURIComponent(link.getAttribute("href")?.slice(1) || "");
          const target = id ? document.getElementById(id) : null;
          if (!target) return;
          ev.preventDefault();
          const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
          target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
          history.replaceState(history.state, "", `#${encodeURIComponent(id)}`);
        },
        { signal },
      );
    });
  });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-999px";
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
}

function setupCopy(signal) {
  document.querySelectorAll(".copy").forEach((button) => {
    if (button.dataset.bound) return;
    button.dataset.bound = "1";
    button.addEventListener("click", async () => {
      const pre = button.closest(".codeblock, .mermaid-block")?.querySelector("pre");
      const direct = button.dataset.copyText;
      const text = direct || pre?.innerText || "";
      if (!text) return;
      await copyText(text);
      button.classList.add("is-done");
      window.setTimeout(() => button.classList.remove("is-done"), 1600);
    }, { signal });
  });
  document.querySelectorAll("[data-copy-link]").forEach((button) => {
    button.addEventListener("click", async () => {
      await copyText(location.href);
      const label = button.querySelector("strong");
      const isEn = document.documentElement.dataset.lang === "en";
      if (label) label.textContent = isEn ? "Copied" : "已复制";
      window.setTimeout(() => {
        if (label) {
          const curEn = document.documentElement.dataset.lang === "en";
          label.textContent = curEn ? "Copy link" : "复制链接";
        }
      }, 1600);
    }, { signal });
  });
}

function frameIsFlat(video) {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 12;
    canvas.height = 12;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(video, 0, 0, 12, 12);
    const data = ctx.getImageData(0, 0, 12, 12).data;
    let min = 255;
    let max = 0;
    for (let i = 0; i < data.length; i += 4) {
      const y = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      if (y < min) min = y;
      if (y > max) max = y;
    }
    return max - min < 12;
  } catch {
    return false;
  }
}

function setupVideo(signal) {
  const dialog = document.getElementById("video-dialog");
  const video = dialog?.querySelector("video");
  const fallback = dialog?.querySelector("[data-video-fallback]");
  const poster = dialog?.querySelector("[data-video-poster]");
  if (!dialog || !video || !fallback || !poster) return;

  const showPoster = (button) => {
    video.hidden = true;
    fallback.hidden = false;
    poster.src = button.dataset.poster || "";
    poster.alt = "";
  };
  const close = () => {
    video.pause();
    video.removeAttribute("src");
    video.load();
    if (dialog.open) dialog.close();
  };

  document.querySelectorAll("[data-play]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      showPoster(button);
      video.poster = button.dataset.poster || "";
      video.src = button.dataset.play || "";
      dialog.showModal();
      const reveal = () => {
        if (frameIsFlat(video) || !Number.isFinite(video.duration) || video.duration < 0.4) {
          video.pause();
          video.removeAttribute("src");
          video.load();
          showPoster(button);
          return;
        }
        video.hidden = false;
        fallback.hidden = true;
        video.play().catch(() => {});
      };
      video.addEventListener("loadeddata", reveal, { once: true });
      video.addEventListener("error", () => showPoster(button), { once: true });
    }, { signal });
  });
  dialog.querySelector("[data-video-close]")?.addEventListener("click", close, { signal });
  dialog.addEventListener("close", () => {
    video.pause();
    video.removeAttribute("src");
  }, { signal });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  }, { signal });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  }, { signal });
}

function setupGiscus(signal) {
  const slot = document.querySelector("[data-giscus]");
  if (!slot) return;
  const countEl = document.querySelector("[data-comments-count]");
  const mqPhone = window.matchMedia("(max-width: 767px)");

  const themeOrigin =
    window.location.protocol === "https:"
      ? window.location.origin
      : (slot.dataset.themeOrigin || "https://yoonkee.com").replace(/\/$/, "");

  const themeUrl = () => {
    const isDark =
      document.documentElement.dataset.ink === "light" ||
      document.documentElement.dataset.theme === "dark";
    return `${themeOrigin}/giscus/${isDark ? "dark" : "light"}.css?v=6`;
  };
  const inputPos = () => (mqPhone.matches ? "bottom" : "top");

  let lastTheme = "";
  let lastInputPos = "";

  const postConfig = (cfg) => {
    const frame = document.querySelector("iframe.giscus-frame");
    frame?.contentWindow?.postMessage({ giscus: { setConfig: cfg } }, "https://giscus.app");
  };

  const mount = () => {
    if (slot.dataset.mounted) return;
    slot.dataset.mounted = "1";
    lastTheme = themeUrl();
    lastInputPos = inputPos();
    const script = document.createElement("script");
    script.src = "https://giscus.app/client.js";
    script.async = true;
    script.crossOrigin = "anonymous";
    script.dataset.repo = slot.dataset.repo || "";
    script.dataset.repoId = slot.dataset.repoId || "";
    script.dataset.category = slot.dataset.category || "";
    script.dataset.categoryId = slot.dataset.categoryId || "";
    script.dataset.mapping = slot.dataset.mapping || "pathname";
    script.dataset.strict = "0";
    script.dataset.reactionsEnabled = "0";
    script.dataset.emitMetadata = "1";
    script.dataset.inputPosition = lastInputPos;
    script.dataset.theme = lastTheme;
    script.dataset.lang = document.documentElement.dataset.lang === "en" ? "en" : (slot.dataset.lang || "zh-CN");
    script.dataset.loading = "lazy";
    slot.append(script);
  };

  // 接收 Giscus 元数据更新卡片标题“评论 N”（零评论未建讨论时显示 0）
  window.addEventListener(
    "message",
    (event) => {
      if (event.origin !== "https://giscus.app") return;
      const payload = event.data?.giscus;
      if (!payload || typeof payload !== "object") return;
      if (payload.discussion) {
        const total =
          (Number(payload.discussion.totalCommentCount) || 0) +
          (Number(payload.discussion.totalReplyCount) || 0);
        if (countEl) {
          countEl.textContent = String(total);
          countEl.hidden = total <= 0;
        }
      } else if (typeof payload.error === "string" && payload.error.includes("Discussion not found")) {
        if (countEl) {
          countEl.textContent = "0";
          countEl.hidden = true;
        }
      }
    },
    { signal },
  );

  // 滚到接近评论区时再挂载加载
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        mount();
      }
    },
    { rootMargin: "240px" },
  );
  observer.observe(slot);
  signal.addEventListener("abort", () => observer.disconnect());

  // 天空昼夜切换时通过 postMessage 无缝热切换自定义亮/暗主题，无需重载 iframe
  const syncTheme = () => {
    const next = themeUrl();
    if (!slot.dataset.mounted || next === lastTheme) return;
    lastTheme = next;
    postConfig({ theme: next });
  };
  window.addEventListener("inkchange", syncTheme, { signal });
  window.addEventListener("skychange", syncTheme, { signal });
  window.addEventListener(
    "yk:langchange",
    () => {
      if (!slot.dataset.mounted) return;
      postConfig({ lang: document.documentElement.dataset.lang === "en" ? "en" : "zh-CN" });
    },
    { signal },
  );

  // 视口跨越手机/桌面断点时同步输入框上下位置
  mqPhone.addEventListener(
    "change",
    () => {
      const nextPos = inputPos();
      if (!slot.dataset.mounted || nextPos === lastInputPos) return;
      lastInputPos = nextPos;
      postConfig({ inputPosition: nextPos });
    },
    { signal },
  );
}

function isExternalAnchor(anchor) {
  const raw = anchor?.getAttribute?.("href")?.trim();
  if (!raw || raw.startsWith("#") || raw.startsWith("/") || /^(?:mailto|tel|javascript):/i.test(raw)) {
    return false;
  }
  try {
    const u = new URL(raw, window.location.href);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    if (u.origin === window.location.origin || u.hostname === "yoonkee.com") return false;
    return true;
  } catch {
    return false;
  }
}

function upgradeExternalAnchor(anchor) {
  if (!isExternalAnchor(anchor)) return;
  if (anchor.getAttribute("target") !== "_blank") {
    anchor.setAttribute("target", "_blank");
  }
  const relParts = new Set((anchor.getAttribute("rel") || "").split(/\s+/).filter(Boolean));
  relParts.add("noopener");
  relParts.add("noreferrer");
  anchor.setAttribute("rel", [...relParts].join(" "));
}

function setupExternalLinks(signal) {
  document.querySelectorAll("a[href]").forEach(upgradeExternalAnchor);
  document.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      const anchor = target instanceof Element ? target.closest("a[href]") : null;
      if (anchor) upgradeExternalAnchor(anchor);
    },
    { capture: true, signal },
  );
}

function setupHeadingAnchors(signal) {
  document.querySelectorAll(".prose :is(h2, h3, h4)[id]").forEach((heading) => {
    const id = heading.id;
    if (!id || id === "footnote-label") return;
    if (heading.querySelector(".heading-anchor")) return;
    const anchor = document.createElement("a");
    anchor.className = "heading-anchor";
    anchor.href = `#${encodeURIComponent(id)}`;
    anchor.setAttribute("aria-label", "复制本节链接");
    anchor.setAttribute("data-no-translate", "");
    anchor.textContent = "#";
    anchor.addEventListener(
      "click",
      async (ev) => {
        ev.preventDefault();
        const url = new URL(`#${encodeURIComponent(id)}`, window.location.href).href;
        history.replaceState(history.state, "", `#${encodeURIComponent(id)}`);
        const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        heading.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
        await copyText(url);
        anchor.textContent = "✓";
        window.setTimeout(() => {
          anchor.textContent = "#";
        }, 1200);
      },
      { signal },
    );
    heading.append(anchor);
  });
}

function setupScrollTop(signal) {
  document.querySelectorAll("[data-scroll-top]").forEach((btn) => {
    btn.addEventListener(
      "click",
      () => {
        const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
      },
      { signal },
    );
  });
}

let stopUi = () => {};
function bootUi() {
  stopUi();
  const controller = new AbortController();
  let unmountGlass = () => {};
  stopUi = () => {
    controller.abort();
    unmountGlass();
  };
  const { signal } = controller;
  const cleanPath = window.location.pathname.replace(/\/$/, "") || "/";
  document.body.dataset.page = cleanPath === "/" ? "home" : cleanPath.startsWith("/posts/") ? "post" : "inner";
  applyDomI18n();
  mountAutoTranslateObserver(signal);
  window.addEventListener("yk:langchange", applyDomI18n, { signal });
  setupProgress(signal);
  setupToc(signal);
  setupCopy(signal);
  setupMermaid(signal);
  setupHeadingAnchors(signal);
  setupScrollTop(signal);
  setupExternalLinks(signal);
  setupVideo(signal);
  setupLightbox(signal);
  setupUnfurl(signal);
  setupGiscus(signal);
  mountCelestial();
  mountBgmPlayer();
  unmountGlass = mountGlass();
}

let hasSwapped = false;
document.addEventListener("astro:before-swap", () => {
  hasSwapped = true;
});

bootUi();
document.addEventListener("astro:page-load", () => {
  if (!hasSwapped) return;
  hasSwapped = false;
  bootUi();
});
