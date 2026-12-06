import type { APIRoute } from "astro";
import { site } from "../../config";
import { renderOg } from "../../lib/og";

export const GET: APIRoute = async () => {
  const png = await renderOg({ title: site.tagline || site.title });
  return new Response(png, {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=31536000, immutable" },
  });
};
