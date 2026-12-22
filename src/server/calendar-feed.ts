import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { hasDue } from "@/core/calendar";
import { MAX_EVENTS, PAST_DAYS, TASK_MINUTES, type CalendarFeedSnapshot, type CalendarFeedStatus, type FeedEvent } from "@/core/calendar-feed";
import { portalConfig, portalFetch } from "./portal";
import { getStore } from "./registry";
import { currentTenant, tenantKey } from "./tenant";

/**
 * Calendario suscrito (ver src/core/calendar-feed.ts): la app publica en el portal tus
 * tareas pendientes con fecha y los hitos de tus proyectos; Google Calendar lo lee de
 * https://<portal>/cal/<token>.ics. Solo se publica cuando algo cambia (cada 5 minutos
 * en segundo plano, o al momento desde Ajustes).
 */

const META = "calendar:feed";

interface FeedState {
  /** Token del enlace (el portal solo guarda su hash). Sin token: desactivado. */
  token?: string;
  publishedHash?: string;
  publishedAt?: string;
  events?: number;
  lastError?: string;
}

const bad = (m: string, status = 400) => Object.assign(new Error(m), { status });
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const timeZone = () => process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const appUrl = () => process.env.APP_URL?.trim().replace(/\/+$/, "");

/** "YYYY-MM-DD" de una fecha en la zona horaria indicada. */
function ymdIn(iso: string, tz: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

/** Tareas pendientes con fecha e hitos pendientes de proyectos abiertos (incluye los atrasados de los últimos 60 días). */
export async function buildFeedEvents(now = new Date()): Promise<FeedEvent[]> {
  const store = getStore();
  const [tasks, projects, clients] = await Promise.all([store.listTasks(), store.listProjects(), store.listClients()]);
  const since = now.getTime() - PAST_DAYS * 86400_000;
  const clientName = new Map(clients.map((c) => [c.id, c.name]));
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  const base = appUrl();
  const tz = timeZone();
  const events: FeedEvent[] = [];

  for (const t of tasks) {
    if (t.done || !hasDue(t) || new Date(t.dueAt).getTime() < since) continue;
    const lead = t.leadId ? await store.getSavedLead(t.leadId) : undefined;
    const subject = t.clientId ? (clientName.get(t.clientId) ?? t.leadName) : (lead?.name ?? t.leadName);
    const project = t.projectId ? projectName.get(t.projectId) : undefined;
    const description = [
      project ? `Proyecto: ${project}` : "",
      lead?.phone ? `Teléfono: ${lead.phone}` : "",
      lead?.emails?.[0] ? `Email: ${lead.emails[0]}` : "",
      lead?.website ? `Web: ${lead.website}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const href = t.clientId ? `/clientes/${t.clientId}${t.projectId ? `?proyecto=${t.projectId}` : ""}` : t.leadId ? `/leads?lead=${t.leadId}` : "/tareas";
    events.push({
      uid: `task-${t.id}@leads-scraping`,
      title: `${t.title} · ${subject}`,
      start: new Date(t.dueAt).toISOString(),
      minutes: TASK_MINUTES,
      alarmMinutes: 15,
      ...(description ? { description } : {}),
      ...(lead?.address ? { location: lead.address } : {}),
      ...(base ? { url: `${base}${href}` } : {}),
    });
  }

  for (const p of projects) {
    if (p.status === "cancelled" || p.status === "delivered") continue;
    for (const m of p.milestones) {
      if (m.done || !m.dueAt || Number.isNaN(Date.parse(m.dueAt)) || Date.parse(m.dueAt) < since) continue;
      const client = clientName.get(p.clientId);
      events.push({
        uid: `milestone-${m.id}@leads-scraping`,
        title: `Hito: ${m.title} · ${p.name}`,
        start: ymdIn(m.dueAt, tz),
        allDay: true,
        description: [client ? `Cliente: ${client}` : "", `Proyecto: ${p.name}`].filter(Boolean).join("\n"),
        ...(base ? { url: `${base}/clientes/${p.clientId}?proyecto=${p.id}` } : {}),
      });
    }
  }

  return events.sort((a, b) => a.start.localeCompare(b.start)).slice(0, MAX_EVENTS);
}

async function calendarName() {
  const brand = (await getStore().getSettings()).portal?.brandName?.trim();
  return `${brand || "Leads Scraping"} · Tareas e hitos`;
}

async function portalProblem(res: Response) {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (res.status === 401) return bad("El portal rechazó el secreto: PORTAL_SECRET no coincide con el del portal.", 502);
  if (res.status === 404) return bad("El portal publicado aún no tiene el calendario: en la carpeta portal ejecuta «npm run deploy».", 502);
  return bad(`El portal respondió ${res.status}${body.error ? `: ${body.error}` : ""}`, 502);
}

const owner = () => encodeURIComponent(currentTenant().userId);
const g = globalThis as unknown as { __calendarFeed?: Map<string, Promise<unknown>> };

/** Una publicación a la vez por cuenta (la de segundo plano y la de Ajustes no se pisan). */
async function serial<T>(fn: () => Promise<T>): Promise<T> {
  const running = (g.__calendarFeed ??= new Map());
  const key = tenantKey();
  const prev = running.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  running.set(key, next);
  try {
    return await next;
  } finally {
    if (running.get(key) === next) running.delete(key);
  }
}

/**
 * Publica el calendario si está activado y ha cambiado algo (o siempre, con force).
 * Si falla, guarda el error para Ajustes y lo lanza.
 */
export function publishCalendarFeed({ force = false } = {}) {
  return serial(async () => {
    const store = getStore();
    const state = (await store.getMeta<FeedState>(META)) ?? {};
    if (!state.token || !portalConfig().configured) return state;
    const [events, name] = await Promise.all([buildFeedEvents(), calendarName()]);
    const tokenHash = sha256(state.token);
    const hash = sha256(JSON.stringify({ tokenHash, name, timeZone: timeZone(), events }));
    if (!force && hash === state.publishedHash) return state;
    const snapshot: CalendarFeedSnapshot = { version: 1, name, timeZone: timeZone(), publishedAt: new Date().toISOString(), events };
    try {
      const res = await portalFetch(`/calendar/${owner()}`, { method: "PUT", body: JSON.stringify({ tokenHash, snapshot }) });
      if (!res.ok) throw await portalProblem(res);
    } catch (err) {
      await store.setMeta(META, { ...state, lastError: (err as Error).message });
      throw err;
    }
    const next: FeedState = { token: state.token, publishedHash: hash, publishedAt: snapshot.publishedAt, events: events.length };
    await store.setMeta(META, next);
    return next;
  });
}

function requirePortal() {
  if (!portalConfig().configured) throw bad("Conecta primero el portal: añade PORTAL_URL y PORTAL_SECRET a .env.local.");
}

/** Activa el calendario o, si ya lo estaba, crea un enlace nuevo (el anterior deja de funcionar). */
export async function enableCalendarFeed({ renew = false } = {}) {
  requirePortal();
  const store = getStore();
  const state = (await store.getMeta<FeedState>(META)) ?? {};
  if (!state.token || renew) await store.setMeta(META, { token: randomBytes(24).toString("base64url") });
  await publishCalendarFeed({ force: true });
  return calendarFeedStatus();
}

/** Lo retira del portal: el enlace deja de funcionar y tu calendario lo dejará de mostrar. */
export async function disableCalendarFeed() {
  const store = getStore();
  if (portalConfig().configured) {
    const res = await portalFetch(`/calendar/${owner()}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) throw await portalProblem(res);
  }
  await store.setMeta(META, {});
  return calendarFeedStatus();
}

export async function calendarFeedStatus(): Promise<CalendarFeedStatus> {
  const { configured, url } = portalConfig();
  const state = (await getStore().getMeta<FeedState>(META)) ?? {};
  const status: CalendarFeedStatus = { portal: configured, enabled: Boolean(state.token) };
  if (!configured || !state.token) return status;
  let lastFetchedAt: string | undefined;
  try {
    const res = await portalFetch(`/calendar/${owner()}`);
    if (res.ok) lastFetchedAt = ((await res.json()) as { lastFetchedAt?: string }).lastFetchedAt;
  } catch {
    /* sin conexión: se muestra lo demás */
  }
  return {
    ...status,
    url: `${url}/cal/${state.token}.ics`,
    events: state.events,
    publishedAt: state.publishedAt,
    ...(lastFetchedAt ? { lastFetchedAt } : {}),
    ...(state.lastError ? { lastError: state.lastError } : {}),
  };
}
