import fs from "node:fs";
import path from "node:path";
import { site } from "../config";
import { projects, type Project } from "../data/projects";
import { splitRepoSlug } from "./unfurl";

export interface LiveProject extends Project {
  repoSlug: string;
  href: string;
  isGithub: boolean;
  owner: string;
  repoName: string;
  forks?: number;
  license?: string;
  pushedAt?: string;
}

function normalizeRepo(rawRepo: string, customUrl?: string) {
  const clean = (rawRepo || "").trim();
  const custom = (customUrl || "").trim();
  if (/^https?:\/\/(?:www\.)?github\.com\/([^/]+\/[^/]+?)(?:\.git|\/)?$/i.test(clean)) {
    const m = /^https?:\/\/(?:www\.)?github\.com\/([^/]+\/[^/]+?)(?:\.git|\/)?$/i.exec(clean)!;
    const href = custom || `https://github.com/${m[1]}`;
    return { repoSlug: m[1], href, isGithub: /^https?:\/\/(?:www\.)?github\.com\//i.test(href) };
  }
  if (/^https?:\/\//i.test(clean)) {
    const href = custom || clean;
    return {
      repoSlug: clean.replace(/^https?:\/\//i, ""),
      href,
      isGithub: /^https?:\/\/(?:www\.)?github\.com\/[^/]+\/[^/]+/i.test(href),
    };
  }
  if (clean.includes("/")) {
    const href = custom || `https://github.com/${clean}`;
    return { repoSlug: clean, href, isGithub: /^https?:\/\/(?:www\.)?github\.com\//i.test(href) };
  }
  const slug = site.author.github ? `${site.author.github}/${clean}` : clean;
  const href = custom || `https://github.com/${slug}`;
  return {
    repoSlug: slug,
    href,
    isGithub: Boolean(site.author.github && clean && /^https?:\/\/(?:www\.)?github\.com\//i.test(href)),
  };
}

function readCachedGh(href: string): Record<string, any> | null {
  try {
    const cachePath = path.join(process.cwd(), "src/data/unfurl-cache.json");
    if (!fs.existsSync(cachePath)) return null;
    const cache = JSON.parse(fs.readFileSync(cachePath, "utf8")) || {};
    return cache[href] || cache[href.replace(/\/$/, "")] || null;
  } catch {
    return null;
  }
}

async function withStars(project: Project): Promise<LiveProject> {
  const { repoSlug, href, isGithub } = normalizeRepo(project.repo, project.url);
  const { owner, repoName } = splitRepoSlug(repoSlug);
  const cached = isGithub ? readCachedGh(href) : null;

  const live: LiveProject = {
    ...project,
    repoSlug,
    href,
    isGithub,
    owner,
    repoName: repoName || project.name,
    stars: project.stars ?? cached?.stars ?? 0,
    forks: typeof cached?.forks === "number" ? cached.forks : 0,
    license: cached?.license || undefined,
    pushedAt: cached?.pushedAt || undefined,
  };

  if (!isGithub) return live;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const response = await fetch(`https://api.github.com/repos/${repoSlug}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "yoonkee-blog",
      },
      signal: ctrl.signal,
    });
    if (!response.ok) return live;
    const data = (await response.json()) as {
      full_name?: string;
      description?: string | null;
      language?: string | null;
      stargazers_count?: number;
      forks_count?: number;
      license?: { spdx_id?: string | null } | null;
      pushed_at?: string | null;
      updated_at?: string | null;
    };
    if (data.full_name) {
      const parsed = splitRepoSlug(data.full_name);
      if (parsed.owner) live.owner = parsed.owner;
      if (parsed.repoName) live.repoName = parsed.repoName;
    }
    if (typeof data.stargazers_count === "number") live.stars = data.stargazers_count;
    if (typeof data.forks_count === "number") live.forks = data.forks_count;
    if (data.license?.spdx_id && data.license.spdx_id !== "NOASSERTION") {
      live.license = data.license.spdx_id;
    }
    if (data.pushed_at || data.updated_at) {
      live.pushedAt = (data.pushed_at || data.updated_at) ?? undefined;
    }
    if (!live.description && data.description) {
      live.description = data.description;
    }
    if (!live.language && data.language) {
      live.language = data.language;
    }
  } catch {
    /* 离线、超时或仓库未公开时，回退本地数据与缓存字段 */
  } finally {
    clearTimeout(timer);
  }
  return live;
}

let pending: Promise<LiveProject[]> | undefined;

export function loadProjects() {
  pending ??= Promise.all(projects.map((project) => withStars(project)));
  return pending;
}
