import "server-only";
import { createHash } from "node:crypto";
import {
  PORTFOLIO_CATEGORIES,
  PORTFOLIO_KINDS,
  PORTFOLIO_LAYOUTS,
  portfolioSlug,
  publicProject,
  sortPortfolio,
  type Bilingual,
  type PortfolioImage,
  type PortfolioProject,
} from "@/core/portfolio";
import { siteBase } from "./referrals";
import { getStore } from "./registry";
import { currentTenant, tenantKey } from "./tenant";

/**
 * Portafolio de tu web.
 *
 * - La primera vez se traen los proyectos que ya tiene tu web (tuweb.com/projects.json).
 *   Desde entonces manda la app: cada cambio se publica en el portal y tu web lo lee de ahí.
 *   Si el portal no responde, tu web muestra los que lleva escritos.
 * - Las imágenes se guardan en la app y se copian al portal, que las sirve en /img/*.
 * - Si publicar falla (sin internet…), se reintenta solo cada minuto.
 * - La web es una sola: el portafolio es de la cuenta principal.
 */

const bad = (m: string, status = 400) => Object.assign(new Error(m), { status });
const notFound = () => bad("Proyecto no encontrado", 404);
const now = () => new Date().toISOString();
const STATE = "portfolio:state";
const OLD_PORTAL = "El portal publicado es una versión anterior: en la carpeta portal ejecuta «npm run deploy».";
const IMAGE_MAX = 1_200_000; // bytes, ya reducida por el navegador

interface State {
  /** Ya se trajeron los proyectos de la web. */
  imported?: boolean;
  /** Hay cambios sin publicar. */
  dirty?: boolean;
  publishedAt?: string;
  error?: string;
}

const isMain = () => currentTenant().dataKey === "";
const state = async () => (await getStore().getMeta<State>(STATE)) ?? {};
const setState = (patch: Partial<State>) => getStore().updateMeta<State>(STATE, (s) => ({ ...s, ...patch }));

function requireMain() {
  if (!isMain()) throw bad("Tu web muestra el portafolio de la cuenta principal", 403);
}

// ── Validación ──

const line = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");
const paragraph = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max) : "");

/** Texto en los dos idiomas: si falta uno, se usa el otro. */
function bilingual(v: unknown, max: number, clean = paragraph): Bilingual {
  const r = (typeof v === "string" ? { en: v, es: v } : (v ?? {})) as Record<string, unknown>;
  const en = clean(r.en, max);
  const es = clean(r.es, max);
  return { en: en || es, es: es || en };
}

function link(v: unknown, label: string) {
  const s = line(v, 500);
  if (!s) return undefined;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
    if (u.protocol === "https:" || u.protocol === "http:") return u.toString();
  } catch {
    /* no es una dirección */
  }
  throw bad(`${label}: escribe una dirección web válida`);
}

function oneOf<T extends string>(v: unknown, options: readonly { id: T }[], fallback: T): T {
  return options.find((o) => o.id === v)?.id ?? fallback;
}

const color = (v: unknown, fallback: string) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fallback);

/** Aplica al proyecto los campos recibidos. */
function apply(p: PortfolioProject, r: Record<string, unknown>): PortfolioProject {
  const next = { ...p };
  if ("title" in r) next.title = line(r.title, 120);
  if (!next.title) throw bad("Escribe el nombre del proyecto");
  if ("kind" in r) next.kind = oneOf(r.kind, PORTFOLIO_KINDS, p.kind);
  if ("category" in r) next.category = oneOf(r.category, PORTFOLIO_CATEGORIES, p.category);
  if ("layout" in r) next.layout = oneOf(r.layout, PORTFOLIO_LAYOUTS, p.layout);
  if ("type" in r) next.type = bilingual(r.type, 120, line);
  if ("summary" in r) next.summary = bilingual(r.summary, 600);
  if ("challenge" in r) next.challenge = bilingual(r.challenge, 3000);
  if ("solution" in r) next.solution = bilingual(r.solution, 5000);
  if (Array.isArray(r.technologies)) next.technologies = [...new Set(r.technologies.map((t) => line(t, 60)).filter(Boolean))].slice(0, 30);
  if ("url" in r) next.url = link(r.url, "Sitio en vivo");
  if ("repo" in r) next.repo = link(r.repo, "Código");
  if (Array.isArray(r.colors)) next.colors = [color(r.colors[0], p.colors[0]), color(r.colors[1], p.colors[1])];
  if (typeof r.featured === "boolean") next.featured = r.featured;
  if (typeof r.hidden === "boolean") next.hidden = r.hidden || undefined;
  return next;
}

const BLANK: Omit<PortfolioProject, "id" | "order" | "createdAt" | "updatedAt"> = {
  title: "",
  kind: "client",
  category: "client",
  type: { en: "", es: "" },
  summary: { en: "", es: "" },
  challenge: { en: "", es: "" },
  solution: { en: "", es: "" },
  technologies: [],
  layout: "site",
  colors: ["#8b7bff", "#22d3ee"],
  featured: false,
};

const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

// ── Imágenes ──

const SIGNATURES: [string, (b: Buffer) => boolean][] = [
  ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ["image/png", (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ["image/webp", (b) => b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP"],
];

/** "data:image/jpeg;base64,…" → archivo guardado. El tipo se decide por el contenido, no por lo que diga. */
async function saveImage(dataUrl: unknown): Promise<PortfolioImage> {
  const m = typeof dataUrl === "string" ? dataUrl.match(/^data:image\/[a-z+.-]+;base64,([A-Za-z0-9+/=]+)$/) : null;
  const bytes = m ? Buffer.from(m[1], "base64") : undefined;
  const type = bytes && SIGNATURES.find(([, test]) => test(bytes))?.[0];
  if (!bytes || !type) throw bad("La imagen debe ser JPG, PNG o WebP");
  if (bytes.length > IMAGE_MAX) throw bad("La imagen pesa demasiado (máximo 1,2 MB)");
  const id = createHash("sha256").update(bytes).digest("hex").slice(0, 40);
  await getStore().putFile({ id, type, data: bytes.toString("base64") });
  return { id, type };
}

/** Borra una imagen si ya no la usa ningún proyecto. */
async function dropImage(image?: PortfolioImage) {
  if (!image) return;
  const store = getStore();
  if (!(await store.listPortfolio()).some((p) => p.upload?.id === image.id)) await store.deleteFile(image.id);
}

export async function portfolioImage(id: string) {
  if (!/^[a-f0-9]{40}$/.test(id)) throw bad("Imagen no encontrada", 404);
  const file = await getStore().getFile(id);
  if (!file) throw bad("Imagen no encontrada", 404);
  return { type: file.type, bytes: Buffer.from(file.data, "base64") };
}

// ── Traer los de la web ──

const imports = new Map<string, Promise<string | undefined>>();

/** Trae los proyectos que ya tiene tu web, una sola vez. Devuelve por qué no pudo (o nada). */
function importFromSite(): Promise<string | undefined> {
  const key = tenantKey();
  const running = imports.get(key);
  if (running) return running;
  const p = doImport().finally(() => imports.delete(key));
  imports.set(key, p);
  return p;
}

async function doImport(): Promise<string | undefined> {
  const store = getStore();
  if ((await state()).imported) return undefined;
  if ((await store.listPortfolio()).length) {
    await setState({ imported: true }); // restaurado de una copia
    return undefined;
  }
  const site = (await siteBase())?.replace(/\/+$/, "");
  if (!site) return "Falta la dirección de tu web: ponla en Referidos → Ajustes → Web de los enlaces.";
  let raw: unknown;
  try {
    const res = await fetch(`${site}/projects.json`, { signal: AbortSignal.timeout(6000), cache: "no-store" });
    raw = res.ok ? await res.json() : undefined;
  } catch {
    return `No pude conectar con ${site} para traer los proyectos que ya tiene.`;
  }
  // La versión anterior de projects.json solo tenía nombres.
  if (!Array.isArray(raw) || !raw.length || !raw.every((x) => typeof x?.id === "string" && x.summary)) return `${site} aún no tiene publicada la versión que comparte sus proyectos.`;
  const t = now();
  const taken = new Set<string>();
  for (const [i, x] of (raw as Record<string, unknown>[]).entries()) {
    const id = /^[a-z0-9][a-z0-9-]{0,60}$/.test(x.id as string) && !taken.has(x.id as string) ? (x.id as string) : portfolioSlug(line(x.title, 120), taken);
    taken.add(id);
    const image = line(x.image, 500);
    await store.putPortfolioItem(clean({ ...apply({ ...BLANK, id, order: i, createdAt: t, updatedAt: t }, x), ...(image ? { image } : {}) }));
  }
  await setState({ imported: true });
  return undefined;
}

// ── Lectura ──

export async function listPortfolio() {
  const { portalConfig } = await import("./portal");
  const main = isMain();
  const blocked = main ? await importFromSite() : undefined;
  const store = getStore();
  const [items, s, site] = await Promise.all([main ? store.listPortfolio() : [], state(), siteBase()]);
  return {
    projects: sortPortfolio(items),
    categories: PORTFOLIO_CATEGORIES,
    site: site?.replace(/\/+$/, ""),
    main,
    portalConfigured: portalConfig().configured,
    /** Aún no se pudieron traer los de la web: sin ellos no se deja editar (se perderían). */
    blocked,
    publishError: s.dirty ? s.error : undefined,
  };
}

/** Id y nombre de cada proyecto (para asociar reseñas). */
export async function portfolioOptions() {
  if (!isMain()) return [];
  await importFromSite();
  return sortPortfolio(await getStore().listPortfolio()).map((p) => ({ id: p.id, title: p.title }));
}

// ── Cambios ──

async function changed() {
  await setState({ dirty: true });
  await publishPortfolio().catch(() => undefined); // el error queda guardado y se ve en la pantalla
}

async function requireReady() {
  requireMain();
  const why = await importFromSite();
  if (why) throw bad(`${why} Hasta traer los que ya tienes no se puede editar, para no borrarlos de tu web.`, 409);
}

/** Campos del proyecto y, opcional, imageData: "data:image/…" (imagen nueva). Va el primero. */
export async function createPortfolioItem(raw: unknown) {
  await requireReady();
  const r = (raw ?? {}) as Record<string, unknown>;
  const store = getStore();
  const all = await store.listPortfolio();
  const t = now();
  const item = apply({ ...BLANK, id: "", order: Math.min(0, ...all.map((p) => p.order)) - 1, createdAt: t, updatedAt: t }, r);
  if (!item.summary.en) throw bad("Escribe un resumen (al menos en un idioma)");
  item.id = portfolioSlug(item.title, all.map((p) => p.id));
  if (r.imageData) item.upload = await saveImage(r.imageData);
  await store.putPortfolioItem(clean(item));
  await changed();
  return item;
}

/** Cambia los campos recibidos. imageData: imagen nueva; null la quita. */
export async function updatePortfolioItem(id: string, raw: unknown) {
  await requireReady();
  const r = (raw ?? {}) as Record<string, unknown>;
  const store = getStore();
  const current = await store.getPortfolioItem(id);
  if (!current) throw notFound();
  const next = { ...apply(current, r), updatedAt: now() };
  if (r.imageData) next.upload = await saveImage(r.imageData);
  else if (r.imageData === null) {
    next.upload = undefined;
    next.image = undefined;
  }
  await store.putPortfolioItem(clean(next));
  if (current.upload && current.upload.id !== next.upload?.id) await dropImage(current.upload);
  await changed();
  return next;
}

export async function deletePortfolioItem(id: string) {
  await requireReady();
  const store = getStore();
  const current = await store.getPortfolioItem(id);
  if (!current) throw notFound();
  await store.deletePortfolioItem(id);
  await dropImage(current.upload);
  await changed();
}

/** Nuevo orden: { ids } con todos los proyectos. */
export async function reorderPortfolio(raw: unknown) {
  await requireReady();
  const ids = (raw as { ids?: unknown } | undefined)?.ids;
  const store = getStore();
  const all = await store.listPortfolio();
  if (!Array.isArray(ids) || ids.length !== all.length || new Set(ids).size !== ids.length || !all.every((p) => ids.includes(p.id))) throw bad("La lista cambió mientras la ordenabas: recarga la página", 409);
  for (const p of all) {
    const order = ids.indexOf(p.id);
    if (order !== p.order) await store.putPortfolioItem({ ...p, order });
  }
  await changed();
}

// ── Portal ──

const queue = new Map<string, Promise<unknown>>();

/** Publica el portafolio si hay cambios pendientes (o siempre, con force). Una publicación detrás de otra. */
export function publishPortfolio({ force = false } = {}): Promise<boolean> {
  const key = tenantKey();
  const run = (queue.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => doPublish(force));
  queue.set(key, run);
  return run;
}

async function doPublish(force: boolean) {
  const { portalConfig, portalFetch } = await import("./portal");
  const { configured, url } = portalConfig();
  if (!isMain() || !configured || !url) return false;
  const s = await state();
  if (!s.imported || (!force && !s.dirty)) return false;
  const store = getStore();
  try {
    // Se marca limpio antes de leer: si cambia algo mientras se publica, vuelve a quedar pendiente.
    await setState({ dirty: false });
    const visible = sortPortfolio((await store.listPortfolio()).filter((p) => !p.hidden));
    const check = async (res: Response) => {
      if (!res.ok) throw bad(res.status === 404 ? OLD_PORTAL : `El portal respondió ${res.status} al publicar el portafolio`, 502);
      return res;
    };
    const { ids } = (await (await check(await portalFetch("/portfolio/images"))).json()) as { ids: string[] };
    const there = new Set(ids);
    for (const { upload } of visible) {
      if (!upload || there.has(upload.id)) continue;
      const file = await store.getFile(upload.id);
      if (!file) continue;
      await check(await portalFetch(`/portfolio/images/${upload.id}`, { method: "PUT", body: JSON.stringify({ type: file.type, data: file.data }) }));
      there.add(upload.id);
    }
    const projects = visible.map((p) => publicProject(p.upload && !there.has(p.upload.id) ? { ...p, upload: undefined } : p, url));
    const keep = visible.flatMap((p) => (p.upload ? [p.upload.id] : []));
    await check(await portalFetch("/portfolio", { method: "PUT", body: JSON.stringify({ projects, images: keep }) }));
    await setState({ publishedAt: now(), error: undefined });
    return true;
  } catch (err) {
    await setState({ dirty: true, error: (err as Error).message });
    throw err;
  }
}

