import "server-only";
import { tenantKey } from "./tenant";

/**
 * Novedades para la pantalla abierta: cada vez que llegan leads (formularios de tu web)
 * o mensajes del portal, sube un contador por cuenta. La pestaña del dashboard lo
 * consulta (/api/live) y, si cambió, recarga la lista y los números del menú.
 */

type Kind = "leads" | "messages";
const g = globalThis as unknown as { __live?: Map<string, number>; __liveBoot?: string };
// Distinto en cada arranque: tras reiniciar el servidor, la pantalla recarga una vez.
const boot = (g.__liveBoot ??= Date.now().toString(36));

export function bumpLive(kind: Kind) {
  const map = (g.__live ??= new Map());
  const key = `${tenantKey()}:${kind}`;
  map.set(key, (map.get(key) ?? 0) + 1);
}

export function liveVersion(kind: Kind) {
  return `${boot}.${g.__live?.get(`${tenantKey()}:${kind}`) ?? 0}`;
}
