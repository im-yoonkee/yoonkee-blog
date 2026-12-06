import type { APIRoute } from "astro";
import { getPosts } from "../../../lib/content";
import { formatDate } from "../../../lib/format";
import { renderOg } from "../../../lib/og";

export async function getStaticPaths() {
  const posts = await getPosts();
  return posts.map((post) => ({ params: { slug: post.id }, props: { post } }));
}

export const GET: APIRoute = async ({ props }) => {
  const post = props.post as { data: { title: string; date: Date } };
  const png = await renderOg({
    title: post.data.title,
    kicker: "文章",
    detail: formatDate(post.data.date),
  });
  return new Response(png, {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=31536000, immutable" },
  });
};
