import projectsData from "./projects.json";
import siteData from "./site.json";

export type ProjectCategory = string;

export interface ProjectCategoryItem {
  id: string;
  label: string;
}

export interface Project {
  slug: string;
  name: string;
  /** 项目页标题冒号后面的那半句。 */
  summary: string;
  /** 首页精选卡片上的大标题。 */
  title: string;
  description: string;
  category: ProjectCategory;
  tags: string[];
  /** 仓库名（可写 repo、owner/repo 或完整链接）。 */
  repo: string;
  stars: number;
  language: string;
  featured?: boolean;
  poster: string;
  video?: string;
  duration?: string;
  url?: string;
}

const DEFAULT_PROJECT_CATEGORIES: ProjectCategoryItem[] = [
  { id: "video", label: "视频演示" },
  { id: "web", label: "Web" },
  { id: "agent", label: "AI-Agent" },
  { id: "tool", label: "工具" },
];

const configuredCategories = Array.isArray(
  (siteData as { projectCategories?: ProjectCategoryItem[] }).projectCategories,
)
  ? (siteData as { projectCategories?: ProjectCategoryItem[] }).projectCategories!.filter(
      (item) => item && typeof item.id === "string" && item.id.trim() && item.id !== "all",
    )
  : [];

export const projectCategories: ProjectCategoryItem[] =
  configuredCategories.length > 0 ? configuredCategories : DEFAULT_PROJECT_CATEGORIES;

export const projectFilters: ProjectCategoryItem[] = [
  { id: "all", label: "全部" },
  ...projectCategories,
];

export const projects: Project[] = projectsData as Project[];

export function projectCategoryLabel(id: ProjectCategory | "all") {
  return projectFilters.find((item) => item.id === id)?.label ?? id;
}
