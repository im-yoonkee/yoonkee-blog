import type { APIRoute } from "astro";
import { renderSiteBadgeIcon } from "../lib/og";

export const GET: APIRoute = async () => {
  const png = await renderSiteBadgeIcon(180);
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
  });
};
