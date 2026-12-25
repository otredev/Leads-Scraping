import { connection } from "next/server";
import { handle } from "@/server/http";
import { liveVersion } from "@/server/live";
import { syncInbox, unreadCount } from "@/server/messages";
import { syncWeb } from "@/server/referrals";
import { syncReviews } from "@/server/reviews";

/**
 * Lo consulta la pestaña del dashboard (cada 15 s si está visible, cada minuto si no):
 * recoge en el momento los formularios de tu web y los mensajes del portal, y dice si
 * hay novedades para recargar la lista de leads y los números del menú.
 */
export const GET = handle(async () => {
  await connection();
  const [web, inbox, reviews] = await Promise.all([
    syncWeb().catch(() => ({ leads: 0, applications: 0 })),
    syncInbox().catch(() => ({ received: 0 })),
    syncReviews().catch(() => 0),
  ]);
  return Response.json({
    leads: liveVersion("leads"),
    messages: liveVersion("messages"),
    // Lo que llegó en esta misma consulta (la pantalla aún no tenía con qué comparar).
    fresh: { leads: web.leads + web.applications + reviews, messages: inbox.received },
    unread: await unreadCount(),
  });
});
