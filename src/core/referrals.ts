/**
 * Referidos: personas que te recomiendan a clientes a cambio de una comisión.
 *
 * Cada referido tiene un código (va en su enlace: tuweb.com/?ref=CODIGO) y un
 * porcentaje. Los clientes que llegan por él quedan enlazados (`Client.referrerId`)
 * y el referido gana ese porcentaje del PRIMER PROYECTO del cliente (el proyecto por
 * el que te contactó), a medida que el cliente lo paga y hasta su presupuesto. No
 * cuentan otros proyectos, suscripciones ni mantenimientos.
 * El proyecto que cuenta es `Client.referralProjectId` o, si no se eligió, el primero
 * que creaste para ese cliente. El porcentaje se fija en el cliente al enlazarlo
 * (`Client.referralPercent`): si luego cambias el del referido, solo afecta a los nuevos.
 *
 * Los referidos pueden crearse a mano o pedirlo desde tu web (quedan "pendientes"
 * hasta que los apruebas). Al aprobarlos se activa su enlace y su página privada
 * en el portal, donde ven sus visitas, clientes, comisiones y pagos.
 */

import type { Client, Project } from "./clients";
import type { PortalBrand } from "./portal";

export const REFERRER_STATUSES = [
  { id: "pending", label: "Pendiente" },
  { id: "active", label: "Activo" },
  { id: "paused", label: "En pausa" },
  { id: "rejected", label: "Rechazado" },
] as const;
export type ReferrerStatus = (typeof REFERRER_STATUSES)[number]["id"];
export const referrerStatusLabel = (id: string) => REFERRER_STATUSES.find((s) => s.id === id)?.label ?? id;

export const DEFAULT_REFERRAL_PERCENT = 10;
/** Código del enlace: mayúsculas y números. */
export const REF_CODE_RE = /^[A-Z0-9]{4,16}$/;

/** Comisión que ya le pagaste a un referido. */
export interface Payout {
  id: string;
  /** Fecha (YYYY-MM-DD). */
  date: string;
  amount: number;
  currency: string;
  note?: string;
  /** Gasto de captación creado en Finanzas (canal "Referido"). */
  expenseId?: string;
}

export interface Referrer {
  id: string;
  /** Código del enlace (único). */
  code: string;
  name: string;
  email?: string;
  phone?: string;
  phoneE164?: string;
  /** % por defecto para los clientes nuevos que traiga. */
  percent: number;
  status: ReferrerStatus;
  /** "web": lo pidió desde el formulario de tu web. */
  source: "manual" | "web";
  /** Solicitud enviada desde la web. */
  application?: { message?: string; at: string; inboundId: string; /** Versiones aceptadas al enviarla (en `at`). */ privacy?: string; terms?: string };
  notes?: string;
  /** Token de su página privada en el portal. Solo se guarda aquí; el portal guarda su hash. */
  token?: string;
  payouts: Payout[];
  /** Visitas a tu web con su enlace (las cuenta el portal). */
  visits?: number;
  /** Última publicación en el portal y huella de lo publicado (para no repetir). */
  publishedAt?: string;
  publishedHash?: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReferralSettings {
  /** % por defecto de los referidos nuevos. */
  defaultPercent?: number;
  /** Web a la que apuntan los enlaces (sin valor: la web de Ajustes → Portal). */
  siteUrl?: string;
  /** Condiciones que ve el referido en su página (cuándo pagas, cómo…). */
  terms?: string;
}

export function normalizeReferrer(r: Referrer): Referrer {
  return { ...r, payouts: r.payouts ?? [], percent: r.percent ?? DEFAULT_REFERRAL_PERCENT, source: r.source ?? "manual" };
}

// ── Dinero por moneda ──

export interface Money {
  currency: string;
  amount: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function addTo(list: Money[], currency: string, amount: number) {
  const m = list.find((x) => x.currency === currency);
  if (m) m.amount = round2(m.amount + amount);
  else list.push({ currency, amount: round2(amount) });
}

// ── Comisiones ──

export interface ReferredClient {
  id: string;
  name: string;
  /** Cuándo empezó a ser cliente (fecha de alta). */
  since: string;
  percent: number;
  /** Proyecto que cuenta (el primero del cliente, o el elegido). Sin proyecto todavía: undefined. */
  project?: { id: string; name: string; currency: string; budget?: number; chosen: boolean };
  /** Lo que cuenta para la comisión: lo pagado de ese proyecto, hasta su presupuesto. */
  paid: Money[];
  commission: Money[];
  /** Comisión total si el proyecto se paga entero (solo si tiene presupuesto). */
  expected: Money[];
  /** Pagos de ese proyecto, con la comisión de cada uno (más recientes primero). */
  payments: { date: string; amount: number; currency: string; commission: number; project: string }[];
}

export interface ReferrerStats {
  clients: ReferredClient[];
  /** Comisión generada (lo pagado del primer proyecto de cada cliente × su %). */
  earned: Money[];
  /** Comisión total cuando se paguen enteros esos proyectos (los que tienen presupuesto). */
  expected: Money[];
  /** Lo que ya le pagaste. */
  paidOut: Money[];
  /** Generada menos pagada (por moneda; nunca negativa). */
  pending: Money[];
}

export const clientPercent = (c: Pick<Client, "referralPercent">, r: Pick<Referrer, "percent">) => c.referralPercent ?? r.percent;

/**
 * Proyecto del cliente que genera comisión: el elegido o, si no, el primero que se
 * creó (sin contar los cancelados, salvo que no haya otro).
 */
export function referralProject(c: Pick<Client, "id" | "referralProjectId">, projects: Project[]): Project | undefined {
  const own = projects.filter((p) => p.clientId === c.id);
  const chosen = c.referralProjectId ? own.find((p) => p.id === c.referralProjectId) : undefined;
  if (chosen) return chosen;
  const byDate = [...own].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return byDate.find((p) => p.status !== "cancelled") ?? byDate[0];
}

/** Comisiones de un referido: su % del primer proyecto de cada cliente que trajo. */
export function referrerStats(r: Referrer, clients: Client[], projects: Project[]): ReferrerStats {
  const earned: Money[] = [];
  const expected: Money[] = [];
  const paidOut: Money[] = [];
  const list: ReferredClient[] = [];
  for (const c of clients.filter((x) => x.referrerId === r.id)) {
    const percent = clientPercent(c, r);
    const p = referralProject(c, projects);
    const paid: Money[] = [];
    const commission: Money[] = [];
    const exp: Money[] = [];
    const payments: ReferredClient["payments"] = [];
    if (p) {
      // Lo que cuenta: los pagos de este proyecto, por orden, hasta su presupuesto.
      let room = p.budget ?? Infinity;
      for (const pay of [...(p.payments ?? [])].sort((a, b) => a.date.localeCompare(b.date))) {
        const counted = Math.max(0, Math.min(pay.amount, room));
        room -= counted;
        const fee = round2((counted * percent) / 100);
        if (counted > 0) {
          addTo(paid, p.currency, counted);
          addTo(commission, p.currency, fee);
          addTo(earned, p.currency, fee);
        }
        payments.push({ date: pay.date, amount: pay.amount, currency: p.currency, commission: fee, project: p.name });
      }
      if (p.budget !== undefined && p.status !== "cancelled") {
        addTo(exp, p.currency, round2((p.budget * percent) / 100));
        addTo(expected, p.currency, round2((p.budget * percent) / 100));
      }
    }
    payments.sort((a, b) => b.date.localeCompare(a.date));
    list.push({
      id: c.id,
      name: c.name,
      since: (c.referredAt ?? c.createdAt).slice(0, 10),
      percent,
      ...(p ? { project: { id: p.id, name: p.name, currency: p.currency, ...(p.budget !== undefined ? { budget: p.budget } : {}), chosen: p.id === c.referralProjectId } } : {}),
      paid,
      commission,
      expected: exp,
      payments,
    });
  }
  for (const p of r.payouts) addTo(paidOut, p.currency, p.amount);
  const pending: Money[] = [];
  for (const e of earned) {
    const out = paidOut.find((x) => x.currency === e.currency)?.amount ?? 0;
    pending.push({ currency: e.currency, amount: Math.max(0, round2(e.amount - out)) });
  }
  list.sort((a, b) => b.since.localeCompare(a.since));
  return { clients: list, earned, expected, paidOut, pending };
}

// ── Código del enlace ──

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** "María José" → "MARIA" + 3 caracteres al azar (sin 0/O ni 1/I para que no se confundan). */
export function makeRefCode(name: string, taken: Iterable<string>, random: () => number = Math.random): string {
  const used = new Set(taken);
  const base =
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 6) || "REF";
  for (let i = 0; i < 200; i++) {
    let tail = "";
    for (let j = 0; j < 3 + Math.floor(i / 50); j++) tail += ALPHABET[Math.floor(random() * ALPHABET.length)];
    const code = `${base}${tail}`;
    if (!used.has(code)) return code;
  }
  throw new Error("No se pudo generar un código libre");
}

/** Enlace que comparte el referido. */
export function referralLink(siteUrl: string, code: string) {
  const base = siteUrl.trim().replace(/\/+$/, "");
  return `${base}/?ref=${encodeURIComponent(code)}`;
}

// ── Lo que se publica en el portal (página privada del referido) ──

export const REFERRER_SNAPSHOT_VERSION = 1;

export interface ReferrerSnapshot {
  version: 1;
  code: string;
  name: string;
  status: "active" | "paused";
  percent: number;
  link: string;
  brand: PortalBrand;
  timeZone: string;
  terms?: string;
  /** Personas que escribieron desde tu web con su enlace. */
  leads: number;
  earned: Money[];
  /** Comisión total cuando se paguen enteros los proyectos de sus clientes. */
  expected?: Money[];
  paidOut: Money[];
  pending: Money[];
  clients: { name: string; since: string; percent: number; commission: Money[]; expected?: Money[]; hasProject?: boolean }[];
  payouts: { date: string; amount: number; currency: string; note?: string }[];
  publishedAt: string;
}

/** Lo que llega desde tu web a través del portal. */
export interface WebInbound {
  seq: number;
  id: string;
  kind: "contact" | "referrer";
  name: string;
  email?: string;
  phone?: string;
  company?: string;
  service?: string;
  message?: string;
  /** Código de referido con el que llegó (si lo había). */
  ref?: string;
  page?: string;
  lang?: string;
  /** Versión (fecha) de la política de privacidad que aceptó al enviar; el momento es createdAt. */
  privacy?: string;
  /** Versión de los términos del programa que aceptó (solo solicitudes de referido). */
  terms?: string;
  createdAt: string;
}
