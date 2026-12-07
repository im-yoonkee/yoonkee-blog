import type { APIRoute } from "astro";
import { categoryLabel } from "../../../config";
import { getPosts } from "../../../lib/content";
import { formatDate } from "../../../lib/format";
import { renderOg } from "../../../lib/og";

export async function getStaticPaths() {
  const posts = await getPosts();
  return posts.map((post) => ({ params: { slug: post.id }, props: { post } }));
}

export const GET: APIRoute = async ({ props }) => {
  const post = props.post as {
    data: { title: string; date: Date; description?: string; category?: string; tags?: string[] };
  };
  const png = await renderOg({
    kind: "post",
    title: post.data.title,
    kicker: post.data.category ? categoryLabel(post.data.category).trim() : "文章",
    detail: formatDate(post.data.date),
    description: post.data.description,
    tags: post.data.tags,
  });
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
  });
};
