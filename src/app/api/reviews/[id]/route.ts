import { handle, readJson } from "@/server/http";
import { deleteReview, updateReview } from "@/server/reviews";

/** { status?: "published" | "hidden" | "pending", pinned?, reply?, name?, company?, email?, projectId?, portfolioId?, link? } (y texto y estrellas si la añadiste tú). */
export const PATCH = handle(async (request: Request, { params }: RouteContext<"/api/reviews/[id]">) => {
  const { id } = await params;
  return Response.json(await updateReview(id, await readJson(request)));
});

export const DELETE = handle(async (_request: Request, { params }: RouteContext<"/api/reviews/[id]">) => {
  await deleteReview((await params).id);
  return new Response(null, { status: 204 });
});
