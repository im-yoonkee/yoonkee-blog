import type { APIRoute } from "astro";
import { site } from "../../config";
import { renderOg } from "../../lib/og";

export const GET: APIRoute = async () => {
  const png = await renderOg({
    kind: "home",
    title: site.tagline || site.title,
  });
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
  });
};
