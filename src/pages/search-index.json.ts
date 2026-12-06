import type { APIRoute } from "astro";
import { getPosts, postHref } from "../lib/content";
import { loadProjects } from "../lib/projects";
import toolsData from "../data/tools.json";

function plain(markdown: string) {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/[#>*_[\]()`~-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const GET: APIRoute = async () => {
  const posts = await getPosts();
  const projects = await loadProjects();
  const items = [
    ...posts.map((post) => ({
      url: postHref(post.id),
      title: post.data.title,
      kind: "文章",
      text: `${post.data.description} ${plain(post.body ?? "")}`,
    })),
    ...projects.map((project) => ({
      url: `/projects#${project.slug}`,
      title: `${project.name}：${project.summary}`,
      kind: "项目",
      text: `${project.description} ${project.tags.join(" ")}`,
    })),
    ...((toolsData as { href: string; name: string; category?: string; description: string }[]) || []).map((tool) => ({
      url: tool.href,
      title: tool.name,
      kind: "工具",
      text: `${tool.category || ""} ${tool.description}`.trim(),
    })),
  ];
  return new Response(JSON.stringify({ items }), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
