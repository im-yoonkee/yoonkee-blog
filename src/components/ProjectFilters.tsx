import { SegmentedControl } from "glisse";
import { useEffect, useState } from "react";
import { translateTerm, useSiteLang } from "../lib/i18n";

export interface FilterOption {
  id: string;
  label: string;
  count: number;
}

interface ProjectFiltersProps {
  items: FilterOption[];
}

/** 项目页分类筛选器。直接使用原生 Glisse SegmentedControl 承载选中滑块与按压凸透镜折射。 */
export default function ProjectFilters({ items }: ProjectFiltersProps) {
  const [lang] = useSiteLang();
  const [active, setActive] = useState("all");

  useEffect(() => {
    const cards = document.querySelectorAll<HTMLElement>("[data-project]");
    cards.forEach((card) => {
      const show = active === "all" || card.dataset.category === active;
      card.classList.toggle("is-out", !show);
      if (!show) card.setAttribute("hidden", "");
      else card.removeAttribute("hidden");
    });
  }, [active]);

  const segmentedItems = items.map((item) => ({
    value: item.id,
    label: (
      <span className="yk-filter-label">
        <span>{translateTerm(item.label, lang)}</span>
        <span className="yk-filter-count">{item.count}</span>
      </span>
    ),
  }));

  return (
    <div className="yk-project-filters">
      <SegmentedControl
        aria-label={lang === "en" ? "Filter by category" : "按类别筛选"}
        value={active}
        items={segmentedItems}
        onValueChange={setActive}
      />
    </div>
  );
}
