import { connection } from "next/server";
import { handle, readJson } from "@/server/http";
import { createReview, listReviews } from "@/server/reviews";

/** Reseñas (y recoge antes las nuevas de tu web). */
export const GET = handle(async () => {
  await connection();
  return Response.json(await listReviews());
});

/** Añade una reseña a mano: { name, rating, text, company?, email?, origin?, date?, status?: "published" }. */
export const POST = handle(async (request: Request) => Response.json(await createReview(await readJson(request)), { status: 201 }));
