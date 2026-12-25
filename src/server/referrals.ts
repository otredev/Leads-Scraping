import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { leadDedupeKey, type SavedLead } from "@/core/lead";
import { initialStage, uniqueId, type Tag } from "@/core/crm";
import { normalizePhone } from "@/core/phone";
import type { Client } from "@/core/clients";
import type { Expense } from "@/core/finance";
import {
  DEFAULT_REFERRAL_PERCENT,
  REF_CODE_RE,
  REFERRER_SNAPSHOT_VERSION,
  makeRefCode,
  normalizeReferrer,
  referralLink,
  referrerStats,
  type Payout,
  type ReferralSettings,
  type Referrer,
  type ReferrerSnapshot,
  type ReferrerStats,
  type ReferrerStatus,
  type WebInbound,
} from "@/core/referrals";
import { defaultCountry } from "./config";
import { bumpLive } from "./live";
import { getStore } from "./registry";
import { currentTenant, tenantKey } from "./tenant";

/**
 * Referidos y contactos de tu web.
 *
 * - Los referidos se guardan aquí (con sus comisiones pagadas). Su página privada
 *   vive en el portal: la app le publica un resumen (snapshot) con PORTAL_SECRET,
 *   igual que el portal del cliente.
 * - Tu web envía al portal los formularios de contacto y las solicitudes para ser
 *   referido, y cuenta las visitas de cada enlace. La app lo recoge cada minuto:
 *   los contactos entran como leads (etapa inicial, etiqueta "Web") y las
 *   solicitudes como referidos pendientes de aprobar.
 */

const bad = (m: string, status = 400) => Object.assign(new Error(m), { status });
const notFound = (m: string) => bad(m, 404);
const now = () => new Date().toISOString();
const today = () => now().slice(0, 10);
const META_CURSOR = "web:cursor";

function str(v: unknown, max = 200): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim().replace(/\s+/g, " ").slice(0, max);
  return t || undefined;
}

function text(v: unknown, max = 5000): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.replace(/\r\n/g, "\n").trim().slice(0, max);
  return t || undefined;
}

function email(v: unknown) {
  const e = str(v, 200)?.toLowerCase();
  if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw bad("Email no válido");
  return e;
}

function percentOf(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  if (!Number.isFinite(n) || n < 0 || n > 100) throw bad("El porcentaje debe estar entre 0 y 100");
  return Math.round(n * 100) / 100;
}

function withPhone<T extends { phone?: string; phoneE164?: string }>(r: T, phone: string | null | undefined): T {
  if (phone === undefined) return r;
  if (phone === null) return { ...r, phone: undefined, phoneE164: undefined };
  const n = normalizePhone(phone, defaultCountry());
  return { ...r, phone: n?.display ?? phone, phoneE164: n?.e164 };
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(24).toString("base64url");

// ── Ajustes ──

export async function referralSettings(): Promise<Required<Pick<ReferralSettings, "defaultPercent">> & ReferralSettings> {
  const s = await getStore().getSettings();
  return { defaultPercent: DEFAULT_REFERRAL_PERCENT, ...s.referrals };
}

/** Web de los enlaces: la de los referidos, la de tu marca o, si no hay, el portal (/r/CODIGO). */
export async function siteBase() {
  const s = await getStore().getSettings();
  const site = s.referrals?.siteUrl || s.portal?.website;
  return site?.trim() || undefined;
}

export async function linkFor(code: string) {
  const site = await siteBase();
  if (site) return referralLink(site, code);
  const { portalConfig } = await import("./portal");
  const url = portalConfig().url;
  return url ? `${url}/r/${encodeURIComponent(code)}` : `?ref=${code}`;
}

export async function saveReferralSettings(raw: unknown) {
  const r = (raw ?? {}) as Record<string, unknown>;
  const store = getStore();
  const settings = await store.getSettings();
  const next: ReferralSettings = { ...settings.referrals };
  if ("defaultPercent" in r) {
    const p = percentOf(r.defaultPercent);
    if (p === undefined) delete next.defaultPercent;
    else next.defaultPercent = p;
  }
  if ("siteUrl" in r) {
    const w = str(r.siteUrl, 300);
    if (!w) delete next.siteUrl;
    else {
      try {
        const u = new URL(/^https?:\/\//i.test(w) ? w : `https://${w}`);
        if (!u.hostname.includes(".") && u.hostname !== "localhost") throw new Error();
        next.siteUrl = u.origin + u.pathname.replace(/\/+$/, "");
      } catch {
        throw bad("Web no válida");
      }
    }
  }
  if ("terms" in r) {
    const t = text(r.terms, 3000);
    if (!t) delete next.terms;
    else next.terms = t;
  }
  await store.saveSettings({ ...settings, referrals: next });
  scheduleReferrers();
  return next;
}

// ── Lectura ──

export interface ReferrerView extends Referrer {
  link: string;
  /** Página privada en el portal (si está activada). */
  pageUrl?: string;
  stats: ReferrerStats;
  /** Contactos de tu web que llegaron con su enlace. */
  leads: number;
}

async function views(list: Referrer[]): Promise<ReferrerView[]> {
  const store = getStore();
  const [clients, projects, leads] = await Promise.all([store.listClients(), store.listProjects(), store.listSavedLeads()]);
  const { portalConfig } = await import("./portal");
  const portal = portalConfig();
  const out: ReferrerView[] = [];
  for (const raw of list) {
    const r = normalizeReferrer(raw);
    out.push({
      ...r,
      link: await linkFor(r.code),
      ...(r.token && portal.url ? { pageUrl: `${portal.url}/ref/${r.token}` } : {}),
      stats: referrerStats(r, clients, projects),
      leads: leads.filter((l) => l.referrerId === r.id).length,
    });
  }
  return out;
}

export async function listReferrers() {
  await syncWeb().catch((err: Error) => console.error(`[web] ${err.message}`));
  const store = getStore();
  const [list, settings] = await Promise.all([store.listReferrers(), referralSettings()]);
  const { portalConfig } = await import("./portal");
  const { financeSettings } = await import("./finance");
  return {
    referrers: await views(list),
    settings,
    site: await siteBase(),
    portalConfigured: portalConfig().configured,
    currency: (await financeSettings()).currency,
  };
}

export async function getReferrer(id: string) {
  const r = await getStore().getReferrer(id);
  if (!r) throw notFound("Referido no encontrado");
  return (await views([r]))[0];
}

/** Para elegir el referido de un cliente o lead. */
export async function referrerOptions() {
  return (await getStore().listReferrers())
    .filter((r) => r.status === "active" || r.status === "paused")
    .map((r) => ({ id: r.id, name: r.name, code: r.code, percent: r.percent }));
}

// ── Cambios ──

async function freeCode(name: string) {
  return makeRefCode(name, (await getStore().listReferrers()).map((r) => r.code));
}

export async function createReferrer(raw: unknown) {
  const r = (raw ?? {}) as Record<string, unknown>;
  const name = str(r.name, 120);
  if (!name) throw bad("Escribe el nombre del referido");
  const store = getStore();
  const settings = await referralSettings();
  let code = str(r.code, 16)?.toUpperCase();
  if (code) {
    if (!REF_CODE_RE.test(code)) throw bad("El código debe tener de 4 a 16 letras o números");
    if ((await store.listReferrers()).some((x) => x.code === code)) throw bad("Ese código ya lo usa otro referido");
  } else code = await freeCode(name);
  const t = now();
  const status: ReferrerStatus = r.status === "pending" ? "pending" : "active";
  const referrer = withPhone<Referrer>(
    {
      id: randomUUID(),
      code,
      name,
      email: email(r.email),
      percent: percentOf(r.percent) ?? settings.defaultPercent,
      status,
      source: "manual",
      notes: text(r.notes),
      ...(status === "active" ? { token: newToken() } : {}),
      payouts: [],
      createdAt: t,
      updatedAt: t,
    },
    str(r.phone, 40),
  );
  await store.putReferrer(clean(referrer));
  await publishReferrer(referrer.id).catch(() => undefined);
  return getReferrer(referrer.id);
}

const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/**
 * Cambia datos, porcentaje, código o estado:
 * { name?, email?, phone?, percent?, notes?, code?, status?: "active"|"paused"|"rejected", regenerateToken?: true }
 * Aprobar = status "active" (crea su página privada); rechazar = "rejected".
 */
export async function updateReferrer(id: string, raw: unknown) {
  const r = (raw ?? {}) as Record<string, unknown>;
  const store = getStore();
  const current = await store.getReferrer(id);
  if (!current) throw notFound("Referido no encontrado");
  let next: Referrer = { ...normalizeReferrer(current), updatedAt: now() };
  const oldCode = current.code;
  if ("name" in r) {
    const name = str(r.name, 120);
    if (!name) throw bad("El nombre no puede quedar vacío");
    next.name = name;
  }
  if ("email" in r) next.email = r.email ? email(r.email) : undefined;
  if ("phone" in r) next = withPhone(next, str(r.phone, 40) ?? null);
  if ("notes" in r) next.notes = text(r.notes);
  if ("percent" in r) next.percent = percentOf(r.percent) ?? next.percent;
  if ("code" in r) {
    const code = str(r.code, 16)?.toUpperCase();
    if (!code || !REF_CODE_RE.test(code)) throw bad("El código debe tener de 4 a 16 letras o números");
    if (code !== oldCode && (await store.listReferrers()).some((x) => x.code === code)) throw bad("Ese código ya lo usa otro referido");
    next.code = code;
  }
  if (typeof r.status === "string") {
    if (!["active", "paused", "rejected", "pending"].includes(r.status)) throw bad("Estado no válido");
    next.status = r.status as ReferrerStatus;
  }
  if (next.status === "active" && !next.token) next.token = newToken();
  if (r.regenerateToken === true) next.token = newToken();
  delete next.publishedHash; // fuerza la publicación
  await store.putReferrer(clean(next));
  if (oldCode !== next.code) await unpublishCode(oldCode).catch(() => undefined);
  await publishReferrer(id).catch(() => undefined);
  return getReferrer(id);
}

/** Borra el referido: sus clientes y leads dejan de estar enlazados (conservan el canal). */
export async function deleteReferrer(id: string) {
  const store = getStore();
  const current = await store.getReferrer(id);
  if (!current) throw notFound("Referido no encontrado");
  for (const c of (await store.listClients()).filter((x) => x.referrerId === id)) {
    const next: Client = { ...c, updatedAt: now() };
    delete next.referrerId;
    delete next.referralPercent;
    delete next.referredAt;
    delete next.referralProjectId;
    await store.putClient(next);
  }
  const leadIds = (await store.listSavedLeads()).filter((l) => l.referrerId === id).map((l) => l.id);
  if (leadIds.length) await store.updateLeads(leadIds, { referrerId: null });
  await unpublishCode(current.code).catch(() => undefined);
  await store.deleteReferrer(id);
}

/** Registra una comisión pagada: { amount, date?, currency?, note?, asExpense?: boolean (por defecto sí) }. */
export async function addPayout(id: string, raw: unknown) {
  const r = (raw ?? {}) as Record<string, unknown>;
  const store = getStore();
  const current = await store.getReferrer(id);
  if (!current) throw notFound("Referido no encontrado");
  const amount = typeof r.amount === "number" ? r.amount : Number(String(r.amount ?? "").replace(",", "."));
  if (!Number.isFinite(amount) || amount <= 0) throw bad("Escribe el importe pagado");
  const date = typeof r.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : today();
  const { financeSettings } = await import("./finance");
  const fin = await financeSettings();
  const currency = (str(r.currency, 3) ?? fin.currency).toUpperCase();
  const payout: Payout = { id: randomUUID(), date, amount: Math.round(amount * 100) / 100, currency, ...(text(r.note, 300) ? { note: text(r.note, 300) } : {}) };
  // En Finanzas, como gasto de captación del canal "Referido" (solo si es la moneda de Finanzas).
  if (r.asExpense !== false && currency === fin.currency) {
    const t = now();
    const expense: Expense = {
      id: randomUUID(),
      date,
      amount: payout.amount,
      concept: `Comisión de referido · ${current.name}`,
      category: "fees",
      type: "acquisition",
      channel: "Referido",
      vendor: current.name,
      ...(payout.note ? { notes: payout.note } : {}),
      createdAt: t,
      updatedAt: t,
    };
    await store.putExpense(expense);
    payout.expenseId = expense.id;
  }
  const next = { ...normalizeReferrer(current), payouts: [payout, ...(current.payouts ?? [])], updatedAt: now() };
  await store.putReferrer(next);
  await publishReferrer(id).catch(() => undefined);
  return getReferrer(id);
}

export async function deletePayout(id: string, payoutId: string) {
  const store = getStore();
  const current = await store.getReferrer(id);
  if (!current) throw notFound("Referido no encontrado");
  const payout = current.payouts?.find((p) => p.id === payoutId);
  if (!payout) throw notFound("Pago no encontrado");
  if (payout.expenseId && (await store.getExpense(payout.expenseId))) await store.deleteExpense(payout.expenseId);
  await store.putReferrer({ ...normalizeReferrer(current), payouts: current.payouts.filter((p) => p.id !== payoutId), updatedAt: now() });
  await publishReferrer(id).catch(() => undefined);
  return getReferrer(id);
}

// ── Portal: página privada del referido ──

async function buildReferrerSnapshot(r: Referrer): Promise<ReferrerSnapshot> {
  const view = (await views([r]))[0];
  const settings = await getStore().getSettings();
  const { buildSite } = await import("./portal");
  const site = await buildSite();
  return {
    version: REFERRER_SNAPSHOT_VERSION,
    code: r.code,
    name: r.name,
    status: r.status === "paused" ? "paused" : "active",
    percent: r.percent,
    link: view.link,
    brand: site.brand,
    timeZone: site.timeZone,
    ...(settings.referrals?.terms ? { terms: settings.referrals.terms } : {}),
    leads: view.leads,
    earned: view.stats.earned,
    expected: view.stats.expected,
    paidOut: view.stats.paidOut,
    pending: view.stats.pending,
    // Solo el nombre del negocio y su comisión: ni nombres de proyectos, ni pagos, ni notas.
    clients: view.stats.clients.map((c) => ({ name: c.name, since: c.since, percent: c.percent, commission: c.commission, expected: c.expected, hasProject: Boolean(c.project) })),
    payouts: r.payouts.map((p) => ({ date: p.date, amount: p.amount, currency: p.currency, ...(p.note ? { note: p.note } : {}) })),
    publishedAt: now(),
  };
}

const snapshotHash = (s: ReferrerSnapshot) => createHash("sha256").update(JSON.stringify({ ...s, publishedAt: "" })).digest("hex");

async function unpublishCode(code: string) {
  const { portalConfig, portalFetch } = await import("./portal");
  if (!portalConfig().configured) return;
  const res = await portalFetch(`/referrers/${encodeURIComponent(code)}?owner=${encodeURIComponent(currentTenant().userId)}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw bad(`El portal respondió ${res.status} al quitar el referido`, 502);
}

/** Publica (o retira, si no está activo) la página del referido. Sin cambios desde la última vez, no hace nada. */
export async function publishReferrer(id: string, { force = false } = {}) {
  const store = getStore();
  const r0 = await store.getReferrer(id);
  if (!r0) throw notFound("Referido no encontrado");
  const r = normalizeReferrer(r0);
  const { portalConfig, portalFetch } = await import("./portal");
  if (!portalConfig().configured) return r;
  const save = async (patch: Partial<Referrer>) => {
    const fresh = normalizeReferrer((await store.getReferrer(id)) ?? r);
    const next = clean({ ...fresh, ...patch });
    await store.putReferrer(next);
    return next;
  };
  try {
    if ((r.status !== "active" && r.status !== "paused") || !r.token) {
      if (r.publishedAt) {
        await unpublishCode(r.code);
        return save({ publishedAt: undefined, publishedHash: undefined, lastError: undefined });
      }
      return r;
    }
    const snapshot = await buildReferrerSnapshot(r);
    const hash = snapshotHash(snapshot);
    if (!force && r.publishedHash === hash && r.publishedAt) return r;
    const res = await portalFetch(`/referrers/${encodeURIComponent(r.code)}`, {
      method: "PUT",
      body: JSON.stringify({ tokenHash: hashToken(r.token), owner: currentTenant().userId, snapshot }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw bad(res.status === 404 ? "El portal publicado es una versión anterior: en la carpeta portal ejecuta «npm run deploy»." : `El portal respondió ${res.status}${body.error ? `: ${body.error}` : ""}`, 502);
    }
    return save({ publishedAt: now(), publishedHash: hash, lastError: undefined });
  } catch (err) {
    await save({ lastError: (err as Error).message });
    throw err;
  }
}

const g = globalThis as unknown as { __refTimers?: Map<string, NodeJS.Timeout> };
const timers = (g.__refTimers ??= new Map());

/** Republica las páginas de los referidos unos segundos después (p. ej. tras un pago de un cliente). */
export function scheduleReferrers() {
  const key = tenantKey();
  clearTimeout(timers.get(key));
  const { userId, dataKey } = currentTenant();
  const t = setTimeout(async () => {
    timers.delete(key);
    const { runAsTenant } = await import("./tenant");
    await runAsTenant({ userId, dataKey }, () => publishAllReferrers()).catch((err: Error) => console.error(`[referidos] ${err.message}`));
  }, 3_000);
  t.unref?.();
  timers.set(key, t);
}

/** Publica todos los que hayan cambiado (sus comisiones dependen de los pagos de sus clientes). */
export async function publishAllReferrers() {
  const { portalConfig } = await import("./portal");
  if (!portalConfig().configured) return 0;
  let n = 0;
  for (const r of await getStore().listReferrers()) {
    if (r.status !== "active" && r.status !== "paused" && !r.publishedAt) continue;
    await publishReferrer(r.id)
      .then(() => n++)
      .catch((err: Error) => console.error(`[referidos] ${r.name}: ${err.message}`));
  }
  return n;
}

// ── Contactos y solicitudes desde tu web ──

const lastSync = new Map<string, number>();
const running = new Map<string, Promise<{ leads: number; applications: number }>>();

/** Recoge del portal los formularios de tu web y las visitas de cada enlace. */
export function syncWeb({ force = false } = {}): Promise<{ leads: number; applications: number }> {
  const key = tenantKey();
  const current = running.get(key);
  if (current) return current;
  if (!force && Date.now() - (lastSync.get(key) ?? 0) < 10_000) return Promise.resolve({ leads: 0, applications: 0 });
  const p = doSyncWeb(key).finally(() => running.delete(key));
  running.set(key, p);
  return p;
}

async function ensureTags(names: string[]): Promise<string[]> {
  const store = getStore();
  const settings = await store.getSettings();
  const norm = (s: string) => s.trim().toLowerCase();
  const ids: string[] = [];
  const added: Tag[] = [];
  let recolored = false;
  for (const name of names) {
    const found = [...settings.tags, ...added].find((t) => norm(t.name) === norm(name));
    if (found) {
      ids.push(found.id);
      // La etiqueta "Web" se creaba en azul: pasa a verde (solo si sigue con aquel color).
      if (norm(name) === "web" && found.color === "blue") {
        found.color = "green";
        recolored = true;
      }
    }
    else {
      const tag: Tag = { id: uniqueId(name, [...settings.tags, ...added].map((t) => t.id)), name, color: name === "Referido" ? "violet" : "green" };
      added.push(tag);
      ids.push(tag.id);
    }
  }
  if (added.length || recolored) await store.saveSettings({ ...settings, tags: [...settings.tags, ...added] });
  return ids;
}

/** Contacto de la web → lead (si ya escribió antes con el mismo email o teléfono, se le añade una nota). */
export async function leadFromWeb(item: WebInbound, referrer?: Referrer) {
  const store = getStore();
  const settings = await store.getSettings();
  const t = now();
  const phone = item.phone ? normalizePhone(item.phone, defaultCountry()) : undefined;
  const contactKey = item.email?.toLowerCase() || phone?.e164 || item.phone?.replace(/\D/g, "");
  const externalId = contactKey ? `web:${contactKey}` : `web:${item.id}`;
  const previous = (await store.listSavedLeads()).find((l) => l.key === leadDedupeKey({ externalId, name: "" }));
  // Prueba de que aceptó la política de privacidad; si vuelve a escribir sin ella, se conserva la anterior.
  const privacy = item.privacy ? { version: item.privacy, at: item.createdAt } : previous?.extra?.privacy;
  const base = {
    id: randomUUID(),
    searchId: "web",
    sourceId: "web",
    providerId: "web",
    ...(contactKey ? { externalId: `web:${contactKey}` } : {}),
    name: item.company || item.name,
    emails: item.email ? [item.email.toLowerCase()] : [],
    ...(phone ? { phone: phone.display, ...(phone.e164 ? { phoneE164: phone.e164 } : {}) } : {}),
    reviews: [],
    extra: { contactName: item.name, ...(item.service ? { service: item.service } : {}), ...(item.lang ? { lang: item.lang } : {}), ...(item.page ? { page: item.page } : {}), ...(privacy ? { privacy } : {}) },
    collectedAt: item.createdAt,
  };
  const key = leadDedupeKey(contactKey ? base : { ...base, externalId: `web:${item.id}` });
  const lead: SavedLead = { ...base, key, searchIds: ["web"], savedAt: t, updatedAt: t, stage: initialStage(settings), tags: [], notes: [] };
  await store.saveLeads([lead]);
  const saved = (await store.listSavedLeads()).find((l) => l.key === key);
  if (!saved) return undefined;
  const lines = [
    `Mensaje desde tu web${item.service ? ` (${item.service})` : ""}:`,
    item.message || "(sin mensaje)",
    "",
    [`Nombre: ${item.name}`, item.email && `Email: ${item.email}`, item.phone && `Teléfono: ${item.phone}`, referrer && `Referido por: ${referrer.name} (${referrer.code})`].filter(Boolean).join(" · "),
    ...(item.privacy ? [`Aceptó la política de privacidad (versión ${item.privacy}).`] : []),
  ];
  const tags = await ensureTags(referrer ? ["Web", "Referido"] : ["Web"]);
  await store.updateLeads([saved.id], {
    addNote: lines.join("\n"),
    addTags: tags,
    // Verde por defecto para que destaquen en Leads (si ya le pusiste otro color, se respeta).
    ...(saved.color ? {} : { color: "green" as const }),
    ...(referrer && !saved.referrerId ? { referrerId: referrer.id } : {}),
  });
  return saved.id;
}

async function doSyncWeb(key: string) {
  const { portalConfig, portalFetch } = await import("./portal");
  const out = { leads: 0, applications: 0 };
  if (!portalConfig().configured) return out;
  lastSync.set(key, Date.now());
  const store = getStore();
  const { userId, dataKey } = currentTenant();
  const cursor = (await store.getMeta<number>(META_CURSOR)) ?? 0;
  const res = await portalFetch(`/web?after=${cursor}&owner=${encodeURIComponent(userId)}${dataKey === "" ? "&default=1" : ""}`);
  if (res.status === 404) return out; // portal sin actualizar
  if (!res.ok) throw bad(`El portal respondió ${res.status} al pedir los contactos de la web`, 502);
  const data = (await res.json()) as { items: WebInbound[]; visits: Record<string, number> };

  let referrers = (await store.listReferrers()).map(normalizeReferrer);
  const byCode = () => new Map(referrers.map((r) => [r.code, r]));
  // Todo esto llega desde el portal: él ya te lo avisó en su panel /admin.
  const fresh: { title: string; body: string; url: string; tag: string; source: "portal" }[] = [];

  for (const item of data.items) {
    const ref = item.ref ? byCode().get(item.ref.toUpperCase()) : undefined;
    const activeRef = ref && (ref.status === "active" || ref.status === "paused") ? ref : undefined;
    if (item.kind === "referrer") {
      if (referrers.some((r) => r.application?.inboundId === item.id)) continue;
      const t = now();
      const settings = await referralSettings();
      const applicant = withPhone<Referrer>(
        {
          id: randomUUID(),
          code: makeRefCode(item.name, referrers.map((r) => r.code)),
          name: item.name,
          email: item.email?.toLowerCase(),
          percent: settings.defaultPercent,
          status: "pending",
          source: "web",
          application: { at: item.createdAt, inboundId: item.id, ...(item.message ? { message: item.message } : {}), ...(item.privacy ? { privacy: item.privacy } : {}), ...(item.terms ? { terms: item.terms } : {}) },
          payouts: [],
          createdAt: t,
          updatedAt: t,
        },
        item.phone,
      );
      await store.putReferrer(clean(applicant));
      referrers = [...referrers, applicant];
      out.applications++;
      fresh.push({ title: "Nueva solicitud para ser referido", body: `${item.name}${item.message ? `: ${item.message.slice(0, 120)}` : ""}`, url: "/referidos", tag: `ref-${item.id}`, source: "portal" });
    } else {
      const id = await leadFromWeb(item, activeRef);
      if (!id) continue;
      out.leads++;
      fresh.push({
        title: `Nuevo contacto desde tu web${activeRef ? ` · referido por ${activeRef.name}` : ""}`,
        body: `${item.company || item.name}${item.message ? `: ${item.message.slice(0, 120)}` : ""}`,
        url: `/leads?lead=${id}`,
        tag: `web-${item.id}`,
        source: "portal",
      });
    }
  }
  if (data.items.length) {
    const upto = Math.max(cursor, ...data.items.map((i) => i.seq));
    await store.setMeta(META_CURSOR, upto);
    // Ya están aquí: el portal borra sus datos personales (nombre, email, mensaje…).
    await portalFetch("/web/ack", {
      method: "POST",
      body: JSON.stringify({ owner: userId, upto, ...(dataKey === "" ? { default: true } : {}) }),
    }).catch((err: Error) => console.error(`[web] no se pudieron borrar del portal: ${err.message}`));
  }
  if (out.leads || out.applications) bumpLive("leads");

  // Visitas por enlace (total).
  for (const r of referrers) {
    const visits = data.visits?.[r.code];
    if (visits !== undefined && visits !== r.visits) {
      const current = await store.getReferrer(r.id);
      if (current) await store.putReferrer({ ...current, visits });
    }
  }

  if (fresh.length) {
    const { notifyAll } = await import("./notifications");
    for (const n of fresh) await notifyAll(n).catch(() => 0);
  }
  if (out.leads) scheduleReferrers();
  return out;
}

// ── Enlazar clientes ──

/** Valor de referrerId recibido al crear o editar un cliente: undefined = no tocar, null = quitar. */
export async function referrerFor(raw: unknown): Promise<Referrer | null | undefined> {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string") throw bad("Referido no válido");
  const r = await getStore().getReferrer(raw);
  if (!r) throw bad("Ese referido no existe");
  return normalizeReferrer(r);
}

/** Aplica el referido a un cliente: fija su % y, si no tenía canal, lo pone en "Referido". La comisión sale de su primer proyecto. */
export function linkClient(c: Client, r: Referrer | null | undefined): Client {
  if (r === undefined) return c;
  const next = { ...c };
  if (r === null) {
    delete next.referrerId;
    delete next.referralPercent;
    delete next.referredAt;
    delete next.referralProjectId;
    return next;
  }
  if (next.referrerId === r.id) return next;
  next.referrerId = r.id;
  next.referralPercent = r.percent;
  next.referredAt = now();
  if (!next.channel || next.channel === "Web") next.channel = "Referido";
  return next;
}
