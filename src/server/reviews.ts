import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { Client, Project } from "@/core/clients";
import { REVIEW_TEXT_MAX, guessPortfolio, publicReview, sortReviews, type PublicReview, type Review, type ReviewInbound, type ReviewStatus } from "@/core/reviews";
import { bumpLive } from "./live";
import { portfolioOptions } from "./portfolio";
import { siteBase } from "./referrals";
import { getStore } from "./registry";
import { currentTenant, tenantKey } from "./tenant";

/**
 * Reseñas de tu web.
 *
 * - Tu web envía cada reseña al portal; la app la recoge (como los formularios) y queda
 *   pendiente. Nada se publica hasta que la apruebas aquí.
 * - Al aprobar, ocultar o borrar, la app manda al portal la lista publicada completa y tu
 *   web la lee de ahí. Si falla (sin internet…), se reintenta sola cada minuto.
 * - Un cliente también puede dejarla desde su portal, en la página de su proyecto: llega ya
 *   asociada. Las de tu web las asocias tú. Si el proyecto está en tu portafolio, la reseña
 *   se ve también en su ficha.
 * - La web es una sola: las reseñas son de la cuenta principal.
 */

const bad = (m: string, status = 400) => Object.assign(new Error(m), { status });
const notFound = () => bad("Reseña no encontrada", 404);
const now = () => new Date().toISOString();
const CURSOR = "reviews:cursor";
const PUBLISHED = "reviews:published";
const OLD_PORTAL = "El portal publicado es una versión anterior: en la carpeta portal ejecuta «npm run deploy».";

type PublishState = { hash?: string; at?: string; error?: string };

const isMain = () => currentTenant().dataKey === "";

function line(v: unknown, max: number) {
  return typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) || undefined : undefined;
}
function paragraph(v: unknown, max: number) {
  return typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max) || undefined : undefined;
}
function ratingOf(v: unknown) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 5) throw bad("La valoración va de 1 a 5 estrellas");
  return n;
}
function emailOf(v: unknown) {
  const e = line(v, 200)?.toLowerCase();
  if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw bad("Email no válido");
  return e;
}
/** "misitio.com/caso" → "https://misitio.com/caso". Solo http(s). */
function linkOf(v: unknown) {
  const raw = line(v, 500);
  if (!raw) return undefined;
  let url: URL | undefined;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[^/:]+:\d/.test(raw) ? raw : `https://${raw}`);
  } catch {
    /* se avisa abajo */
  }
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname.includes(".") || url.username || url.password) throw bad("El enlace no es válido: escribe una dirección como https://misitio.com");
  return url.href;
}
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== false)) as T;

// ── Lectura ──

export interface ReviewView extends Review {
  /** Cliente tuyo: el del portal, el que asociaste o el que tiene el mismo email. */
  client?: { id: string; name: string };
  project?: { id: string; name: string };
  /** Ficha del portafolio donde se muestra. */
  showsIn?: string;
}

/** Resuelve a quién y a qué proyecto se refiere cada reseña. */
async function resolver() {
  const store = getStore();
  const [clients, projects] = await Promise.all([store.listClients(), store.listProjects()]);
  const byId = new Map<string, Client>(clients.map((c) => [c.id, c]));
  const byEmail = new Map<string, Client>(clients.filter((c) => c.email).map((c) => [c.email!.trim().toLowerCase(), c]));
  const projectById = new Map<string, Project>(projects.map((p) => [p.id, p]));
  return {
    clients: byId,
    projects,
    of(r: Review) {
      const project = r.projectId ? projectById.get(r.projectId) : undefined;
      const client = (r.clientId && byId.get(r.clientId)) || (r.email && byEmail.get(r.email)) || undefined;
      return { client, project, showsIn: (r.portfolioId ?? project?.portfolioId) || undefined };
    },
  };
}

export async function listReviews() {
  await syncReviews().catch((err: Error) => console.error(`[reseñas] ${err.message}`));
  const store = getStore();
  const [reviews, find, state, site, items] = await Promise.all([store.listReviews(), resolver(), store.getMeta<PublishState>(PUBLISHED), siteBase(), portfolioOptions()]);
  const { portalConfig } = await import("./portal");
  return {
    reviews: sortReviews(reviews).map((r): ReviewView => {
      const { client, project, showsIn } = find.of(r);
      return clean({ ...r, client: client && { id: client.id, name: client.name }, project: project && { id: project.id, name: project.name }, showsIn });
    }),
    /** Para asociar una reseña: tus proyectos y los del portafolio de tu web. */
    projects: find.projects
      .map((p) => {
        const client = find.clients.get(p.clientId)?.name ?? "";
        const suggested = p.portfolioId ?? guessPortfolio(items, [client, p.name]);
        return { id: p.id, name: p.name, client, ...(suggested ? { portfolioId: suggested } : {}) };
      })
      .sort((a, b) => a.client.localeCompare(b.client, "es") || a.name.localeCompare(b.name, "es")),
    portfolio: items,
    /** Enlace que abre directamente el formulario de reseña. */
    link: site ? `${site.replace(/\/+$/, "")}/?review` : undefined,
    linkEs: site ? `${site.replace(/\/+$/, "")}/es/?review` : undefined,
    main: isMain(),
    portalConfigured: portalConfig().configured,
    publishError: state?.error,
  };
}

// ── Cambios ──

async function saved(id: string) {
  await publishReviews().catch(() => undefined); // el error queda guardado y se ve en la pantalla
  const r = await getStore().getReview(id);
  if (!r) throw notFound();
  return r;
}

/** Añade una reseña que te dejaron por otra vía (Google, WhatsApp…). */
export async function createReview(raw: unknown) {
  const r = (raw ?? {}) as Record<string, unknown>;
  const name = line(r.name, 120);
  const text = paragraph(r.text, REVIEW_TEXT_MAX);
  if (!name) throw bad("Escribe el nombre de quien la dejó");
  if (!text) throw bad("Escribe el texto de la reseña");
  const t = now();
  const status: ReviewStatus = r.status === "published" ? "published" : "hidden";
  const review = clean<Review>({
    id: randomUUID(),
    name,
    company: line(r.company, 120),
    email: emailOf(r.email),
    rating: ratingOf(r.rating),
    text,
    status,
    source: "manual",
    origin: line(r.origin, 40),
    date: typeof r.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : t.slice(0, 10),
    ...(status === "published" ? { publishedAt: t } : {}),
    createdAt: t,
    updatedAt: t,
  });
  await getStore().putReview(review);
  return saved(review.id);
}

/**
 * { status?, pinned?, reply?, name?, company?, email?, projectId?, portfolioId?, link? } y, solo en las que añadiste tú,
 * { rating?, text?, origin?, date? }: lo que escribió otra persona no se puede cambiar.
 */
export async function updateReview(id: string, raw: unknown) {
  const r = (raw ?? {}) as Record<string, unknown>;
  const store = getStore();
  const current = await store.getReview(id);
  if (!current) throw notFound();
  const next: Review = { ...current, updatedAt: now() };
  if (r.status !== undefined) {
    if (r.status !== "pending" && r.status !== "published" && r.status !== "hidden") throw bad("Estado no válido");
    next.status = r.status;
    if (r.status === "published") next.publishedAt = current.publishedAt ?? now();
    else next.pinned = undefined;
  }
  if ("pinned" in r) next.pinned = r.pinned === true && next.status === "published";
  if ("reply" in r) next.reply = paragraph(r.reply, 1000);
  if ("link" in r) next.link = linkOf(r.link);
  if ("company" in r) next.company = line(r.company, 120);
  if ("email" in r) next.email = emailOf(r.email);
  if ("name" in r) {
    const name = line(r.name, 120);
    if (!name) throw bad("El nombre no puede quedar vacío");
    next.name = name;
  }
  if ("projectId" in r) {
    if (r.projectId) {
      const project = typeof r.projectId === "string" ? await store.getProject(r.projectId) : undefined;
      if (!project) throw bad("Ese proyecto no existe");
      next.projectId = project.id;
      next.clientId = project.clientId;
    } else {
      next.projectId = undefined;
      // Si llegó del portal, sigue siendo de ese cliente.
      if (current.source !== "portal") next.clientId = undefined;
    }
  }
  if ("portfolioId" in r) {
    next.portfolioId = line(r.portfolioId, 80) ?? "";
    // Se recuerda en el proyecto: sus próximas reseñas irán solas a la misma ficha.
    const project = next.projectId ? await store.getProject(next.projectId) : undefined;
    if (project && next.portfolioId && project.portfolioId !== next.portfolioId) await store.putProject({ ...project, portfolioId: next.portfolioId });
  }
  if ("rating" in r || "text" in r || "origin" in r || "date" in r) {
    if (current.source !== "manual") throw bad("El texto y las estrellas de una reseña que escribió otra persona no se pueden cambiar");
    if ("rating" in r) next.rating = ratingOf(r.rating);
    if ("origin" in r) next.origin = line(r.origin, 40);
    if (typeof r.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date)) next.date = r.date;
    if ("text" in r) {
      const text = paragraph(r.text, REVIEW_TEXT_MAX);
      if (!text) throw bad("El texto no puede quedar vacío");
      next.text = text;
    }
  }
  await store.putReview(clean(next));
  return saved(id);
}

export async function deleteReview(id: string) {
  const store = getStore();
  if (!(await store.getReview(id))) throw notFound();
  await store.deleteReview(id);
  await publishReviews().catch(() => undefined);
}

// ── Portal ──

const queue = new Map<string, Promise<unknown>>();

/** Manda al portal las reseñas publicadas. Sin cambios desde la última vez, no hace nada. Una detrás de otra. */
export function publishReviews({ force = false } = {}): Promise<boolean> {
  const key = tenantKey();
  const run = (queue.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => doPublish(force));
  queue.set(key, run);
  return run;
}

async function doPublish(force: boolean) {
  const { portalConfig, portalFetch } = await import("./portal");
  if (!isMain() || !portalConfig().configured) return false;
  const store = getStore();
  const [all, find, state] = await Promise.all([store.listReviews(), resolver(), store.getMeta<PublishState>(PUBLISHED)]);
  const list: PublicReview[] = sortReviews(all.filter((r) => r.status === "published")).map((r) => {
    const { client, showsIn } = find.of(r);
    return publicReview(r, Boolean(client), showsIn);
  });
  const hash = createHash("sha256").update(JSON.stringify(list)).digest("hex");
  if (!force && state?.hash === hash && !state.error) return false;
  if (!list.length && !state) return false; // nunca se publicó nada
  try {
    const res = await portalFetch("/reviews", { method: "PUT", body: JSON.stringify({ reviews: list }) });
    if (!res.ok) throw bad(res.status === 404 ? OLD_PORTAL : `El portal respondió ${res.status} al publicar las reseñas`, 502);
    await store.setMeta(PUBLISHED, { hash, at: now() });
    return true;
  } catch (err) {
    await store.setMeta(PUBLISHED, { ...state, error: (err as Error).message });
    throw err;
  }
}

const lastSync = new Map<string, number>();
const running = new Map<string, Promise<number>>();

/** Recoge las reseñas nuevas del portal (y reintenta publicar si quedó algo pendiente). Devuelve cuántas llegaron. */
export function syncReviews({ force = false } = {}): Promise<number> {
  const key = tenantKey();
  const current = running.get(key);
  if (current) return current;
  if (!isMain() || (!force && Date.now() - (lastSync.get(key) ?? 0) < 10_000)) return Promise.resolve(0);
  lastSync.set(key, Date.now());
  const p = doSync().finally(() => running.delete(key));
  running.set(key, p);
  return p;
}

async function doSync() {
  const { portalConfig, portalFetch } = await import("./portal");
  if (!portalConfig().configured) return 0;
  const store = getStore();
  const cursor = (await store.getMeta<number>(CURSOR)) ?? 0;
  const res = await portalFetch(`/reviews?after=${cursor}&owner=${encodeURIComponent(currentTenant().userId)}`);
  if (res.status === 404) return 0; // portal sin actualizar
  if (!res.ok) throw bad(`El portal respondió ${res.status} al pedir las reseñas`, 502);
  const { items } = (await res.json()) as { items: ReviewInbound[] };

  const known = new Set((await store.listReviews()).map((r) => r.inboundId));
  const fresh: Review[] = [];
  const fromPortal = items.some((i) => i.projectId) ? { find: await resolver(), items: await portfolioOptions() } : undefined;
  for (const item of items) {
    if (known.has(item.id)) continue;
    const t = now();
    // Desde el portal llega con su proyecto; si aún no sabe cuál es en tu portafolio, se busca por el nombre.
    const project = item.projectId ? fromPortal?.find.projects.find((p) => p.id === item.projectId) : undefined;
    const client = item.clientId ? fromPortal?.find.clients.get(item.clientId) : undefined;
    const review = clean<Review>({
      id: randomUUID(),
      name: item.name,
      company: item.company,
      email: (item.email ?? client?.email)?.toLowerCase(),
      rating: item.rating,
      text: item.text,
      lang: item.lang,
      status: "pending",
      source: item.clientId ? "portal" : "web",
      clientId: item.clientId,
      projectId: item.projectId,
      portfolioId: project && !project.portfolioId ? guessPortfolio(fromPortal!.items, [client?.name, project.name]) : undefined,
      consent: item.privacy ? { version: item.privacy, at: item.createdAt } : undefined,
      inboundId: item.id,
      date: item.createdAt.slice(0, 10),
      createdAt: t,
      updatedAt: t,
    });
    await store.putReview(review);
    fresh.push(review);
  }
  if (items.length) {
    const upto = Math.max(cursor, ...items.map((i) => i.seq));
    await store.setMeta(CURSOR, upto);
    // Ya están aquí: el portal borra sus datos personales.
    await portalFetch("/reviews/ack", { method: "POST", body: JSON.stringify({ upto }) }).catch((err: Error) => console.error(`[reseñas] no se pudieron borrar del portal: ${err.message}`));
  }
  if (fresh.length) {
    bumpLive("leads"); // recarga la pantalla abierta
    const { notifyAll } = await import("./notifications");
    for (const r of fresh)
      await notifyAll({ title: `Nueva reseña de ${r.name} (${r.rating}/5)`, body: r.text.slice(0, 160), url: "/resenas", tag: `review-${r.id}`, source: "portal" }).catch(() => 0);
  }
  await publishReviews().catch(() => undefined);
  return fresh.length;
}
