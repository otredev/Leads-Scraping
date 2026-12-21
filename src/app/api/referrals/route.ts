import { connection } from "next/server";
import { handle, readJson } from "@/server/http";
import { createReferrer, listReferrers } from "@/server/referrals";

/** Referidos con sus comisiones (y recoge antes lo nuevo de tu web). */
export const GET = handle(async () => {
  await connection();
  return Response.json(await listReferrers());
});

/** Crea un referido: { name, email?, phone?, percent?, code?, notes? } (queda activo). */
export const POST = handle(async (request: Request) => Response.json(await createReferrer(await readJson(request)), { status: 201 }));
