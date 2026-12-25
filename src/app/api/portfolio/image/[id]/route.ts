import { handle } from "@/server/http";
import { portfolioImage } from "@/server/portfolio";

/** Imagen subida (para verla en la app; tu web la carga del portal). */
export const GET = handle(async (_request: Request, { params }: RouteContext<"/api/portfolio/image/[id]">) => {
  const { type, bytes } = await portfolioImage((await params).id);
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": type, "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
});
