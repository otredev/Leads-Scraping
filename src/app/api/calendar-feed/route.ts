import { connection } from "next/server";
import { handle, readJson } from "@/server/http";
import { calendarFeedStatus, disableCalendarFeed, enableCalendarFeed, publishCalendarFeed } from "@/server/calendar-feed";

/** Calendario suscrito para Google Calendar: estado y enlace. */
export const GET = handle(async () => {
  await connection();
  return Response.json(await calendarFeedStatus());
});

/** { action: "enable" | "renew" | "publish" } */
export const POST = handle(async (request: Request) => {
  const { action } = await readJson<{ action?: string }>(request).catch(() => ({}) as { action?: string });
  if (action === "enable" || action === "renew") return Response.json(await enableCalendarFeed({ renew: action === "renew" }));
  if (action === "publish") {
    await publishCalendarFeed({ force: true });
    return Response.json(await calendarFeedStatus());
  }
  return Response.json({ error: "Acción no válida" }, { status: 400 });
});

/** Desactiva el calendario (el enlace deja de funcionar). */
export const DELETE = handle(async () => Response.json(await disableCalendarFeed()));
