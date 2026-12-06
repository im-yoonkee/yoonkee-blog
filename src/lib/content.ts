import { getCollection, getEntry, type CollectionEntry } from "astro:content";
import { categoryLabel } from "../config";
import { readingMinutes } from "./format";

export type PostEntry = CollectionEntry<"posts">;

export async function getPosts() {
  const all = await getCollection("posts", (entry) => entry.data.draft !== true);
  return all.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

export async function getAboutPage() {
  return getEntry("pages", "about");
}

export function minutesFor(entry: { body?: string }) {
  return readingMinutes(entry.body ?? "");
}

export function postHref(id: string) {
  return `/posts/${id}`;
}

export function categoryHref(id: string) {
  return `/categories/${id}`;
}

export function tagHref(tag: string) {
  return `/tags/${encodeURIComponent(tag)}`;
}

export async function postsByCategory(id: string) {
  const posts = await getPosts();
  return posts.filter((post) => post.data.category === id);
}

export async function categoryCounts() {
  const posts = await getPosts();
  const counts = new Map<string, number>();
  for (const post of posts) {
    counts.set(post.data.category, (counts.get(post.data.category) ?? 0) + 1);
  }
  return counts;
}

export async function tagCounts() {
  const posts = await getPosts();
  const counts = new Map<string, number>();
  for (const post of posts) {
    for (const tag of post.data.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh"));
}

export async function postsByTag(tag: string) {
  const posts = await getPosts();
  return posts.filter((post) => post.data.tags.includes(tag));
}

export function categoryName(id: string) {
  return categoryLabel(id);
}

export async function neighbors(id: string) {
  const posts = await getPosts();
  const index = posts.findIndex((post) => post.id === id);
  return {
    newer: index > 0 ? posts[index - 1] : undefined,
    older: index >= 0 && index < posts.length - 1 ? posts[index + 1] : undefined,
  };
}
