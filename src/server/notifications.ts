import "server-only";
import { notifiers } from "@/modules";
import type { Notifier, NotificationMessage, NotifierModule } from "@/core/notifier";
import { getStore } from "./registry";
import { tenantKey } from "./tenant";

const g = globalThis as unknown as { __notifiers?: Map<string, Notifier> };

/** Instancia de un canal, con acceso a los datos internos del almacenamiento. */
export function getNotifier(id: string): { module: NotifierModule; notifier: Notifier } | undefined {
  const mod = notifiers.find((n) => n.id === id);
  if (!mod) return undefined;
  const cache = (g.__notifiers ??= new Map());
  const key = `${tenantKey()}:${id}`;
  if (!cache.has(key)) {
    const store = getStore();
    cache.set(
      key,
      mod.create({
        getMeta: (k) => store.getMeta(k),
        setMeta: (k, v) => store.setMeta(k, v),
        updateMeta: (k, fn) => store.updateMeta(k, fn),
      }),
    );
  }
  return { module: mod, notifier: cache.get(key)! };
}

/**
 * Reenvía el aviso al panel de avisos del portal (/admin), que lo guarda y lo manda
 * por push a tu móvil. Solo lo que no sale del propio portal (recordatorios de tareas,
 * pruebas…): de lo demás ya avisa el portal al momento.
 */
async function forwardToPortal(message: NotificationMessage) {
  if (message.source === "portal") return 0;
  const { portalConfig, portalFetch } = await import("./portal");
  if (!portalConfig().configured) return 0;
  try {
    const res = await portalFetch("/admin/notify", {
      method: "POST",
      body: JSON.stringify({ kind: "app", title: message.title, body: message.body, tag: message.tag }),
    });
    // 404: el portal publicado aún no tiene el panel (npm run deploy en la carpeta portal).
    if (!res.ok) return 0;
    return ((await res.json()) as { sent?: number }).sent ?? 0;
  } catch (err) {
    console.error(`[notificaciones] portal: ${(err as Error).message}`);
    return 0;
  }
}

/** Envía un mensaje por todos los canales (y al panel del portal). Devuelve cuántos avisos salieron. */
export async function notifyAll(message: NotificationMessage) {
  let sent = await forwardToPortal(message);
  for (const m of notifiers) {
    try {
      sent += (await getNotifier(m.id)!.notifier.send(message)).sent;
    } catch (err) {
      console.error(`[notificaciones] ${m.id}: ${(err as Error).message}`);
    }
  }
  return sent;
}

/** ¿Hay algún destinatario en algún canal? (Con el portal conectado, su panel de avisos siempre cuenta.) */
export async function hasSubscribers() {
  const { portalConfig } = await import("./portal");
  if (portalConfig().configured) return true;
  for (const m of notifiers) {
    if ((await getNotifier(m.id)!.notifier.listSubscribers()).length) return true;
  }
  return false;
}

export { notifiers };
