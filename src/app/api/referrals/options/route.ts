import { connection } from "next/server";
import { handle } from "@/server/http";
import { referrerOptions } from "@/server/referrals";

/** Referidos activos, para elegir el de un cliente. */
export const GET = handle(async () => {
  await connection();
  return Response.json(await referrerOptions());
});
