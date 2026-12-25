/**
 * Portal del cliente (Cloudflare Workers + D1).
 *
 * - /p/<token>            proyectos del cliente
 * - /p/<token>/<proyecto> avance, cronograma, tareas y pagos de un proyecto
 *                         (y dejar una reseña de él)
 * - /p/<token>/d/<doc>    propuesta, contrato o factura (y aceptarla)
 * - /p/<token>/mensajes   mensajes entre el cliente y tú
 * - /p/<token>/legal/<p>  páginas legales dentro del portal
 *
 * Antes de ver nada, el cliente acepta el aviso legal y la privacidad (tabla consents).
 * Con portal.js, los mensajes se actualizan solos y el cliente puede activar avisos
 * push (los envía tu app con su clave VAPID; aquí solo se guardan las suscripciones).
 * - /legal/<página>      aviso legal, privacidad y cookies (con tus datos de Ajustes)
 * - /ref/<token>          página privada de un referido (enlace, visitas, clientes y comisiones)
 * - /r/<código>           enlace corto de un referido (lleva a tu web con ?ref=<código>)
 * - /w/*                  formularios de tu web (contacto, solicitud de referido) y visitas de
 *                         cada enlace; solo desde los orígenes de WEB_ORIGINS (CORS)
 * - /cal/<token>.ics      tu calendario (tareas e hitos) para suscribirte desde Google Calendar
 * - /admin               tu panel de avisos (contraseña ADMIN_PASSWORD): mensajes, formularios,
 *                         clientes y referidos, con push al móvil aunque tu app esté apagada
 * - /api/*                API privada para que tu app publique (Bearer PORTAL_SECRET)
 *
 * El portal no conoce tu CRM: solo guarda el último snapshot que publica tu app.
 */
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { bodyLimit } from "hono/body-limit";
import type { Context } from "hono";
import type { PortalSite, PortalSnapshot } from "../../src/core/portal";
import { CSS, CSS_VERSION } from "./styles";
import { FONT_WOFF2 } from "./font";
import { CLIENT_JS, CLIENT_JS_VERSION, SERVICE_WORKER_JS } from "./client";
import { HomePage, NotFoundPage, ProjectPage, ProjectsPage } from "./pages";
import { DocumentPage } from "./documents";
import { LEGAL_PAGES, LegalPage, policyVersion, type LegalSlug } from "./legal";
import { ConsentPage } from "./consent";
import { MESSAGE_MAX_LENGTH, MESSAGES_PAGE, MessagesPage, messageMeta, type PortalMessage } from "./messages";
import { ReferrerPage } from "./referrers";
import type { ReferrerSnapshot, WebInbound } from "../../src/core/referrals";
import type { PublicProject } from "../../src/core/portfolio";
import type { PublicReview } from "../../src/core/reviews";
import { admin, notifyAdmin, parseNotice, purgeNotices, type AdminBindings, type AdminNotice } from "./admin";
import { buildIcs, validSnapshot } from "./ics";
import type { CalendarFeedSnapshot } from "../../src/core/calendar-feed";

type Env = AdminBindings & {
  DB: D1Database;
  PORTAL_SECRET: string;
  /** Webs que pueden enviar formularios y visitas (separadas por comas; admite https://*.dominio.com). */
  WEB_ORIGINS?: string;
  /** Tu web: adonde lleva el enlace corto /r/CODIGO. */
  SITE_URL?: string;
};

const app = new Hono<{ Bindings: Env }>();

// Las imágenes del portafolio las carga tu web (otro dominio). Va antes de secureHeaders para tener la última palabra.
app.use("/img/*", async (c, next) => {
  await next();
  c.header("Cross-Origin-Resource-Policy", "cross-origin");
});

// El token va en la URL: no debe filtrarse por Referer ni indexarse.
app.use(
  "*",
  secureHeaders({
    referrerPolicy: "no-referrer",
    xFrameOptions: "DENY",
    contentSecurityPolicy: {
      defaultSrc: ["'none'"],
      styleSrc: ["'self'"],
      imgSrc: ["'self'", "data:"],
      fontSrc: ["'self'"],
      scriptSrc: ["'self'"],
      connectSrc: ["'self'"],
      workerSrc: ["'self'"],
      manifestSrc: ["'self'"],
      baseUri: ["'none'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
    },
  }),
);
app.use("*", async (c, next) => {
  await next();
  c.header("X-Robots-Tag", "noindex, nofollow");
});

app.get("/robots.txt", (c) => c.text("User-agent: *\nDisallow: /\n"));
// La hoja lleva ?v=<huella>: al cambiar los estilos, el navegador pide la nueva en vez de usar la guardada.
app.get("/portal.css", (c) => {
  c.header("Cache-Control", c.req.query("v") === CSS_VERSION ? "public, max-age=31536000, immutable" : "no-cache");
  return c.body(CSS, 200, { "Content-Type": "text/css; charset=utf-8" });
});
app.get("/portal.js", (c) => {
  c.header("Cache-Control", c.req.query("v") === CLIENT_JS_VERSION ? "public, max-age=31536000, immutable" : "no-cache");
  return c.body(CLIENT_JS, 200, { "Content-Type": "text/javascript; charset=utf-8" });
});
// Sin caché: así el navegador recoge siempre la última versión del service worker.
app.get("/sw.js", (c) => c.body(SERVICE_WORKER_JS, 200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" }));
const fontBytes = Uint8Array.from(atob(FONT_WOFF2), (ch) => ch.charCodeAt(0));
app.get("/font.woff2", (c) => {
  c.header("Cache-Control", "public, max-age=31536000, immutable");
  return c.body(fontBytes, 200, { "Content-Type": "font/woff2" });
});
app.get("/", (c) => c.html(<HomePage />));

// ── Páginas legales (públicas) ──

/**
 * Marca y datos legales. Cada cuenta de la app publica los suyos (site:<cuenta>);
 * "site" es el de la primera cuenta y el de los portales publicados antes de las cuentas.
 */
async function loadSite(db: D1Database, owner?: string) {
  const key = owner && /^[A-Za-z0-9-]{8,64}$/.test(owner) ? `site:${owner}` : "site";
  const row = await db.prepare("SELECT value FROM site WHERE key = ?").bind(key).first<{ value: string }>();
  return row ? (JSON.parse(row.value) as PortalSite) : undefined;
}

app.get("/legal/:page", async (c) => {
  const page = c.req.param("page") as LegalSlug;
  if (!Object.hasOwn(LEGAL_PAGES, page)) return c.html(<NotFoundPage />, 404);
  c.header("Cache-Control", "public, max-age=300");
  return c.html(<LegalPage page={page} site={await loadSite(c.env.DB)} />);
});

// ── Páginas del cliente ──

async function sha256(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function loadPortal(c: { env: Env; executionCtx: { waitUntil(p: Promise<unknown>): void } }, token: string, { countVisit = true } = {}) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return undefined;
  const hash = await sha256(token);
  const row = await c.env.DB.prepare("SELECT client_id, snapshot FROM portals WHERE token_hash = ?").bind(hash).first<{ client_id: string; snapshot: string }>();
  if (!row) return undefined;
  // Registrar la visita sin retrasar la respuesta.
  if (countVisit)
    c.executionCtx.waitUntil(
      c.env.DB.prepare("UPDATE portals SET last_viewed_at = ?, views = views + 1 WHERE client_id = ?").bind(new Date().toISOString(), row.client_id).run(),
    );
  return JSON.parse(row.snapshot) as PortalSnapshot;
}

/** Aceptación guardada en el portal (aún no reflejada en el snapshot si tu app no lo ha recogido). */
async function findAcceptance(db: D1Database, clientId: string, docId: string, sentAt: string) {
  return db
    .prepare("SELECT name, accepted_at FROM acceptances WHERE client_id = ? AND doc_id = ? AND sent_at = ?")
    .bind(clientId, docId, sentAt)
    .first<{ name: string; accepted_at: string }>();
}

app.use("/p/*", async (c, next) => {
  await next();
  c.header("Cache-Control", "private, no-store");
});

type Ctx = Context<{ Bindings: Env }>;

/** Aviso para tu panel /admin (y push a tu móvil), sin retrasar la respuesta. */
const tellAdmin = (c: Ctx, notice: AdminNotice) =>
  c.executionCtx.waitUntil(notifyAdmin(c.env.DB, new URL(c.req.url).origin, notice).catch((err: Error) => console.error(`[admin] ${err.message}`)));

/**
 * Solo formularios enviados desde el propio portal. Los navegadores mandan
 * Sec-Fetch-Site siempre; Origin llega como "null" por la política no-referrer,
 * así que solo se usa si falta Sec-Fetch-Site (navegadores antiguos). Además,
 * sin el token del enlace no se puede enviar nada.
 */
const sameOrigin = (c: Ctx) => {
  const site = c.req.header("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = c.req.header("origin");
  return !origin || origin === "null" || origin === new URL(c.req.url).origin;
};
const clientIp = (c: Ctx) => c.req.header("cf-connecting-ip") ?? null;
const clientUa = (c: Ctx) => (c.req.header("user-agent") ?? "").slice(0, 300) || null;
const cleanName = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, 120) : "");

/** ¿Aceptó este cliente la versión actual de las políticas? */
async function consentState(c: Ctx, snap: PortalSnapshot) {
  const clientId = snap.client.id;
  const version = await policyVersion(await loadSite(c.env.DB, snap.owner));
  const rows = await c.env.DB.prepare("SELECT version FROM consents WHERE client_id = ?").bind(clientId).all<{ version: string }>();
  return { version, ok: rows.results.some((r) => r.version === version), updated: rows.results.length > 0 };
}

/**
 * Carga el portal y exige la aceptación de las políticas: si falta, muestra la
 * página de aceptación en la misma dirección (después vuelve aquí).
 */
async function gate(c: Ctx, render: (snap: PortalSnapshot, token: string) => Response | Promise<Response>) {
  const token = c.req.param("token")!;
  const snap = await loadPortal(c, token);
  if (!snap) return c.html(<NotFoundPage />, 404);
  const consent = await consentState(c, snap);
  if (!consent.ok) return c.html(<ConsentPage snap={snap} token={token} next={new URL(c.req.url).pathname} updated={consent.updated} error={c.req.query("consent")} />);
  return render(snap, token);
}

type MessageRow = { seq: number; id: string; author: "client" | "admin"; body: string; project_name: string | null; created_at: string };
const toMessage = (r: MessageRow): PortalMessage => ({ seq: r.seq, id: r.id, author: r.author, body: r.body, createdAt: r.created_at, ...(r.project_name ? { projectName: r.project_name } : {}) });

/** Los últimos `limit` mensajes (o los anteriores a `before`), en orden, y si hay más antiguos. */
async function loadMessages(db: D1Database, clientId: string, { limit = MESSAGES_PAGE, before }: { limit?: number; before?: number } = {}) {
  const { results } = await db
    .prepare(`SELECT seq, id, author, body, project_name, created_at FROM messages WHERE client_id = ?1 ${before ? "AND seq < ?3" : ""} ORDER BY seq DESC LIMIT ?2`)
    .bind(clientId, limit + 1, ...(before ? [before] : []))
    .all<MessageRow>();
  return { messages: results.slice(0, limit).reverse().map(toMessage), hasMore: results.length > limit };
}

app.get("/p/:token", (c) =>
  gate(c, async (snap, token) => c.html(<ProjectsPage snap={snap} token={token} messages={(await loadMessages(c.env.DB, snap.client.id, { limit: 3 })).messages} />)),
);

/** Aceptación de las políticas. */
app.post("/p/:token/consent", bodyLimit({ maxSize: 8 * 1024 }), async (c) => {
  const token = c.req.param("token");
  if (!sameOrigin(c)) return c.text("Origen no permitido", 403);
  const snap = await loadPortal(c, token, { countVisit: false });
  if (!snap) return c.html(<NotFoundPage />, 404);
  const form = await c.req.parseBody();
  const next = typeof form.next === "string" && form.next.startsWith(`/p/${token}`) ? form.next : `/p/${token}`;
  // Sin pedir el nombre: el enlace es personal, así que se registra a nombre del contacto del cliente.
  const name = cleanName(snap.client.contactName ?? snap.client.name) || snap.client.name;
  const back = (q: string) => c.redirect(`${next}?consent=${q}`, 303);
  if (form.agree !== "1") return back("casilla");
  const { version, updated } = await consentState(c, snap);
  const saved = await c.env.DB.prepare("INSERT OR IGNORE INTO consents (client_id, version, name, accepted_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(snap.client.id, version, name, new Date().toISOString(), clientIp(c), clientUa(c))
    .run();
  // Solo la primera vez (no cuando acepta unas condiciones actualizadas).
  if (saved.meta.changes && !updated) tellAdmin(c, { kind: "client", title: `${snap.client.name} ha entrado en su portal`, body: "Ha aceptado las condiciones.", tag: `client-${snap.client.id}`, clientId: snap.client.id });
  return c.redirect(next, 303);
});

/** Páginas legales dentro del portal (sin pedir la aceptación: hay que poder leerlas antes). */
app.get("/p/:token/legal/:page", async (c) => {
  const token = c.req.param("token");
  const page = c.req.param("page") as LegalSlug;
  const snap = await loadPortal(c, token, { countVisit: false });
  if (!snap || !Object.hasOwn(LEGAL_PAGES, page)) return c.html(<NotFoundPage />, 404);
  return c.html(<LegalPage page={page} site={await loadSite(c.env.DB, snap.owner)} token={token} />);
});

app.get("/p/:token/mensajes", (c) =>
  gate(c, async (snap, token) => {
    // Para el "Visto" de tu app.
    c.executionCtx.waitUntil(
      c.env.DB.prepare("INSERT INTO message_seen (client_id, seen_at) VALUES (?1, ?2) ON CONFLICT(client_id) DO UPDATE SET seen_at = ?2")
        .bind(snap.client.id, new Date().toISOString())
        .run(),
    );
    // ?todos=1: todo el historial (sin JavaScript no se pueden cargar los anteriores al subir).
    const { messages, hasMore } = await loadMessages(c.env.DB, snap.client.id, { limit: c.req.query("todos") === "1" ? 2000 : MESSAGES_PAGE });
    return c.html(<MessagesPage snap={snap} token={token} messages={messages} hasMore={hasMore} error={c.req.query("error")} sent={c.req.query("ok") === "1"} />);
  }),
);

app.post("/p/:token/mensajes", bodyLimit({ maxSize: 16 * 1024 }), (c) => {
  if (!sameOrigin(c)) return c.text("Origen no permitido", 403);
  return gate(c, async (snap, token) => {
    const back = (q: string) => c.redirect(`/p/${token}/mensajes?${q}#composer`, 303);
    const form = await c.req.parseBody();
    const body = typeof form.body === "string" ? form.body.replace(/\r\n/g, "\n").trim() : "";
    if (!body) return back("error=vacio");
    if (body.length > MESSAGE_MAX_LENGTH) return back("error=largo");
    const recent = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE client_id = ? AND author = 'client' AND created_at > ?")
      .bind(snap.client.id, new Date(Date.now() - 3600_000).toISOString())
      .first<{ n: number }>();
    if ((recent?.n ?? 0) >= 30) return back("error=limite");
    const project = typeof form.projectId === "string" ? snap.projects.find((p) => p.id === form.projectId) : undefined;
    await c.env.DB.prepare("INSERT INTO messages (id, client_id, author, body, project_id, project_name, created_at) VALUES (?, ?, 'client', ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), snap.client.id, body, project?.id ?? null, project?.name ?? null, new Date().toISOString())
      .run();
    tellAdmin(c, { kind: "message", title: `Mensaje de ${snap.client.name}${project ? ` · ${project.name}` : ""}`, body, tag: `msg-${snap.client.id}`, clientId: snap.client.id });
    return back("ok=1");
  });
});

// ── Mensajes en vivo y avisos push (los usa portal.js) ──

/** Igual que gate(), pero para las peticiones de portal.js: responde JSON. */
async function gateJson(c: Ctx, run: (snap: PortalSnapshot) => Response | Promise<Response>) {
  const snap = await loadPortal(c, c.req.param("token")!, { countVisit: false });
  if (!snap) return c.json({ error: "No disponible" }, 404);
  if (!(await consentState(c, snap)).ok) return c.json({ error: "Falta aceptar las condiciones" }, 403);
  return run(snap);
}

/**
 * ?after=<seq>: mensajes nuevos (en vivo). ?before=<seq>: los 50 anteriores (al subir).
 * Cada uno con su línea de autor y hora ya formateada.
 */
app.get("/p/:token/mensajes.json", (c) =>
  gateJson(c, async (snap) => {
    const view = (list: PortalMessage[]) => list.map((m) => ({ seq: m.seq, author: m.author, body: m.body, meta: messageMeta(m, snap) }));
    const before = Number(c.req.query("before") ?? 0) || 0;
    if (before > 0) {
      const { messages, hasMore } = await loadMessages(c.env.DB, snap.client.id, { before });
      return c.json({ messages: view(messages), hasMore });
    }
    const after = Number(c.req.query("after") ?? 0) || 0;
    const { results } = await c.env.DB.prepare(
      "SELECT seq, id, author, body, project_name, created_at FROM messages WHERE client_id = ? AND seq > ? ORDER BY seq LIMIT 100",
    )
      .bind(snap.client.id, after)
      .all<MessageRow>();
    const messages = results.map(toMessage);
    // Si le llega una respuesta tuya con la página abierta, cuenta como vista.
    if (messages.some((m) => m.author === "admin"))
      c.executionCtx.waitUntil(
        c.env.DB.prepare("INSERT INTO message_seen (client_id, seen_at) VALUES (?1, ?2) ON CONFLICT(client_id) DO UPDATE SET seen_at = ?2")
          .bind(snap.client.id, new Date().toISOString())
          .run(),
      );
    return c.json({ messages: view(messages) });
  }),
);

/** Activa ({ endpoint, keys }) o desactiva ({ endpoint, remove: true }) los avisos en un dispositivo. */
app.post("/p/:token/push", bodyLimit({ maxSize: 8 * 1024 }), (c) => {
  if (!sameOrigin(c)) return c.json({ error: "Origen no permitido" }, 403);
  return gateJson(c, async (snap) => {
    const body = await c.req.json<{ endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; remove?: unknown }>().catch(() => undefined);
    const endpoint = typeof body?.endpoint === "string" && /^https:\/\/[^\s]{10,1000}$/.test(body.endpoint) ? body.endpoint : undefined;
    if (!endpoint) return c.json({ error: "Suscripción no válida" }, 400);
    if (body!.remove === true) {
      await c.env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND client_id = ?").bind(endpoint, snap.client.id).run();
      return c.json({ ok: true });
    }
    const key = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9_=-]{16,200}$/.test(v) ? v : undefined);
    const p256dh = key(body!.keys?.p256dh);
    const auth = key(body!.keys?.auth);
    if (!p256dh || !auth) return c.json({ error: "Suscripción no válida" }, 400);
    const count = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE client_id = ? AND endpoint != ?").bind(snap.client.id, endpoint).first<{ n: number }>();
    if ((count?.n ?? 0) >= 20) return c.json({ error: "Demasiados dispositivos" }, 429);
    await c.env.DB.prepare(
      `INSERT INTO push_subscriptions (endpoint, client_id, p256dh, auth, user_agent, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(endpoint) DO UPDATE SET client_id = ?2, p256dh = ?3, auth = ?4, user_agent = ?5`,
    )
      .bind(endpoint, snap.client.id, p256dh, auth, clientUa(c), new Date().toISOString())
      .run();
    return c.json({ ok: true });
  });
});

/** Para instalarlo en la pantalla de inicio (en iPhone es necesario para recibir avisos). */
app.get("/p/:token/manifest.webmanifest", async (c) => {
  const token = c.req.param("token");
  const snap = await loadPortal(c, token, { countVisit: false });
  if (!snap) return c.json({ error: "No disponible" }, 404);
  return c.json(
    {
      name: `${snap.brand.name} · Portal de clientes`,
      short_name: snap.brand.name.slice(0, 24),
      start_url: `/p/${token}`,
      scope: `/p/${token}`,
      display: "standalone",
      background_color: "#f5f5f5",
      theme_color: "#f5f5f5",
      lang: "es",
    },
    200,
    { "Content-Type": "application/manifest+json" },
  );
});

app.get("/p/:token/d/:docId", (c) =>
  gate(c, async (snap, token) => {
    const doc = snap.documents?.find((d) => d.id === c.req.param("docId"));
    if (!doc) return c.html(<NotFoundPage />, 404);
    const stored = doc.acceptable ? await findAcceptance(c.env.DB, snap.client.id, doc.id, doc.acceptable.sentAt) : null;
    const acceptance = doc.acceptance ?? (stored ? { name: stored.name, at: stored.accepted_at } : undefined);
    return c.html(<DocumentPage snap={snap} doc={doc} token={token} acceptance={acceptance} error={c.req.query("error")} />);
  }),
);

/** El cliente acepta una propuesta o firma un contrato: nombre + casilla. */
app.post("/p/:token/d/:docId/accept", bodyLimit({ maxSize: 8 * 1024 }), (c) => {
  if (!sameOrigin(c)) return c.text("Origen no permitido", 403);
  return gate(c, async (snap, token) => {
    const docId = c.req.param("docId");
    const back = (q = "") => c.redirect(`/p/${token}/d/${docId}${q}`, 303);
    const doc = snap.documents?.find((d) => d.id === docId);
    if (!doc) return c.html(<NotFoundPage />, 404);
    if (!doc.acceptable) return back();
    const form = await c.req.parseBody();
    const name = cleanName(form.name);
    if (name.length < 3) return back("?error=nombre");
    if (form.agree !== "1") return back("?error=casilla");
    const saved = await c.env.DB.prepare("INSERT OR IGNORE INTO acceptances (client_id, doc_id, sent_at, name, accepted_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(snap.client.id, doc.id, doc.acceptable.sentAt, name, new Date().toISOString(), clientIp(c), clientUa(c))
      .run();
    if (saved.meta.changes)
      tellAdmin(c, {
        kind: "client",
        title: `${doc.type === "contract" ? "Contrato firmado" : "Propuesta aceptada"}: ${doc.title}`,
        body: `${name} · ${snap.client.name}`,
        tag: `doc-${doc.id}`,
        clientId: snap.client.id,
      });
    return back("?ok=1");
  });
});

// Va la última: /p/<token>/<proyecto> no debe tapar /mensajes ni /consent.
app.get("/p/:token/:projectId", (c) =>
  gate(c, async (snap, token) => {
    const project = snap.projects.find((p) => p.id === c.req.param("projectId"));
    if (!project) return c.html(<NotFoundPage />, 404);
    return c.html(<ProjectPage snap={snap} project={project} token={token} review={await reviewState(c.env.DB, snap, project.id)} reviewError={c.req.query("resena")} />);
  }),
);

/** ¿Puede reseñar este proyecto? Solo si el portal es de la cuenta que publica en tu web, y una vez por proyecto. */
async function reviewState(db: D1Database, snap: PortalSnapshot, projectId: string) {
  const [owner, sent] = await db.batch([
    db.prepare("SELECT value FROM site WHERE key = 'reviews:owner'"),
    db.prepare("SELECT 1 AS yes FROM client_reviews WHERE client_id = ? AND project_id = ?").bind(snap.client.id, projectId),
  ]);
  const main = (owner.results[0] as { value: string } | undefined)?.value;
  if (!main || !snap.owner || JSON.parse(main) !== snap.owner) return undefined;
  return sent.results.length ? ("sent" as const) : ("open" as const);
}

/** El cliente deja una reseña de su proyecto: queda por revisar en tu app, ya asociada. */
app.post("/p/:token/:projectId/resena", bodyLimit({ maxSize: 16 * 1024 }), (c) => {
  if (!sameOrigin(c)) return c.text("Origen no permitido", 403);
  return gate(c, async (snap, token) => {
    const project = snap.projects.find((p) => p.id === c.req.param("projectId"));
    if (!project) return c.html(<NotFoundPage />, 404);
    const back = (q = "") => c.redirect(`/p/${token}/${project.id}${q}#resena`, 303);
    const state = await reviewState(c.env.DB, snap, project.id);
    if (!state) return c.html(<NotFoundPage />, 404);
    if (state === "sent") return back();
    const form = await c.req.parseBody();
    const rating = Number(form.rating);
    const text = field(form.text, 1500);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return back("?resena=estrellas");
    if (!text || text.length < 10) return back("?resena=texto");
    if (form.agree !== "1") return back("?resena=permiso");
    const at = new Date().toISOString();
    // Si llega dos veces a la vez (doble clic), solo cuenta la primera.
    const first = await c.env.DB.prepare("INSERT OR IGNORE INTO client_reviews (client_id, project_id, created_at) VALUES (?, ?, ?)").bind(snap.client.id, project.id, at).run();
    if (!first.meta.changes) return back();
    const { version } = await consentState(c, snap);
    const name = cleanName(snap.client.contactName ?? snap.client.name) || snap.client.name;
    const data = {
      name,
      ...(name !== snap.client.name ? { company: snap.client.name } : {}),
      rating,
      text,
      lang: "es",
      privacy: version,
      clientId: snap.client.id,
      projectId: project.id,
    };
    const id = crypto.randomUUID();
    await c.env.DB.prepare("INSERT INTO reviews_inbound (id, data, sender, created_at) VALUES (?, ?, ?, ?)").bind(id, JSON.stringify(data), `client:${snap.client.id}`, at).run();
    tellAdmin(c, { kind: "client", title: `Nueva reseña: ${rating}/5 de ${snap.client.name} · ${project.name}`, body: text, tag: `review-${id}`, clientId: snap.client.id });
    return back();
  });
});

// ── Referidos: página privada y enlace corto ──

const REF_CODE = /^[A-Z0-9]{4,16}$/;

async function loadReferrer(db: D1Database, code: string) {
  if (!REF_CODE.test(code)) return undefined;
  const row = await db.prepare("SELECT owner, snapshot FROM referrers WHERE code = ?").bind(code).first<{ owner: string; snapshot: string }>();
  return row ? { owner: row.owner, snap: JSON.parse(row.snapshot) as ReferrerSnapshot } : undefined;
}

app.use("/ref/*", async (c, next) => {
  await next();
  c.header("Cache-Control", "private, no-store");
});

app.get("/ref/:token", async (c) => {
  const token = c.req.param("token");
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return c.html(<NotFoundPage />, 404);
  const row = await c.env.DB.prepare("SELECT code, snapshot FROM referrers WHERE token_hash = ?").bind(await sha256(token)).first<{ code: string; snapshot: string }>();
  if (!row) return c.html(<NotFoundPage />, 404);
  c.executionCtx.waitUntil(c.env.DB.prepare("UPDATE referrers SET last_viewed_at = ?, views = views + 1 WHERE code = ?").bind(new Date().toISOString(), row.code).run());
  const visits = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM referral_visits WHERE code = ?").bind(row.code).first<{ n: number }>();
  const snap = JSON.parse(row.snapshot) as ReferrerSnapshot;
  // Su enlace siempre directo a tu web (tuweb.com/?ref=CODIGO), aunque la app lo publicara como /r/CODIGO.
  const site = siteFor(c.env, snap.link, new URL(c.req.url).host);
  const link = site ? `${site}/?ref=${encodeURIComponent(row.code)}` : snap.link;
  return c.html(<ReferrerPage snap={{ ...snap, link }} visits={visits?.n ?? 0} />);
});

/**
 * Enlace corto: /r/CODIGO → tu web con ?ref=CODIGO (la web guarda el código, cuenta la visita
 * y abre el formulario de contacto). La web es la del enlace del referido o, si ese enlace
 * apunta a este mismo portal, SITE_URL (o el primer origen de WEB_ORIGINS sin comodín).
 */
function siteFor(env: Env, link: string | undefined, self: string) {
  try {
    const u = link ? new URL(link) : undefined;
    if (u && /^https?:$/.test(u.protocol) && u.host !== self) return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    /* enlace no válido: se usa SITE_URL */
  }
  const fallback = env.SITE_URL || (env.WEB_ORIGINS ?? "").split(",").map((o) => o.trim()).find((o) => /^https?:\/\/[^*]+$/.test(o));
  return fallback?.replace(/\/+$/, "");
}

app.get("/r/:code", async (c) => {
  const code = c.req.param("code").toUpperCase();
  const found = await loadReferrer(c.env.DB, code);
  const site = siteFor(c.env, found?.snap.link, new URL(c.req.url).host);
  if (!site) return c.html(<NotFoundPage />, 404);
  // Código desconocido o retirado: a tu web sin código.
  return c.redirect(found ? `${site}/?ref=${encodeURIComponent(code)}` : `${site}/`, 302);
});

// ── Calendario suscrito ──

/**
 * /cal/<token>.ics: lo lee tu calendario (Google lo vuelve a pedir cada pocas horas).
 * Se anota cuándo lo leyó por última vez para mostrarlo en tu app.
 */
app.get("/cal/:file", async (c) => {
  const m = c.req.param("file").match(/^([A-Za-z0-9_-]{20,100})\.ics$/);
  if (!m) return c.text("No encontrado", 404);
  const row = await c.env.DB.prepare("SELECT owner, snapshot FROM calendar_feeds WHERE token_hash = ?").bind(await sha256(m[1])).first<{ owner: string; snapshot: string }>();
  if (!row) return c.text("Este calendario ya no existe: copia el enlace nuevo desde tu app.", 404);
  c.executionCtx.waitUntil(
    c.env.DB.prepare("UPDATE calendar_feeds SET last_fetched_at = ?, fetches = fetches + 1 WHERE owner = ?").bind(new Date().toISOString(), row.owner).run(),
  );
  return c.body(buildIcs(JSON.parse(row.snapshot) as CalendarFeedSnapshot), 200, {
    "Content-Type": "text/calendar; charset=utf-8",
    "Content-Disposition": 'inline; filename="calendario.ics"',
    "Cache-Control": "private, max-age=300",
  });
});

// ── Formularios y visitas desde tu web (/w/*) ──

/** ¿Puede este origen enviar? WEB_ORIGINS="https://otredev.pages.dev,https://*.otredev.pages.dev" */
function allowedOrigin(env: Env, origin: string | undefined) {
  if (!origin) return false;
  return (env.WEB_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean)
    .some((o) => {
      if (o === origin) return true;
      const m = o.match(/^(https?:\/\/)\*\.(.+)$/);
      return !!m && origin.startsWith(m[1]) && origin.endsWith(`.${m[2]}`) && /^[a-z0-9-]+$/i.test(origin.slice(m[1].length, -(m[2].length + 1)));
    });
}

app.use("/w/*", async (c, next) => {
  const origin = c.req.header("origin");
  const ok = allowedOrigin(c.env, origin);
  if (c.req.method === "OPTIONS") {
    if (!ok) return c.body(null, 403);
    return c.body(null, 204, {
      "Access-Control-Allow-Origin": origin!,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    });
  }
  if (!ok) return c.json({ error: "Origen no permitido" }, 403);
  await next();
  c.header("Access-Control-Allow-Origin", origin!);
  c.header("Vary", "Origin");
  c.header("Cache-Control", "no-store");
});

/** Cuerpo JSON (tu web lo manda como text/plain para evitar la petición previa de CORS). */
async function readBody(c: Ctx): Promise<Record<string, unknown> | undefined> {
  const raw = await c.req.text().catch(() => "");
  if (raw.length > 16 * 1024) return undefined;
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

const field = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max) || undefined : undefined);
const oneLine = (v: unknown, max: number) => field(v, max)?.replace(/\s+/g, " ");

/** Visita con un enlace de referido: una por visitante, código y día. */
app.post("/w/visit", async (c) => {
  const body = await readBody(c);
  const code = typeof body?.ref === "string" ? body.ref.toUpperCase() : "";
  const found = await loadReferrer(c.env.DB, code);
  if (!found) return c.json({ ok: false }, 404);
  const day = new Date().toISOString().slice(0, 10);
  const visitor = await sha256(`${clientIp(c) ?? ""}|${clientUa(c) ?? ""}|${day}|${code}`);
  await c.env.DB.prepare("INSERT OR IGNORE INTO referral_visits (code, visitor, day, created_at) VALUES (?, ?, ?, ?)")
    .bind(code, visitor, day, new Date().toISOString())
    .run();
  return c.json({ ok: true });
});

/** ¿Existe este código de referido? (para el campo del formulario; no cuenta visita) */
app.post("/w/ref", async (c) => {
  const body = await readBody(c);
  const code = typeof body?.ref === "string" ? body.ref.trim().toUpperCase() : "";
  const found = await loadReferrer(c.env.DB, code);
  return c.json({ valid: Boolean(found), ...(found ? { code } : {}) }, found ? 200 : 404);
});

/** Contacto (kind "contact") o solicitud para ser referido (kind "referrer"). */
async function inbound(c: Ctx, kind: WebInbound["kind"]) {
  const body = await readBody(c);
  if (!body) return c.json({ error: "Datos no válidos" }, 400);
  // Campo trampa: las personas no lo ven; los robots lo rellenan. Se responde "ok" sin guardar nada.
  if (field(body.website, 200)) return c.json({ ok: true });
  const name = oneLine(body.name, 120);
  const email = oneLine(body.email, 200)?.toLowerCase();
  const phone = oneLine(body.phone, 40);
  if (!name || name.length < 2) return c.json({ error: "Escribe tu nombre" }, 400);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ error: "Email no válido" }, 400);
  if (phone && phone.replace(/\D/g, "").length < 7) return c.json({ error: "Teléfono no válido" }, 400);
  if (!email && !phone) return c.json({ error: "Déjanos un email o un teléfono" }, 400);

  const sender = await sha256(`web|${clientIp(c) ?? "?"}`);
  const since = new Date(Date.now() - 3600_000).toISOString();
  const [mine, all] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM web_inbound WHERE sender = ? AND created_at > ?").bind(sender, since),
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM web_inbound WHERE created_at > ?").bind(since),
  ]);
  if (((mine.results[0] as { n: number }).n ?? 0) >= 10 || ((all.results[0] as { n: number }).n ?? 0) >= 200) return c.json({ error: "Demasiados envíos: inténtalo más tarde" }, 429);

  const refCode = typeof body.ref === "string" ? body.ref.toUpperCase() : "";
  const referrer = kind === "contact" ? await loadReferrer(c.env.DB, refCode) : undefined;
  const data = {
    name,
    ...(email ? { email } : {}),
    ...(phone ? { phone } : {}),
    ...(oneLine(body.company, 120) ? { company: oneLine(body.company, 120) } : {}),
    ...(oneLine(body.service, 80) ? { service: oneLine(body.service, 80) } : {}),
    ...(field(body.message, 4000) ? { message: field(body.message, 4000) } : {}),
    ...(oneLine(body.page, 300) ? { page: oneLine(body.page, 300) } : {}),
    ...(typeof body.lang === "string" && /^[a-z]{2}$/.test(body.lang) ? { lang: body.lang } : {}),
    // Aceptó la política de privacidad: versión del texto. La fecha y hora es created_at.
    ...(typeof body.privacy === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.privacy) ? { privacy: body.privacy } : {}),
    // Y los términos del programa de referidos (solo en la solicitud).
    ...(kind === "referrer" && typeof body.terms === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.terms) ? { terms: body.terms } : {}),
  };
  const id = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO web_inbound (id, owner, kind, ref, data, sender, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, referrer?.owner ?? null, kind, referrer ? refCode : null, JSON.stringify(data), sender, new Date().toISOString())
    .run();
  const who = [data.company, data.name].filter(Boolean).join(" · ");
  const reach = [data.email, data.phone].filter(Boolean).join(" · ");
  const lines = [kind === "contact" ? who : reach, kind === "contact" ? reach : "", data.service ? `Servicio: ${data.service}` : "", data.message ?? ""];
  tellAdmin(
    c,
    kind === "contact"
      ? { kind: "form", title: `Nuevo contacto desde tu web${referrer ? ` · referido por ${referrer.snap.name}` : ""}`, body: lines.filter(Boolean).join("\n"), tag: `web-${id}` }
      : { kind: "referral", title: `Quiere ser referido: ${name}`, body: lines.filter(Boolean).join("\n"), tag: `ref-${id}` },
  );
  return c.json({ ok: true });
}

app.post("/w/lead", (c) => inbound(c, "contact"));
app.post("/w/apply", (c) => inbound(c, "referrer"));

/** Portafolio publicado desde tu app. null: aún no se ha publicado, tu web muestra los suyos. */
app.get("/w/portfolio", async (c) => {
  const row = await c.env.DB.prepare("SELECT value FROM site WHERE key = 'portfolio'").first<{ value: string }>();
  return c.json({ projects: row ? (JSON.parse(row.value) as PublicProject[]) : null });
});

/** Imagen de un proyecto. El nombre es la huella del contenido: se puede guardar para siempre. */
app.get("/img/:file", async (c) => {
  const id = c.req.param("file").match(/^([a-f0-9]{40})\.(?:jpg|png|webp)$/)?.[1];
  const row = id ? await c.env.DB.prepare("SELECT type, data FROM portfolio_images WHERE id = ?").bind(id).first<{ type: string; data: string }>() : null;
  if (!row) return c.text("No encontrado", 404);
  return c.body(Uint8Array.from(atob(row.data), (ch) => ch.charCodeAt(0)), 200, { "Content-Type": row.type, "Cache-Control": "public, max-age=31536000, immutable" });
});

/** Reseñas publicadas (las que aprobaste en tu app). */
app.get("/w/reviews", async (c) => {
  const row = await c.env.DB.prepare("SELECT value FROM site WHERE key = 'reviews'").first<{ value: string }>();
  return c.json({ reviews: row ? (JSON.parse(row.value) as PublicReview[]) : [] });
});

/** Alguien deja una reseña: no se publica, queda a la espera de que tu app la recoja y tú la apruebes. */
app.post("/w/review", async (c) => {
  const body = await readBody(c);
  if (!body) return c.json({ error: "Datos no válidos" }, 400);
  if (field(body.website, 200)) return c.json({ ok: true }); // campo trampa
  const name = oneLine(body.name, 120);
  const email = oneLine(body.email, 200)?.toLowerCase();
  const text = field(body.text, 1500);
  const rating = body.rating;
  if (!name || name.length < 2) return c.json({ error: "Escribe tu nombre" }, 400);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return c.json({ error: "Email no válido" }, 400);
  if (typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5) return c.json({ error: "Elige de 1 a 5 estrellas" }, 400);
  if (!text || text.length < 10) return c.json({ error: "Cuéntanos un poco más" }, 400);
  // Sin aceptar la política (que incluye el permiso para publicarla) no se guarda.
  if (typeof body.privacy !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.privacy)) return c.json({ error: "Falta aceptar la política de privacidad" }, 400);

  const sender = await sha256(`review|${clientIp(c) ?? "?"}`);
  const since = new Date(Date.now() - 3600_000).toISOString();
  const [mine, all] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM reviews_inbound WHERE sender = ? AND created_at > ?").bind(sender, since),
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM reviews_inbound WHERE created_at > ?").bind(since),
  ]);
  if (((mine.results[0] as { n: number }).n ?? 0) >= 5 || ((all.results[0] as { n: number }).n ?? 0) >= 100) return c.json({ error: "Demasiados envíos: inténtalo más tarde" }, 429);

  const company = oneLine(body.company, 120);
  const data = {
    name,
    email,
    rating,
    text,
    ...(company ? { company } : {}),
    ...(typeof body.lang === "string" && /^[a-z]{2}$/.test(body.lang) ? { lang: body.lang } : {}),
    privacy: body.privacy,
  };
  const id = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO reviews_inbound (id, data, sender, created_at) VALUES (?, ?, ?, ?)").bind(id, JSON.stringify(data), sender, new Date().toISOString()).run();
  tellAdmin(c, { kind: "form", title: `Nueva reseña: ${rating}/5 de ${[name, company].filter(Boolean).join(" · ")}`, body: text, tag: `review-${id}` });
  return c.json({ ok: true });
});

// ── API privada (tu app publica aquí) ──

const api = new Hono<{ Bindings: Env }>();

/** Comparación en tiempo constante del secreto. */
function sameSecret(a: string, b: string) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

api.use("*", async (c, next) => {
  const secret = c.env.PORTAL_SECRET;
  if (!secret || secret.length < 16) return c.json({ error: "El portal no tiene PORTAL_SECRET configurado (mínimo 16 caracteres)" }, 503);
  const auth = c.req.header("authorization") ?? "";
  const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!sameSecret(given, secret)) return c.json({ error: "No autorizado" }, 401);
  await next();
});

/** Tablas que crean las migraciones: si falta alguna, no se aplicaron (npm run db:migrate:remote). */
const REQUIRED_TABLES = [
  "portals",
  "site",
  "acceptances",
  "consents",
  "messages",
  "message_seen",
  "push_subscriptions",
  "referrers",
  "referral_visits",
  "web_inbound",
  "admin_notifications",
  "admin_push",
  "admin_meta",
  "admin_attempts",
  "calendar_feeds",
  "reviews_inbound",
  "client_reviews",
  "portfolio_images",
];
/** Versión del código del portal (tu app avisa si el publicado es más antiguo). */
const PORTAL_BUILD = 15;

api.get("/health", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>();
  const have = new Set(results.map((r) => r.name));
  return c.json({ ok: true, app: "leads-portal", version: 1, build: PORTAL_BUILD, missingTables: REQUIRED_TABLES.filter((t) => !have.has(t)) });
});

/** Publica (crea o reemplaza) el portal de un cliente: { tokenHash, snapshot } */
api.put("/portals/:clientId", bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
  const body = await c.req.json<{ tokenHash?: string; snapshot?: PortalSnapshot }>().catch(() => undefined);
  const clientId = c.req.param("clientId");
  if (!body?.tokenHash || !/^[a-f0-9]{64}$/.test(body.tokenHash)) return c.json({ error: "tokenHash no válido" }, 400);
  if (!body.snapshot || body.snapshot.version !== 1 || body.snapshot.client?.id !== clientId) return c.json({ error: "Snapshot no válido" }, 400);
  const now = new Date().toISOString();
  // Enlace nuevo: los avisos activados con el anterior abrirían una dirección que ya no existe.
  const prev = await c.env.DB.prepare("SELECT token_hash FROM portals WHERE client_id = ?").bind(clientId).first<{ token_hash: string }>();
  if (prev && prev.token_hash !== body.tokenHash) await c.env.DB.prepare("DELETE FROM push_subscriptions WHERE client_id = ?").bind(clientId).run();
  await c.env.DB.prepare(
    `INSERT INTO portals (client_id, token_hash, snapshot, published_at) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(client_id) DO UPDATE SET token_hash = ?2, snapshot = ?3, published_at = ?4`,
  )
    .bind(clientId, body.tokenHash, JSON.stringify(body.snapshot), now)
    .run();
  return c.json({ ok: true, publishedAt: now });
});

/** Publica tu marca y tus datos legales (PortalSite). */
/**
 * ?owner=<cuenta>: la de esa cuenta de la app. ?default=1 (la primera cuenta)
 * también la guarda como la general (páginas /legal/* sin enlace de cliente).
 */
api.put("/site", bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
  const site = await c.req.json<PortalSite>().catch(() => undefined);
  if (!site || site.version !== 1 || typeof site.brand?.name !== "string" || typeof site.legal !== "object") return c.json({ error: "Datos no válidos" }, 400);
  const owner = c.req.query("owner");
  if (owner !== undefined && !/^[A-Za-z0-9-]{8,64}$/.test(owner)) return c.json({ error: "Cuenta no válida" }, 400);
  const keys = owner ? [`site:${owner}`, ...(c.req.query("default") === "1" ? ["site"] : [])] : ["site"];
  const now = new Date().toISOString();
  await c.env.DB.batch(
    keys.map((key) =>
      c.env.DB.prepare(
        `INSERT INTO site (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = ?3`,
      ).bind(key, JSON.stringify(site), now),
    ),
  );
  return c.json({ ok: true, updatedAt: now });
});

/** Aceptaciones hechas en el portal (tu app las recoge y actualiza el documento). */
api.get("/acceptances", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT client_id, doc_id, sent_at, name, accepted_at, ip, user_agent FROM acceptances ORDER BY accepted_at DESC LIMIT 500",
  ).all<{ client_id: string; doc_id: string; sent_at: string; name: string; accepted_at: string; ip: string | null; user_agent: string | null }>();
  return c.json(
    results.map((r) => ({
      clientId: r.client_id,
      docId: r.doc_id,
      sentAt: r.sent_at,
      name: r.name,
      acceptedAt: r.accepted_at,
      ...(r.ip ? { ip: r.ip } : {}),
      ...(r.user_agent ? { userAgent: r.user_agent } : {}),
    })),
  );
});

/**
 * Novedades para tu app: mensajes con seq > after, aceptaciones de las políticas
 * y cuándo vio cada cliente sus mensajes.
 */
api.get("/inbox", async (c) => {
  const after = Number(c.req.query("after") ?? 0) || 0;
  const [messages, consents, seen] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT seq, id, client_id, author, body, project_id, project_name, created_at FROM messages WHERE seq > ? ORDER BY seq LIMIT 500").bind(after),
    c.env.DB.prepare("SELECT client_id, version, name, accepted_at, ip, user_agent FROM consents ORDER BY accepted_at"),
    c.env.DB.prepare("SELECT client_id, seen_at FROM message_seen"),
  ]);
  type M = { seq: number; id: string; client_id: string; author: string; body: string; project_id: string | null; project_name: string | null; created_at: string };
  type C = { client_id: string; version: string; name: string; accepted_at: string; ip: string | null; user_agent: string | null };
  return c.json({
    messages: (messages.results as M[]).map((m) => ({
      seq: m.seq,
      id: m.id,
      clientId: m.client_id,
      author: m.author,
      body: m.body,
      createdAt: m.created_at,
      ...(m.project_id ? { projectId: m.project_id } : {}),
      ...(m.project_name ? { projectName: m.project_name } : {}),
    })),
    consents: (consents.results as C[]).map((r) => ({
      clientId: r.client_id,
      version: r.version,
      name: r.name,
      acceptedAt: r.accepted_at,
      ...(r.ip ? { ip: r.ip } : {}),
      ...(r.user_agent ? { userAgent: r.user_agent } : {}),
    })),
    seen: Object.fromEntries((seen.results as { client_id: string; seen_at: string }[]).map((r) => [r.client_id, r.seen_at])),
  });
});

/** Tu respuesta a un cliente: { id, body, projectId?, projectName?, createdAt }. */
api.post("/portals/:clientId/messages", bodyLimit({ maxSize: 32 * 1024 }), async (c) => {
  const m = await c.req.json<{ id?: string; body?: string; projectId?: string; projectName?: string; createdAt?: string }>().catch(() => undefined);
  const clientId = c.req.param("clientId");
  if (!m?.id || !/^[a-f0-9-]{36}$/.test(m.id) || typeof m.body !== "string" || !m.body.trim() || m.body.length > 8000) return c.json({ error: "Mensaje no válido" }, 400);
  const exists = await c.env.DB.prepare("SELECT 1 FROM portals WHERE client_id = ?").bind(clientId).first();
  if (!exists) return c.json({ error: "Este cliente no tiene portal" }, 404);
  const createdAt = m.createdAt && !Number.isNaN(Date.parse(m.createdAt)) ? m.createdAt : new Date().toISOString();
  await c.env.DB.prepare("INSERT OR IGNORE INTO messages (id, client_id, author, body, project_id, project_name, created_at) VALUES (?, ?, 'admin', ?, ?, ?, ?)")
    .bind(m.id, clientId, m.body.trim(), m.projectId ?? null, m.projectName ?? null, createdAt)
    .run();
  const row = await c.env.DB.prepare("SELECT seq FROM messages WHERE id = ?").bind(m.id).first<{ seq: number }>();
  return c.json({ ok: true, seq: row?.seq });
});

/** Estado: cuándo se publicó, cuándo lo vio el cliente y en cuántos dispositivos tiene los avisos. */
api.get("/portals/:clientId", async (c) => {
  const id = c.req.param("clientId");
  const [portal, push] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT published_at, last_viewed_at, views FROM portals WHERE client_id = ?").bind(id),
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE client_id = ?").bind(id),
  ]);
  const row = portal.results[0] as { published_at: string; last_viewed_at: string | null; views: number } | undefined;
  if (!row) return c.json({ error: "No publicado" }, 404);
  return c.json({ publishedAt: row.published_at, lastViewedAt: row.last_viewed_at ?? undefined, views: row.views, pushDevices: (push.results[0] as { n: number }).n });
});

/** Dispositivos del cliente con avisos: tu app les envía el push (con su clave VAPID). */
api.get("/portals/:clientId/push", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE client_id = ?")
    .bind(c.req.param("clientId"))
    .all<{ endpoint: string; p256dh: string; auth: string }>();
  return c.json(results.map((r) => ({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } })));
});

/** Suscripciones caducadas (el navegador las dio de baja): { endpoints: string[] }. */
api.post("/push/expired", bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
  const body = await c.req.json<{ endpoints?: unknown }>().catch(() => undefined);
  const endpoints = Array.isArray(body?.endpoints) ? body.endpoints.filter((e): e is string => typeof e === "string").slice(0, 100) : [];
  if (endpoints.length) await c.env.DB.batch(endpoints.map((e) => c.env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(e)));
  return c.json({ removed: endpoints.length });
});

/** Desactiva el portal de un cliente (el enlace deja de funcionar). */
api.delete("/portals/:clientId", async (c) => {
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM portals WHERE client_id = ?").bind(c.req.param("clientId")),
    c.env.DB.prepare("DELETE FROM acceptances WHERE client_id = ?").bind(c.req.param("clientId")),
    c.env.DB.prepare("DELETE FROM consents WHERE client_id = ?").bind(c.req.param("clientId")),
    c.env.DB.prepare("DELETE FROM messages WHERE client_id = ?").bind(c.req.param("clientId")),
    c.env.DB.prepare("DELETE FROM message_seen WHERE client_id = ?").bind(c.req.param("clientId")),
    c.env.DB.prepare("DELETE FROM client_reviews WHERE client_id = ?").bind(c.req.param("clientId")),
    c.env.DB.prepare("DELETE FROM push_subscriptions WHERE client_id = ?").bind(c.req.param("clientId")),
    c.env.DB.prepare("DELETE FROM admin_notifications WHERE client_id = ?").bind(c.req.param("clientId")),
  ]);
  return c.body(null, 204);
});

// ── Referidos y formularios de tu web ──

/** Publica la página de un referido: { tokenHash, owner, snapshot } */
api.put("/referrers/:code", bodyLimit({ maxSize: 256 * 1024 }), async (c) => {
  const code = c.req.param("code");
  const body = await c.req.json<{ tokenHash?: string; owner?: string; snapshot?: ReferrerSnapshot }>().catch(() => undefined);
  if (!REF_CODE.test(code)) return c.json({ error: "Código no válido" }, 400);
  if (!body?.tokenHash || !/^[a-f0-9]{64}$/.test(body.tokenHash)) return c.json({ error: "tokenHash no válido" }, 400);
  if (!body.owner || !/^[A-Za-z0-9-]{8,64}$/.test(body.owner)) return c.json({ error: "Cuenta no válida" }, 400);
  if (!body.snapshot || body.snapshot.version !== 1 || body.snapshot.code !== code) return c.json({ error: "Datos no válidos" }, 400);
  const prev = await c.env.DB.prepare("SELECT owner FROM referrers WHERE code = ?").bind(code).first<{ owner: string }>();
  if (prev && prev.owner !== body.owner) return c.json({ error: "Ese código ya lo usa otra cuenta: cámbialo" }, 409);
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO referrers (code, owner, token_hash, snapshot, published_at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(code) DO UPDATE SET token_hash = ?3, snapshot = ?4, published_at = ?5`,
  )
    .bind(code, body.owner, body.tokenHash, JSON.stringify(body.snapshot), now)
    .run();
  return c.json({ ok: true, publishedAt: now });
});

/** Retira la página de un referido (?owner=<cuenta>). Las visitas se conservan. */
api.delete("/referrers/:code", async (c) => {
  await c.env.DB.prepare("DELETE FROM referrers WHERE code = ? AND owner = ?").bind(c.req.param("code"), c.req.query("owner") ?? "").run();
  return c.body(null, 204);
});

/**
 * Novedades de tu web para una cuenta: formularios con seq > after y visitas por código.
 * ?owner=<cuenta>; con &default=1 también los que no son de ningún referido (y las solicitudes).
 */
api.get("/web", async (c) => {
  const after = Number(c.req.query("after") ?? 0) || 0;
  const owner = c.req.query("owner") ?? "";
  const all = c.req.query("default") === "1" ? 1 : 0;
  const [items, visits] = await c.env.DB.batch([
    c.env.DB.prepare(
      "SELECT seq, id, kind, ref, data, created_at FROM web_inbound WHERE seq > ?1 AND (owner = ?2 OR (?3 = 1 AND owner IS NULL)) AND data != '{}' ORDER BY seq LIMIT 500",
    ).bind(after, owner, all),
    c.env.DB.prepare("SELECT v.code AS code, COUNT(*) AS n FROM referral_visits v JOIN referrers r ON r.code = v.code WHERE r.owner = ? GROUP BY v.code").bind(owner),
  ]);
  type Row = { seq: number; id: string; kind: WebInbound["kind"]; ref: string | null; data: string; created_at: string };
  return c.json({
    items: (items.results as Row[]).map((r) => ({ seq: r.seq, id: r.id, kind: r.kind, ...(r.ref ? { ref: r.ref } : {}), ...JSON.parse(r.data), createdAt: r.created_at })),
    visits: Object.fromEntries((visits.results as { code: string; n: number }[]).map((v) => [v.code, v.n])),
  });
});

// ── Calendario suscrito ──

const OWNER = /^[A-Za-z0-9-]{8,64}$/;

/** Publica (o reemplaza) el calendario de una cuenta: { tokenHash, snapshot }. */
api.put("/calendar/:owner", bodyLimit({ maxSize: 2 * 1024 * 1024 }), async (c) => {
  const owner = c.req.param("owner");
  const body = await c.req.json<{ tokenHash?: string; snapshot?: unknown }>().catch(() => undefined);
  if (!OWNER.test(owner)) return c.json({ error: "Cuenta no válida" }, 400);
  if (!body?.tokenHash || !/^[a-f0-9]{64}$/.test(body.tokenHash)) return c.json({ error: "tokenHash no válido" }, 400);
  if (!validSnapshot(body.snapshot)) return c.json({ error: "Calendario no válido" }, 400);
  const now = new Date().toISOString();
  // Enlace nuevo: se reinician las lecturas (el anterior deja de funcionar).
  await c.env.DB.prepare(
    `INSERT INTO calendar_feeds (owner, token_hash, snapshot, published_at) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(owner) DO UPDATE SET
       last_fetched_at = CASE WHEN token_hash = ?2 THEN last_fetched_at ELSE NULL END,
       fetches = CASE WHEN token_hash = ?2 THEN fetches ELSE 0 END,
       token_hash = ?2, snapshot = ?3, published_at = ?4`,
  )
    .bind(owner, body.tokenHash, JSON.stringify(body.snapshot), now)
    .run();
  return c.json({ ok: true, publishedAt: now });
});

/** Estado: cuándo se publicó y cuándo lo leyó tu calendario por última vez. */
api.get("/calendar/:owner", async (c) => {
  const row = await c.env.DB.prepare("SELECT published_at, last_fetched_at, fetches FROM calendar_feeds WHERE owner = ?")
    .bind(c.req.param("owner"))
    .first<{ published_at: string; last_fetched_at: string | null; fetches: number }>();
  if (!row) return c.json({ error: "No publicado" }, 404);
  return c.json({ publishedAt: row.published_at, ...(row.last_fetched_at ? { lastFetchedAt: row.last_fetched_at } : {}), fetches: row.fetches });
});

/** Retira el calendario (el enlace deja de funcionar). */
api.delete("/calendar/:owner", async (c) => {
  await c.env.DB.prepare("DELETE FROM calendar_feeds WHERE owner = ?").bind(c.req.param("owner")).run();
  return c.body(null, 204);
});

// ── Tu panel de avisos ──

/**
 * Aviso que te reenvía tu app (recordatorios de tareas…): { kind?, title, body?, tag? }.
 * Lo que pasa en el portal (mensajes, formularios…) ya lo avisa el propio portal.
 */
api.post("/admin/notify", bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
  const notice = parseNotice(await c.req.json().catch(() => undefined));
  if (!notice) return c.json({ error: "Aviso no válido" }, 400);
  const { sent } = await notifyAdmin(c.env.DB, new URL(c.req.url).origin, notice);
  return c.json({ ok: true, sent });
});

/**
 * Tu app ya recogió los formularios hasta `upto`: se borran sus datos personales.
 * { owner, upto, default? } (con default, también los que no son de ningún referido).
 * La fila vacía se queda 2 días para el límite de envíos por IP y luego se elimina.
 */
api.post("/web/ack", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
  const body = await c.req.json<{ owner?: unknown; upto?: unknown; default?: unknown }>().catch(() => undefined);
  const owner = typeof body?.owner === "string" && /^[A-Za-z0-9-]{8,64}$/.test(body.owner) ? body.owner : undefined;
  const upto = Number.isInteger(body?.upto) && (body!.upto as number) > 0 ? (body!.upto as number) : undefined;
  if (!owner || !upto) return c.json({ error: "Datos no válidos" }, 400);
  const [scrubbed] = await c.env.DB.batch([
    c.env.DB.prepare("UPDATE web_inbound SET data = '{}' WHERE seq <= ?1 AND (owner = ?2 OR (?3 = 1 AND owner IS NULL)) AND data != '{}'").bind(
      upto,
      owner,
      body!.default === true ? 1 : 0,
    ),
    c.env.DB.prepare("DELETE FROM web_inbound WHERE data = '{}' AND created_at < ?").bind(new Date(Date.now() - 2 * 86400_000).toISOString()),
  ]);
  return c.json({ ok: true, scrubbed: scrubbed.meta.changes });
});

// ── Reseñas de tu web ──

/** Las que esperan a que tu app las recoja, desde `after`. `owner` es la cuenta que publica en tu web: solo sus clientes pueden reseñar desde el portal. */
api.get("/reviews", async (c) => {
  const after = Number(c.req.query("after") ?? 0) || 0;
  const owner = c.req.query("owner");
  if (owner && /^[A-Za-z0-9-]{8,64}$/.test(owner))
    await c.env.DB.prepare("INSERT INTO site (key, value, updated_at) VALUES ('reviews:owner', ?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?1, updated_at = ?2 WHERE value != ?1")
      .bind(JSON.stringify(owner), new Date().toISOString())
      .run();
  const { results } = await c.env.DB.prepare("SELECT seq, id, data, created_at FROM reviews_inbound WHERE seq > ? AND data != '{}' ORDER BY seq LIMIT 200")
    .bind(after)
    .all<{ seq: number; id: string; data: string; created_at: string }>();
  return c.json({ items: results.map((r) => ({ ...JSON.parse(r.data), seq: r.seq, id: r.id, createdAt: r.created_at })) });
});

/** Tu app ya las recogió hasta `upto`: se borran sus datos (la fila vacía dura 2 días, por el límite de envíos). */
api.post("/reviews/ack", bodyLimit({ maxSize: 1024 }), async (c) => {
  const body = await c.req.json<{ upto?: unknown }>().catch(() => undefined);
  if (!Number.isInteger(body?.upto) || (body!.upto as number) < 1) return c.json({ error: "Datos no válidos" }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE reviews_inbound SET data = '{}' WHERE seq <= ?").bind(body!.upto as number),
    c.env.DB.prepare("DELETE FROM reviews_inbound WHERE data = '{}' AND created_at < ?").bind(new Date(Date.now() - 2 * 86400_000).toISOString()),
  ]);
  return c.json({ ok: true });
});

/** Reemplaza las que se ven en tu web: { reviews: PublicReview[] }. */
api.put("/reviews", bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
  const body = await c.req.json<{ reviews?: unknown }>().catch(() => undefined);
  if (!Array.isArray(body?.reviews)) return c.json({ error: "Reseñas no válidas" }, 400);
  await c.env.DB.prepare("INSERT INTO site (key, value, updated_at) VALUES ('reviews', ?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?1, updated_at = ?2")
    .bind(JSON.stringify(body.reviews), new Date().toISOString())
    .run();
  return c.json({ ok: true, count: body.reviews.length });
});

// ── Portafolio de tu web ──

/** Imágenes que ya tiene el portal. */
api.get("/portfolio/images", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id FROM portfolio_images").all<{ id: string }>();
  return c.json({ ids: results.map((r) => r.id) });
});

/** Sube una imagen: { type, data (base64) }. */
api.put("/portfolio/images/:id", bodyLimit({ maxSize: 1_900_000 }), async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{ type?: unknown; data?: unknown }>().catch(() => undefined);
  if (!/^[a-f0-9]{40}$/.test(id) || typeof body?.type !== "string" || !["image/jpeg", "image/png", "image/webp"].includes(body.type)) return c.json({ error: "Imagen no válida" }, 400);
  if (typeof body.data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.data)) return c.json({ error: "Imagen no válida" }, 400);
  await c.env.DB.prepare("INSERT OR IGNORE INTO portfolio_images (id, type, data, created_at) VALUES (?, ?, ?, ?)").bind(id, body.type, body.data, new Date().toISOString()).run();
  return c.json({ ok: true });
});

/** Reemplaza el portafolio: { projects: PublicProject[], images: ids en uso }. Las demás imágenes se borran. */
api.put("/portfolio", bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
  const body = await c.req.json<{ projects?: unknown; images?: unknown }>().catch(() => undefined);
  if (!Array.isArray(body?.projects) || !Array.isArray(body.images)) return c.json({ error: "Portafolio no válido" }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO site (key, value, updated_at) VALUES ('portfolio', ?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?1, updated_at = ?2").bind(JSON.stringify(body.projects), new Date().toISOString()),
    c.env.DB.prepare("DELETE FROM portfolio_images WHERE id NOT IN (SELECT value FROM json_each(?))").bind(JSON.stringify(body.images)),
  ]);
  return c.json({ ok: true, count: body.projects.length });
});

app.route("/api", api);
// La dirección del panel es /admin (los avisos push abren /admin/).
app.get("/admin/", (c) => c.redirect(`/admin${new URL(c.req.url).search}`, 301));
app.route("/admin", admin);

app.notFound((c) => (c.req.path.startsWith("/api/") ? c.json({ error: "No encontrado" }, 404) : c.html(<NotFoundPage />, 404)));
app.onError((err, c) => {
  console.error(err);
  // Tabla que falta: se actualizó el código sin aplicar las migraciones de la base de datos.
  const missingTable = /no such table/i.test(String((err as Error)?.message ?? err));
  const message = missingTable
    ? "Faltan tablas en la base de datos del portal: en la carpeta portal ejecuta «npm run deploy» (aplica las migraciones y publica)"
    : "Error del portal";
  return c.req.path.startsWith("/api/") ? c.json({ error: message }, 500) : c.html(<NotFoundPage error />, 500);
});

export default {
  fetch: app.fetch,
  /** Limpieza diaria (cron de wrangler.jsonc). */
  async scheduled(_event: ScheduledController, env: Env) {
    await purgeNotices(env.DB);
  },
};
