import { navigate } from "astro:transitions/client";
import { SearchField, Sheet } from "glisse";
import { useEffect, useMemo, useRef, useState } from "react";
import { translateTerm, useSiteLang } from "../lib/i18n";

type Item = { url: string; title: string; kind: string; text: string };
let index: Promise<Item[]> | null = null;
const load = () =>
  (index ??= fetch("/search-index.json")
    .then((r) => (r.ok ? r.json() : { items: [] }))
    .then((d) => d.items as Item[])
    .catch(() => []));

function snippet(text: string, q: string) {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  const start = Math.max(0, i - 12);
  return (start ? "…" : "") + text.slice(start, start + 48);
}

function goHref(url: string) {
  try {
    navigate(url);
  } catch {
    window.location.href = url;
  }
}

/** 搜索抽屉。由 `yk:open-search` 事件、页面触发钮或 ⌘K 打开；高度随内容自适应，软键盘弹出时整张 sheet 跟着抬起。 */
export default function SearchSheet({ initialOpen = false }: { initialOpen?: boolean }) {
  const [lang] = useSiteLang();
  const [open, setOpen] = useState(initialOpen);
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const sheetRef = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);

  const closeAndNavigate = (url: string) => {
    setOpen(false);
    setQ("");
    // 先同步退出原生 <dialog> Top Layer，防止 WebKit 在 View Transition 跨文档迁移顶层模态节点时崩溃
    if (sheetRef.current?.open) sheetRef.current.close();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => goHref(url));
    });
  };

  useEffect(() => {
    const toggle = () => setOpen((o) => !o);
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        toggle();
      }
    };
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.("[data-search-open]")) {
        e.preventDefault();
        setOpen(true);
      }
    };
    const checkAutoOpen = () => {
      if (document.querySelector("[data-open-search]")) setOpen(true);
    };
    const onBeforePrep = () => {
      if (sheetRef.current?.open) sheetRef.current.close();
    };
    checkAutoOpen();
    window.addEventListener("yk:open-search", toggle);
    document.addEventListener("keydown", key);
    document.addEventListener("click", onDocClick);
    document.addEventListener("astro:page-load", checkAutoOpen);
    document.addEventListener("astro:before-preparation", onBeforePrep);
    return () => {
      window.removeEventListener("yk:open-search", toggle);
      document.removeEventListener("keydown", key);
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("astro:page-load", checkAutoOpen);
      document.removeEventListener("astro:before-preparation", onBeforePrep);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    load().then(setItems);
    requestAnimationFrame(() => field.current?.focus());
    // 软键盘弹出：把整张 sheet 抬到键盘上方，避免被遮盖
    const vv = window.visualViewport;
    const lift = () => {
      const kb = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
      document.documentElement.style.setProperty("--yk-kb", `${kb}px`);
    };
    lift();
    vv?.addEventListener("resize", lift);
    vv?.addEventListener("scroll", lift);
    return () => {
      vv?.removeEventListener("resize", lift);
      vv?.removeEventListener("scroll", lift);
      document.documentElement.style.setProperty("--yk-kb", "0px");
    };
  }, [open]);

  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return items.filter((i) => (i.title + " " + i.text).toLowerCase().includes(s)).slice(0, 6);
  }, [q, items]);

  return (
    <Sheet
      ref={sheetRef}
      className="yk-search-sheet"
      aria-label={lang === "en" ? "Search" : "搜索"}
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQ("");
      }}
    >
      <SearchField
        ref={field}
        placeholder={lang === "en" ? "Search posts, projects, tools…" : "搜索文章、项目、工具"}
        aria-label={lang === "en" ? "Search keywords" : "搜索关键词"}
        value={q}
        onValueChange={setQ}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            setOpen(false);
            setQ("");
            return;
          }
          if (e.key === "Enter" && hits[0] && !e.nativeEvent.isComposing) {
            e.preventDefault();
            closeAndNavigate(hits[0].url);
          }
        }}
      />
      {q.trim() !== "" && (
        <ul className="yk-search-hits">
          {hits.length === 0 && (
            <li className="yk-search-empty">
              {lang === "en" ? `No results for "${q.trim()}"` : `没有找到“${q.trim()}”`}
            </li>
          )}
          {hits.map((h) => (
            <li key={h.url}>
              <a
                href={h.url}
                onClick={(e) => {
                  e.preventDefault();
                  closeAndNavigate(h.url);
                }}
              >
                <span className="yk-hit-title">{h.title}</span>
                <span className="yk-hit-meta">
                  {translateTerm(h.kind, lang)} · {snippet(h.text, q.trim())}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
