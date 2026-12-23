import type { ReferralSettings } from "./referrals";
/**
 * CRM: etapas, etiquetas, colores, notas, "no contactar" y preferencias de
 * tablas. Código puro (cliente y servidor).
 */

/** Colores de etiqueta. Siempre van acompañados de un nombre (nunca solo color). */
export const LABEL_COLORS = [
  { id: "gray", name: "Gris" },
  { id: "blue", name: "Azul" },
  { id: "orange", name: "Naranja" },
  { id: "aqua", name: "Turquesa" },
  { id: "yellow", name: "Amarillo" },
  { id: "magenta", name: "Rosa" },
  { id: "green", name: "Verde" },
  { id: "violet", name: "Violeta" },
  { id: "red", name: "Rojo" },
] as const;

export type LabelColor = (typeof LABEL_COLORS)[number]["id"];

export function isLabelColor(v: unknown): v is LabelColor {
  return LABEL_COLORS.some((c) => c.id === v);
}

export interface Stage {
  id: string;
  name: string;
  color: LabelColor;
}

export interface Tag {
  id: string;
  name: string;
  color: LabelColor;
}

export interface Note {
  id: string;
  text: string;
  createdAt: string;
  updatedAt?: string;
}

export interface DoNotContact {
  at: string;
  reason?: string;
}

/** Campos que el usuario gestiona sobre un lead guardado. */
export type ContactChannel = "whatsapp" | "call" | "email" | "copy-phone" | "copy-email";

export const CONTACT_CHANNELS: Record<ContactChannel, string> = {
  whatsapp: "WhatsApp",
  call: "Llamada",
  email: "Email",
  "copy-phone": "Teléfono copiado",
  "copy-email": "Email copiado",
};

/** Registro de un intento de contacto (botones de contacto rápido). */
export interface ContactLog {
  id: string;
  channel: ContactChannel;
  at: string;
  /** Plantilla usada, si la hubo. */
  template?: string;
}

export interface CrmFields {
  stage: string;
  tags: string[];
  color?: LabelColor;
  notes: Note[];
  doNotContact?: DoNotContact;
  /** Historial de contactos (más reciente primero). */
  contacts?: ContactLog[];
  lastContactAt?: string;
  /** Página web creada para el negocio (p. ej. en Otrelink). */
  pageUrl?: string;
  /** Referido con cuyo enlace llegó (los contactos de tu web). */
  referrerId?: string;
}

// ── Tareas ──

export interface Task {
  id: string;
  /** Lead de la tarea (seguimiento comercial). */
  leadId?: string;
  /** Cliente y, opcionalmente, proyecto (trabajo para un cliente). */
  clientId?: string;
  projectId?: string;
  /** Copia del nombre del lead o cliente para listarlas sin cargarlo. */
  leadName: string;
  /** La verá el cliente en su portal. */
  visibleToClient?: boolean;
  title: string;
  /** Fecha y hora (ISO). Opcional: sin fecha es una tarea "cuando se pueda". */
  dueAt?: string;
  done: boolean;
  doneAt?: string;
  createdAt: string;
  /** Cuándo se envió su aviso por notificación push (para no repetirlo). */
  notifiedAt?: string;
}

// ── Plantillas de mensaje ──

export type TemplateChannel = "whatsapp" | "email";

export interface MessageTemplate {
  id: string;
  name: string;
  channel: TemplateChannel;
  /** Solo email. */
  subject?: string;
  body: string;
}

/** Antes había una plantilla de WhatsApp para presentarse a leads: si no se cambió, pasa a la de clientes. */
const COLD_WHATSAPP = /^Hola, ¿hablo con \{nombre\}\? Vi vuestra ficha de \{categoria\} en Google Maps y quería comentaros una idea/;

/** Email: para leads. WhatsApp: solo para clientes. */
export const DEFAULT_TEMPLATES: MessageTemplate[] = [
  {
    id: "seguimiento-whatsapp",
    name: "Seguimiento",
    channel: "whatsapp",
    body: "Hola, {nombre}. Te escribo por tu proyecto. ¿Tienes un momento para comentarlo?",
  },
  {
    id: "presentacion-email",
    name: "Presentación",
    channel: "email",
    subject: "Una idea para {nombre}",
    body: "Hola,\n\nHe visto vuestra ficha de {categoria} en Google Maps ({valoracion}★ con {resenas} reseñas) y creo que puedo ayudaros a conseguir más clientes.\n\n¿Tenéis 10 minutos esta semana para una llamada?\n\nUn saludo",
  },
];

// ── Preferencias de tabla (filtros predeterminados y columnas) ──

import type { FinanceSettings } from "./finance";
import type { DocumentSettings } from "./documents";
import type { LeadFilters, LeadSort } from "./query";

export type TableId = "results" | "saved";

export interface TablePrefs {
  filters: LeadFilters;
  sort?: LeadSort;
  /** Columnas visibles, en orden. */
  columns: string[];
  /** Ancho de columna en px (las que el usuario ha ajustado). */
  widths?: Record<string, number>;
}

export interface CrmSettings {
  stages: Stage[];
  tags: Tag[];
  /** Valoración por debajo de la cual se marca "Valoración baja". */
  lowRating: number;
  tables: Partial<Record<TableId, TablePrefs>>;
  templates: MessageTemplate[];
  /** Datos de tu negocio que ven los clientes en su portal. */
  portal?: PortalBrandSettings;
  /** Coste de tu hora y moneda de Finanzas. */
  finance?: FinanceSettings;
  /** IVA, IRPF, IBAN y pie de factura por defecto. */
  documents?: DocumentSettings;
  /** Porcentaje por defecto, web de los enlaces y condiciones de los referidos. */
  referrals?: ReferralSettings;
}

export interface PortalBrandSettings {
  brandName?: string;
  email?: string;
  phone?: string;
  /** Teléfono de WhatsApp (se normaliza a dígitos). */
  whatsapp?: string;
  website?: string;
  welcome?: string;
  /** Datos legales (aviso legal y privacidad del portal). */
  legalName?: string;
  taxId?: string;
  legalAddress?: string;
  /** País desde el que trabajas (legislación aplicable en las páginas legales del portal). */
  country?: string;
  registry?: string;
  /** No ofrecer avisos push a los clientes en su portal (por defecto se ofrecen). */
  clientPushOff?: boolean;
}

export const DEFAULT_STAGES: Stage[] = [
  { id: "desinteresado", name: "Desinteresados", color: "gray" },
  { id: "lead", name: "Leads", color: "blue" },
  { id: "interesado", name: "Interesados", color: "yellow" },
  { id: "cliente", name: "Clientes", color: "green" },
];

/** Etapa en la que entra un lead al guardarse. */
export const DEFAULT_STAGE_ID = "lead";

export const DEFAULT_SETTINGS: CrmSettings = {
  stages: DEFAULT_STAGES,
  tags: [],
  lowRating: 3.5,
  tables: {},
  templates: [],
};

export function withDefaults(s: Partial<CrmSettings> | undefined): CrmSettings {
  return {
    stages: s?.stages?.length ? s.stages : DEFAULT_SETTINGS.stages,
    tags: s?.tags ?? [],
    lowRating: typeof s?.lowRating === "number" ? s.lowRating : DEFAULT_SETTINGS.lowRating,
    tables: s?.tables ?? {},
    templates: s?.templates?.map((t) => (t.id === "presentacion-whatsapp" && COLD_WHATSAPP.test(t.body) ? DEFAULT_TEMPLATES[0] : t)) ?? DEFAULT_TEMPLATES,
    ...(s?.portal ? { portal: s.portal } : {}),
    ...(s?.finance ? { finance: s.finance } : {}),
    ...(s?.documents ? { documents: s.documents } : {}),
    ...(s?.referrals ? { referrals: s.referrals } : {}),
  };
}

/** Etapa inicial: "lead" si existe, si no la segunda (o la primera). */
export function initialStage(settings: CrmSettings): string {
  return (
    settings.stages.find((s) => s.id === DEFAULT_STAGE_ID)?.id ??
    settings.stages[1]?.id ??
    settings.stages[0]?.id ??
    DEFAULT_STAGE_ID
  );
}

export function slugId(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return base || "x";
}

/** Genera un id único a partir de un nombre. */
export function uniqueId(name: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  const base = slugId(name);
  if (!set.has(base)) return base;
  let i = 2;
  while (set.has(`${base}-${i}`)) i++;
  return `${base}-${i}`;
}

// ── Actualizaciones de leads (individuales o masivas) ──

export interface LeadUpdate {
  stage?: string;
  /** null quita el color. */
  color?: LabelColor | null;
  addTags?: string[];
  removeTags?: string[];
  /** true/razón marca "no contactar"; false lo quita. */
  doNotContact?: boolean | string;
  addNote?: string;
  updateNote?: { id: string; text: string };
  deleteNote?: string;
  /** Registra un contacto (WhatsApp, llamada, email…). */
  logContact?: { channel: ContactChannel; template?: string };
  /** Enlace a la página creada para el negocio; null lo quita. */
  pageUrl?: string | null;
  /** Referido con cuyo enlace llegó; null lo quita. */
  referrerId?: string | null;
}

/** Aplica una actualización en memoria (usado por json-file y por la UI optimista). */
export function applyLeadUpdate<T extends CrmFields>(lead: T, u: LeadUpdate, now: string, newId: () => string): T {
  const next: T = { ...lead, tags: [...(lead.tags ?? [])], notes: [...(lead.notes ?? [])] };
  if (u.stage) next.stage = u.stage;
  if (u.color === null) delete next.color;
  else if (u.color) next.color = u.color;
  if (u.addTags?.length) next.tags = [...new Set([...next.tags, ...u.addTags])];
  if (u.removeTags?.length) next.tags = next.tags.filter((t) => !u.removeTags!.includes(t));
  if (u.doNotContact === false) delete next.doNotContact;
  else if (u.doNotContact) {
    next.doNotContact = { at: now, ...(typeof u.doNotContact === "string" && u.doNotContact.trim() ? { reason: u.doNotContact.trim() } : {}) };
  }
  if (u.addNote?.trim()) next.notes = [{ id: newId(), text: u.addNote.trim(), createdAt: now }, ...next.notes];
  if (u.updateNote) {
    next.notes = next.notes.map((n) =>
      n.id === u.updateNote!.id ? { ...n, text: u.updateNote!.text.trim(), updatedAt: now } : n,
    );
  }
  if (u.deleteNote) next.notes = next.notes.filter((n) => n.id !== u.deleteNote);
  if (u.logContact) {
    const entry: ContactLog = { id: newId(), channel: u.logContact.channel, at: now, ...(u.logContact.template ? { template: u.logContact.template } : {}) };
    next.contacts = [entry, ...(lead.contacts ?? [])].slice(0, 200);
    next.lastContactAt = now;
  }
  if (u.pageUrl === null) delete next.pageUrl;
  else if (u.pageUrl) next.pageUrl = u.pageUrl;
  if (u.referrerId === null) delete next.referrerId;
  else if (u.referrerId) next.referrerId = u.referrerId;
  return next;
}

const invalid = (message: string) => Object.assign(new Error(message), { status: 400 });

/** Valida y limpia una actualización recibida por la API. */
export function sanitizeUpdate(raw: unknown, settings: CrmSettings): LeadUpdate {
  const r = (raw ?? {}) as Record<string, unknown>;
  const out: LeadUpdate = {};
  const tagIds = new Set(settings.tags.map((t) => t.id));
  const strArr = (v: unknown) => (Array.isArray(v) ? v.map(String).filter((t) => tagIds.has(t)) : undefined);
  if (typeof r.stage === "string") {
    if (!settings.stages.some((s) => s.id === r.stage)) throw invalid(`Etapa desconocida: ${r.stage}`);
    out.stage = r.stage;
  }
  if (r.color === null) out.color = null;
  else if (r.color !== undefined) {
    if (!isLabelColor(r.color)) throw invalid("Color no válido");
    out.color = r.color;
  }
  const add = strArr(r.addTags);
  if (add?.length) out.addTags = add;
  const rem = Array.isArray(r.removeTags) ? r.removeTags.map(String) : undefined;
  if (rem?.length) out.removeTags = rem;
  if (typeof r.doNotContact === "boolean" || typeof r.doNotContact === "string") out.doNotContact = r.doNotContact;
  if (typeof r.addNote === "string" && r.addNote.trim()) out.addNote = r.addNote.slice(0, 5000);
  const un = r.updateNote as { id?: unknown; text?: unknown } | undefined;
  if (un && typeof un.id === "string" && typeof un.text === "string" && un.text.trim()) {
    out.updateNote = { id: un.id, text: un.text.slice(0, 5000) };
  }
  if (typeof r.deleteNote === "string") out.deleteNote = r.deleteNote;
  const lc = r.logContact as { channel?: unknown; template?: unknown } | undefined;
  if (lc && typeof lc.channel === "string" && lc.channel in CONTACT_CHANNELS) {
    out.logContact = {
      channel: lc.channel as ContactChannel,
      ...(typeof lc.template === "string" && lc.template ? { template: lc.template.slice(0, 80) } : {}),
    };
  }
  if (r.pageUrl === null || r.pageUrl === "") out.pageUrl = null;
  else if (typeof r.pageUrl === "string") {
    let url: URL;
    try {
      url = new URL(r.pageUrl.trim());
    } catch {
      throw invalid("Enlace de página no válido");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw invalid("Enlace de página no válido");
    out.pageUrl = url.toString();
  }
  if (r.referrerId === null || r.referrerId === "") out.referrerId = null;
  else if (typeof r.referrerId === "string" && /^[a-f0-9-]{36}$/.test(r.referrerId)) out.referrerId = r.referrerId;
  return out;
}

/** Restaurar una copia: añade lo que falte (etapas, etiquetas, datos de tu negocio…), sin tocar lo que ya tienes. */
export function mergeSettings(current: CrmSettings, incoming: Partial<CrmSettings>): CrmSettings {
  const inc = withDefaults(incoming);
  const stageIds = new Set(current.stages.map((s) => s.id));
  const tagIds = new Set(current.tags.map((t) => t.id));
  const fill = <T extends object>(mine?: T, theirs?: T) => (mine || theirs ? { ...theirs, ...mine } : undefined) as T | undefined;
  const groups = {
    portal: fill(current.portal, inc.portal),
    finance: fill(current.finance, inc.finance),
    documents: fill(current.documents, inc.documents),
    referrals: fill(current.referrals, inc.referrals),
  };
  return {
    ...current,
    ...Object.fromEntries(Object.entries(groups).filter(([, v]) => v)),
    stages: [...current.stages, ...inc.stages.filter((s) => !stageIds.has(s.id))],
    tags: [...current.tags, ...inc.tags.filter((t) => !tagIds.has(t.id))],
    templates: [...current.templates, ...inc.templates.filter((t) => !current.templates.some((c) => c.id === t.id))],
    tables: { ...inc.tables, ...current.tables },
  };
}
