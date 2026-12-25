import "server-only";
import { hasDue } from "@/core/calendar";
import { getStore } from "./registry";
import { hasSubscribers, notifyAll } from "./notifications";
import { listTasks } from "./tasks";
import { runAsTenant, tenantKey } from "./tenant";

/**
 * Recordatorios en segundo plano: cada minuto, para cada cuenta, busca tareas
 * que acaban de vencer y las envía por los canales de notificación (push…). Funciona
 * mientras el servidor esté encendido, aunque no haya ninguna pestaña abierta.
 */

const INTERVAL_MS = 60_000;
/** Solo avisa de tareas vencidas hace menos de una hora (no repasa el historial). */
const WINDOW_MS = 60 * 60_000;

const g = globalThis as unknown as { __reminders?: NodeJS.Timeout; __remindersRunning?: Set<string> };

const timeFmt = new Intl.DateTimeFormat("es", { hour: "2-digit", minute: "2-digit" });

export async function checkDueTasks(now = new Date()) {
  const busy = (g.__remindersRunning ??= new Set());
  const key = tenantKey();
  if (busy.has(key)) return 0;
  busy.add(key);
  try {
    const store = getStore();
    const due = (await store.listTasks()).filter((t) => {
      if (t.done || t.notifiedAt || !hasDue(t)) return false;
      const at = new Date(t.dueAt).getTime();
      return at <= now.getTime() && now.getTime() - at < WINDOW_MS;
    });
    if (!due.length || !(await hasSubscribers())) return 0;

    const info = new Map((await listTasks()).map((t) => [t.id, t]));
    let sent = 0;
    for (const t of due) {
      const item = info.get(t.id);
      sent += await notifyAll({
        title: t.title,
        body: `${item?.subject ?? t.leadName} · ${timeFmt.format(new Date(t.dueAt!))}`,
        url: item?.exists ? item.href : "/tareas",
        tag: `task-${t.id}`,
      });
      await store.updateTask(t.id, { notifiedAt: now.toISOString() });
    }
    return sent;
  } catch (err) {
    console.error(`[recordatorios] ${(err as Error).message}`);
    return 0;
  } finally {
    busy.delete(key);
  }
}

/** Arranca el temporizador una sola vez por proceso. */
async function syncMessages() {
  const { syncInbox } = await import("./messages");
  await syncInbox({ force: true }).catch((err: Error) => console.error(`[portal] mensajes: ${err.message}`));
}

/** Contactos, solicitudes de referidos y reseñas que llegan desde tu web. */
async function syncWebForms() {
  const { syncWeb } = await import("./referrals");
  await syncWeb({ force: true }).catch((err: Error) => console.error(`[portal] web: ${err.message}`));
  const { syncReviews } = await import("./reviews");
  await syncReviews({ force: true }).catch((err: Error) => console.error(`[portal] reseñas: ${err.message}`));
  // El portafolio de tu web, solo si quedó algún cambio sin publicar.
  const { publishPortfolio } = await import("./portfolio");
  await publishPortfolio().catch((err: Error) => console.error(`[portal] portafolio: ${err.message}`));
}

async function syncFromPortal() {
  const { syncAcceptances } = await import("./documents");
  await syncAcceptances({ force: true }).catch((err: Error) => console.error(`[portal] aceptaciones: ${err.message}`));
}

/** Ejecuta fn una vez por cada cuenta, con sus propios datos. */
async function forEachAccount(fn: () => Promise<unknown>) {
  const { readAccounts } = await import("./auth/accounts");
  const { tenantOf } = await import("./auth/session");
  const { users } = await readAccounts().catch(() => ({ users: [] }));
  for (const u of users) await runAsTenant(tenantOf(u), fn).catch((err: Error) => console.error(`[segundo plano] ${u.email}: ${err.message}`));
}

/** Copia de seguridad del día (una por cuenta), si aún no existe. */
async function dailyBackup() {
  const { autoBackup } = await import("./backup");
  await autoBackup().catch((err: Error) => console.error(`[copia] ${err.message}`));
}

export function startReminders() {
  if (g.__reminders) return;
  let ticks = 0;
  g.__reminders = setInterval(() => {
    const fifth = ++ticks % 5 === 0;
    void forEachAccount(async () => {
      await checkDueTasks();
      await syncMessages();
      await syncWebForms();
      // Cada 5 minutos, recoge las propuestas y contratos aceptados en el portal
      // y actualiza las páginas de los referidos y tu calendario si han cambiado.
      if (fifth) {
        await syncFromPortal();
        const { publishAllReferrers } = await import("./referrals");
        await publishAllReferrers().catch((err: Error) => console.error(`[referidos] ${err.message}`));
        // Tu calendario suscrito (Google Calendar): solo si cambió alguna tarea o hito.
        const { publishCalendarFeed } = await import("./calendar-feed");
        await publishCalendarFeed().catch((err: Error) => console.error(`[calendario] ${err.message}`));
        await dailyBackup();
      }
    });
  }, INTERVAL_MS);
  // No impide que el proceso termine (p. ej. al parar el servidor).
  g.__reminders.unref?.();
  // Al arrancar, recoge ya lo que llegó al portal mientras estaba apagado (sin esperar al primer minuto).
  void forEachAccount(async () => {
    await checkDueTasks();
    await syncMessages();
    await syncWebForms();
    await dailyBackup();
  });
}
