import type { APIRoute } from "astro";
import { renderMonetSkyArt } from "../../lib/og";

export const GET: APIRoute = async () => {
  const png = await renderMonetSkyArt();
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
  });
};
