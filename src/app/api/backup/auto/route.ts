import { connection } from "next/server";
import { autoBackup, autoBackupStatus } from "@/server/backup";
import { handle } from "@/server/http";

/** Copia diaria automática: carpeta, última copia y error si lo hubo. */
export const GET = handle(async () => {
  await connection();
  return Response.json(await autoBackupStatus());
});

/** Hace la copia ahora (reemplaza la de hoy). */
export const POST = handle(async () => {
  await autoBackup({ force: true });
  return Response.json(await autoBackupStatus());
});
