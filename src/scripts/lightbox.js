/* 文章与随笔正文图片点击放大灯箱（FLIP 原位几何过渡 + 多图浏览 + 双击/滚轮/双指细节缩放 + 下滑手势关闭） */

const IMAGE_EXT_RE = /\.(?:avif|gif|jpe?g|png|svg|webp)(?:[?#].*)?$/i;

function isZoomableImage(img) {
  if (!(img instanceof HTMLImageElement)) return false;
  if (!img.closest(".prose")) return false;
  if (img.closest("[contenteditable='true']")) return false;
  if (img.hasAttribute("data-no-zoom")) return false;
  if (
    img.classList.contains("unfurl-x-avatar") ||
    img.classList.contains("unfurl-x-quote-avatar") ||
    img.classList.contains("unfurl-favicon")
  ) {
    return false;
  }
  // 排除视频卡片封面（点击应播放视频）与通用外链预览卡封面（点击应打开目标网页）
  if (img.closest(".unfurl-x-media.is-video, .unfurl-web-cover, .gh-repo-card")) {
    return false;
  }
  const rect = img.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0 && rect.width < 44 && rect.height < 44) {
    return false;
  }
  // 若包裹在 <a> 中：X 推文配图网格或指向图片资源的链接允许拦截放大，普通外链徽章保留跳转
  const anchor = img.closest("a[href]");
  if (anchor && !img.closest(".unfurl-x-media.is-grid")) {
    const href = (anchor.getAttribute("href") || "").trim();
    if (href && !href.startsWith("#") && !IMAGE_EXT_RE.test(href)) {
      return false;
    }
  }
  return Boolean(img.currentSrc || img.getAttribute("src"));
}

function resolveHighResSrc(img) {
  const zoomSrc = img.getAttribute("data-zoom-src");
  if (zoomSrc) return zoomSrc;
  const src = img.currentSrc || img.getAttribute("src") || "";
  // X / Twitter 推文配图若是 name=medium/small，放大时自动升级为 name=large 高清原图
  if (/pbs\.twimg\.com\/media\//i.test(src)) {
    try {
      const u = new URL(src, window.location.href);
      if (u.searchParams.has("name") && u.searchParams.get("name") !== "orig") {
        u.searchParams.set("name", "large");
        return u.href;
      }
    } catch {
      /* 忽略 URL 解析异常 */
    }
  }
  return src;
}

function resolveCaption(img) {
  const figure = img.closest("figure");
  const figcap = figure?.querySelector("figcaption");
  if (figcap && figcap.textContent?.trim()) {
    return figcap.textContent.trim();
  }
  return (img.getAttribute("alt") || "").trim();
}

function collectGroupImages(triggerImg) {
  const scope = triggerImg.closest(".prose");
  if (!scope) return [triggerImg];
  const all = [...scope.querySelectorAll("img")].filter(isZoomableImage);
  return all.includes(triggerImg) ? all : [triggerImg];
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

export function setupLightbox(signal) {
  let dialog = document.getElementById("yk-lightbox");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "yk-lightbox";
    dialog.className = "yk-lightbox";
    dialog.setAttribute("aria-label", "图片放大预览");
    dialog.innerHTML = `
      <div class="yk-lb-backdrop" data-lb-backdrop></div>
      <div class="yk-lb-topbar">
        <span class="yk-lb-counter" data-lb-counter hidden>1 / 1</span>
        <div class="yk-lb-actions">
          <button type="button" class="yk-lb-btn" data-lb-zoom aria-label="切换缩放倍数" title="放大 / 还原">
            <svg data-lb-ico-in viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.6-3.6M11 8v6M8 11h6" />
            </svg>
            <svg data-lb-ico-out viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" hidden>
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.6-3.6M8 11h6" />
            </svg>
          </button>
          <button type="button" class="yk-lb-btn" data-lb-close aria-label="关闭大图预览" title="关闭 (Esc)">
            <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
      <button type="button" class="yk-lb-nav yk-lb-prev" data-lb-prev aria-label="上一张图片" hidden>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m15 18-6-6 6-6" />
        </svg>
      </button>
      <button type="button" class="yk-lb-nav yk-lb-next" data-lb-next aria-label="下一张图片" hidden>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m9 18 6-6-6-6" />
        </svg>
      </button>
      <div class="yk-lb-stage" data-lb-stage>
        <img class="yk-lb-img" data-lb-img alt="" draggable="false" />
      </div>
      <div class="yk-lb-caption" data-lb-caption hidden></div>
    `;
    document.body.appendChild(dialog);
  }

  const backdropEl = dialog.querySelector("[data-lb-backdrop]");
  const stageEl = dialog.querySelector("[data-lb-stage]");
  const viewImg = dialog.querySelector("[data-lb-img]");
  const captionEl = dialog.querySelector("[data-lb-caption]");
  const counterEl = dialog.querySelector("[data-lb-counter]");
  const prevBtn = dialog.querySelector("[data-lb-prev]");
  const nextBtn = dialog.querySelector("[data-lb-next]");
  const zoomBtn = dialog.querySelector("[data-lb-zoom]");
  const closeBtn = dialog.querySelector("[data-lb-close]");
  const icoIn = dialog.querySelector("[data-lb-ico-in]");
  const icoOut = dialog.querySelector("[data-lb-ico-out]");

  let items = [];
  let index = 0;
  let activeOrigin = null;
  let scale = 1;
  let panX = 0;
  let panY = 0;
  let closing = false;
  let closeTimer = 0;
  let baseBox = { width: 0, height: 0 };

  const reducedMotion = () =>
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

  const restoreOrigin = () => {
    if (activeOrigin) {
      activeOrigin.style.opacity = "";
      activeOrigin = null;
    }
  };

  const syncZoomIcons = () => {
    const zoomed = scale > 1.04;
    dialog.toggleAttribute("data-zoomed", zoomed);
    if (icoIn) icoIn.hidden = zoomed;
    if (icoOut) icoOut.hidden = !zoomed;
  };

  const clampPan = (nx, ny, s = scale) => {
    if (s <= 1.01) return { x: 0, y: 0 };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const maxX = Math.max(0, (baseBox.width * s - vw + 32) * 0.5);
    const maxY = Math.max(0, (baseBox.height * s - vh + 48) * 0.5);
    return {
      x: clamp(nx, -maxX, maxX),
      y: clamp(ny, -maxY, maxY),
    };
  };

  const applyTransform = (animate = false) => {
    viewImg.style.transition = animate && !reducedMotion()
      ? "transform 0.3s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease"
      : "none";
    viewImg.style.transform = `translate3d(${panX.toFixed(1)}px, ${panY.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`;
    syncZoomIcons();
  };

  const computeTargetBox = (originImg) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isPhone = vw < 768;
    const padX = isPhone ? 20 : 120;
    const padY = isPhone ? 136 : 132;
    const maxW = Math.max(200, vw - padX);
    const maxH = Math.max(200, vh - padY);

    const src = originImg.currentSrc || originImg.getAttribute("src") || "";
    const isSvg = /\.svg(?:[?#].*)?$/i.test(src);
    const rect = originImg.getBoundingClientRect();
    let natW = originImg.naturalWidth || Number(originImg.getAttribute("width")) || rect.width || 800;
    let natH = originImg.naturalHeight || Number(originImg.getAttribute("height")) || rect.height || 500;
    const ratio = natW / Math.max(1, natH);

    // SVG 矢量图与高分屏小配图允许无损放大铺满安全视口，保证架构图细节文字清晰可读
    let targetW = isSvg ? Math.min(maxW, 1180) : Math.min(maxW, Math.max(natW, rect.width * 1.65));
    let targetH = targetW / ratio;
    if (targetH > maxH) {
      targetH = maxH;
      targetW = targetH * ratio;
    }
    if (targetW > maxW) {
      targetW = maxW;
      targetH = targetW / ratio;
    }
    return { width: Math.round(targetW), height: Math.round(targetH) };
  };

  const updateChrome = () => {
    const current = items[index];
    if (!current) return;
    const multi = items.length > 1;
    if (counterEl) {
      counterEl.hidden = !multi;
      counterEl.textContent = `${index + 1} / ${items.length}`;
    }
    if (prevBtn) prevBtn.hidden = !multi;
    if (nextBtn) nextBtn.hidden = !multi;

    const cap = resolveCaption(current);
    if (captionEl) {
      captionEl.textContent = cap;
      captionEl.hidden = !cap;
    }
  };

  const showAt = (nextIdx, withFlip = false) => {
    if (!items.length) return;
    index = ((nextIdx % items.length) + items.length) % items.length;
    const origin = items[index];

    restoreOrigin();
    activeOrigin = origin;

    scale = 1;
    panX = 0;
    panY = 0;
    baseBox = computeTargetBox(origin);
    viewImg.style.width = `${baseBox.width}px`;
    viewImg.style.height = `${baseBox.height}px`;

    // 先以原图已加载缓存立即铺底，高清图加载完成后无缝覆盖
    const lowSrc = origin.currentSrc || origin.getAttribute("src") || "";
    const hiSrc = resolveHighResSrc(origin);
    viewImg.alt = origin.alt || "";
    viewImg.src = lowSrc;
    if (hiSrc && hiSrc !== lowSrc) {
      const preload = new Image();
      preload.onload = () => {
        if (items[index] === origin && dialog.open) {
          viewImg.src = hiSrc;
        }
      };
      preload.src = hiSrc;
    }

    // 同步浅底 SVG 图的背景衬色，防止透明底深色线条在暗场隐形
    const isSvg = /\.svg(?:[?#].*)?$/i.test(lowSrc);
    viewImg.classList.toggle("is-svg", isSvg);

    updateChrome();

    const originRect = origin.getBoundingClientRect();
    const canFlip =
      withFlip &&
      !reducedMotion() &&
      originRect.width > 16 &&
      originRect.height > 16;

    origin.style.opacity = "0";

    if (canFlip) {
      const cx = window.innerWidth * 0.5;
      const cy = window.innerHeight * 0.5;
      const ox = originRect.left + originRect.width * 0.5;
      const oy = originRect.top + originRect.height * 0.5;
      const startScale = originRect.width / Math.max(1, baseBox.width);

      viewImg.style.transition = "none";
      viewImg.style.opacity = "1";
      viewImg.style.transform = `translate3d(${(ox - cx).toFixed(1)}px, ${(oy - cy).toFixed(1)}px, 0) scale(${startScale.toFixed(4)})`;
      dialog.dataset.open = "1";
      void viewImg.offsetWidth;
      requestAnimationFrame(() => {
        applyTransform(true);
      });
    } else {
      dialog.dataset.open = "1";
      viewImg.style.opacity = "1";
      applyTransform(!withFlip);
    }
  };

  const closeLightbox = (immediate = false) => {
    if (!dialog.open || closing) return;
    window.clearTimeout(closeTimer);

    const finish = () => {
      closing = false;
      delete dialog.dataset.open;
      delete dialog.dataset.closing;
      delete dialog.dataset.zoomed;
      backdropEl.style.opacity = "";
      viewImg.style.transition = "none";
      viewImg.style.transform = "";
      viewImg.removeAttribute("src");
      restoreOrigin();
      document.documentElement.classList.remove("lightbox-lock");
      if (dialog.open) dialog.close();
    };

    if (immediate || reducedMotion()) {
      finish();
      return;
    }

    closing = true;
    dialog.dataset.closing = "1";
    delete dialog.dataset.open;

    const origin = activeOrigin;
    const rect = origin?.getBoundingClientRect();
    const inViewport =
      rect &&
      rect.width > 16 &&
      rect.bottom > 0 &&
      rect.top < window.innerHeight;

    if (inViewport && baseBox.width > 0) {
      const cx = window.innerWidth * 0.5;
      const cy = window.innerHeight * 0.5;
      const ox = rect.left + rect.width * 0.5;
      const oy = rect.top + rect.height * 0.5;
      const endScale = rect.width / Math.max(1, baseBox.width);
      viewImg.style.transition = "transform 0.26s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.24s ease";
      viewImg.style.transform = `translate3d(${(ox - cx).toFixed(1)}px, ${(oy - cy).toFixed(1)}px, 0) scale(${endScale.toFixed(4)})`;
    } else {
      viewImg.style.transition = "transform 0.22s ease, opacity 0.2s ease";
      viewImg.style.transform = `translate3d(${panX.toFixed(1)}px, ${(panY + 24).toFixed(1)}px, 0) scale(${(scale * 0.92).toFixed(4)})`;
      viewImg.style.opacity = "0";
    }

    closeTimer = window.setTimeout(finish, 265);
  };

  const openLightbox = (triggerImg) => {
    if (closing) {
      window.clearTimeout(closeTimer);
      closing = false;
      delete dialog.dataset.closing;
      restoreOrigin();
    }
    items = collectGroupImages(triggerImg);
    const startIdx = Math.max(0, items.indexOf(triggerImg));
    document.documentElement.classList.add("lightbox-lock");
    if (!dialog.open) {
      dialog.showModal();
    }
    backdropEl.style.opacity = "";
    showAt(startIdx, true);
  };

  const zoomTo = (nextScale, clientX = window.innerWidth * 0.5, clientY = window.innerHeight * 0.5, animate = true) => {
    const prev = scale;
    const target = clamp(nextScale, 1, 3.6);
    if (Math.abs(target - prev) < 0.005) return;
    if (target <= 1.02) {
      scale = 1;
      panX = 0;
      panY = 0;
    } else {
      const cx = window.innerWidth * 0.5;
      const cy = window.innerHeight * 0.5;
      const ratio = target / prev;
      const nx = (clientX - cx) * (1 - ratio) + panX * ratio;
      const ny = (clientY - cy) * (1 - ratio) + panY * ratio;
      const clamped = clampPan(nx, ny, target);
      scale = target;
      panX = clamped.x;
      panY = clamped.y;
    }
    applyTransform(animate);
  };

  const toggleZoom = (clientX, clientY) => {
    if (scale > 1.05) {
      zoomTo(1, clientX, clientY, true);
    } else {
      zoomTo(2.2, clientX, clientY, true);
    }
  };

  // 1. 事件委托捕获文章内所有可放大图片点击（兼容动态异步展开的 X 推文配图）
  document.addEventListener(
    "click",
    (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const img = target.closest(".prose img");
      if (!img || !isZoomableImage(img)) return;
      event.preventDefault();
      event.stopPropagation();
      openLightbox(img);
    },
    { capture: true, signal },
  );

  // 2. 顶部按钮与左右切图交互
  closeBtn?.addEventListener("click", () => closeLightbox(), { signal });
  zoomBtn?.addEventListener("click", () => toggleZoom(), { signal });
  prevBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    showAt(index - 1, false);
  }, { signal });
  nextBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    showAt(index + 1, false);
  }, { signal });

  dialog.addEventListener(
    "cancel",
    (e) => {
      e.preventDefault();
      closeLightbox();
    },
    { signal },
  );

  // 3. 键盘导航（Esc 关闭，左右方向键切图，+/- 缩放）
  window.addEventListener(
    "keydown",
    (e) => {
      if (!dialog.open || closing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        closeLightbox();
      } else if (e.key === "ArrowLeft" && items.length > 1) {
        e.preventDefault();
        showAt(index - 1, false);
      } else if (e.key === "ArrowRight" && items.length > 1) {
        e.preventDefault();
        showAt(index + 1, false);
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        zoomTo(scale + 0.5);
      } else if (e.key === "-") {
        e.preventDefault();
        zoomTo(scale - 0.5);
      } else if (e.key === "0") {
        e.preventDefault();
        zoomTo(1);
      }
    },
    { signal },
  );

  // 4. 鼠标滚轮无级缩放
  stageEl?.addEventListener(
    "wheel",
    (e) => {
      if (!dialog.open || closing) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      zoomTo(scale * factor, e.clientX, e.clientY, false);
    },
    { passive: false, signal },
  );

  // 5. 指针拖拽漫游 / 下滑关闭 / 左右滑动切图 / 单击关闭 / 双击放大
  const pointers = new Map();
  let gesture = null;
  let lastTapAt = 0;
  let lastTapX = 0;
  let lastTapY = 0;
  let singleTapTimer = 0;

  stageEl?.addEventListener(
    "pointerdown",
    (e) => {
      if (!dialog.open || closing) return;
      if (e.button !== 0 && e.pointerType === "mouse") return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      stageEl.setPointerCapture?.(e.pointerId);

      if (pointers.size === 2) {
        const pts = [...pointers.values()];
        gesture = {
          mode: "pinch",
          startDist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1,
          startScale: scale,
          midX: (pts[0].x + pts[1].x) * 0.5,
          midY: (pts[0].y + pts[1].y) * 0.5,
          moved: true,
        };
      } else if (pointers.size === 1) {
        gesture = {
          mode: scale > 1.04 ? "pan" : "swipe",
          startX: e.clientX,
          startY: e.clientY,
          originPanX: panX,
          originPanY: panY,
          moved: false,
          onImage: e.target === viewImg,
        };
      }
    },
    { signal },
  );

  stageEl?.addEventListener(
    "pointermove",
    (e) => {
      if (!pointers.has(e.pointerId) || !gesture) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (gesture.mode === "pinch" && pointers.size >= 2) {
        const pts = [...pointers.values()];
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        zoomTo(gesture.startScale * (dist / gesture.startDist), gesture.midX, gesture.midY, false);
        return;
      }

      const dx = e.clientX - gesture.startX;
      const dy = e.clientY - gesture.startY;
      if (!gesture.moved && Math.hypot(dx, dy) > 6) {
        gesture.moved = true;
      }
      if (!gesture.moved) return;

      if (gesture.mode === "pan") {
        const next = clampPan(gesture.originPanX + dx, gesture.originPanY + dy, scale);
        panX = next.x;
        panY = next.y;
        applyTransform(false);
      } else if (gesture.mode === "swipe") {
        // 垂直拖拽为主时跟随手指产生下滑阻尼与背景渐隐
        if (Math.abs(dy) > Math.abs(dx)) {
          panX = dx * 0.25;
          panY = dy;
          const progress = clamp(Math.abs(dy) / 260, 0, 1);
          backdropEl.style.opacity = String(1 - progress * 0.62);
          viewImg.style.transition = "none";
          viewImg.style.transform = `translate3d(${panX.toFixed(1)}px, ${panY.toFixed(1)}px, 0) scale(${(1 - progress * 0.14).toFixed(4)})`;
        }
      }
    },
    { signal },
  );

  const onPointerUp = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (stageEl?.hasPointerCapture?.(e.pointerId)) {
      stageEl.releasePointerCapture(e.pointerId);
    }
    if (!gesture || pointers.size > 0) return;

    const g = gesture;
    gesture = null;
    const dx = e.clientX - (g.startX ?? e.clientX);
    const dy = e.clientY - (g.startY ?? e.clientY);

    if (g.mode === "swipe" && g.moved) {
      backdropEl.style.opacity = "";
      if (Math.abs(dy) > 72 && Math.abs(dy) > Math.abs(dx)) {
        closeLightbox();
        return;
      }
      if (items.length > 1 && Math.abs(dx) > 54 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        showAt(dx < 0 ? index + 1 : index - 1, false);
        return;
      }
      panX = 0;
      panY = 0;
      applyTransform(true);
      return;
    }

    if (!g.moved && g.mode !== "pinch") {
      const now = performance.now();
      const isDouble =
        g.onImage &&
        now - lastTapAt < 280 &&
        Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 28;

      if (isDouble) {
        window.clearTimeout(singleTapTimer);
        lastTapAt = 0;
        toggleZoom(e.clientX, e.clientY);
        return;
      }

      lastTapAt = now;
      lastTapX = e.clientX;
      lastTapY = e.clientY;

      if (!g.onImage) {
        // 点在图片四周暗场空白处：立即关闭
        closeLightbox();
      } else if (scale <= 1.04) {
        // 点在 1x 图片本体上：短延迟区分双击放大与单击收起
        window.clearTimeout(singleTapTimer);
        singleTapTimer = window.setTimeout(() => {
          closeLightbox();
        }, 220);
      }
    }
  };

  stageEl?.addEventListener("pointerup", onPointerUp, { signal });
  stageEl?.addEventListener("pointercancel", onPointerUp, { signal });

  // 6. 视口旋转或缩放时自适应重算基准框
  window.addEventListener(
    "resize",
    () => {
      if (!dialog.open || closing || !items[index]) return;
      baseBox = computeTargetBox(items[index]);
      viewImg.style.width = `${baseBox.width}px`;
      viewImg.style.height = `${baseBox.height}px`;
      const clamped = clampPan(panX, panY, scale);
      panX = clamped.x;
      panY = clamped.y;
      applyTransform(false);
    },
    { signal },
  );

  // 7. Astro 视图过渡启动前同步关闭顶层 <dialog>，杜绝 WebKit Top Layer 锁死
  document.addEventListener(
    "astro:before-preparation",
    () => {
      if (dialog.open) closeLightbox(true);
    },
    { signal },
  );
}
