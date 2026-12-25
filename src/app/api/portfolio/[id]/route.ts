import { handle, readJson } from "@/server/http";
import { deletePortfolioItem, updatePortfolioItem } from "@/server/portfolio";

/** Cambia los campos recibidos: { hidden?, featured?, title?, … , imageData?: "data:image/…" | null }. */
export const PATCH = handle(async (request: Request, { params }: RouteContext<"/api/portfolio/[id]">) => {
  const { id } = await params;
  return Response.json(await updatePortfolioItem(id, await readJson(request)));
});

export const DELETE = handle(async (_request: Request, { params }: RouteContext<"/api/portfolio/[id]">) => {
  await deletePortfolioItem((await params).id);
  return new Response(null, { status: 204 });
});
