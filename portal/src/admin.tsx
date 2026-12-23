/**
 * Panel de avisos para ti (/admin): una lista de lo que pasa —mensajes de clientes,
 * formularios de tu web, documentos aceptados, solicitudes de referido— y lo que te
 * reenvía tu app (recordatorios de tareas…). Se instala en el móvil y avisa con push
 * aunque tu app esté apagada, porque los avisos los envía el propio portal.
 *
 * - Entrada con contraseña (secreto ADMIN_PASSWORD); la sesión dura 180 días.
 *   Cambiar la contraseña cierra todas las sesiones.
 * - Avisos push con claves VAPID propias del portal (se generan solas).
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { Layout, fmt } from "./pages";
import { ICON_192, ICON_512 } from "./icons";
import { generateVapidKeys, sendPush, type VapidKeys } from "./webpush";
import { MIN_PASSWORD, SESSION_DAYS, passwordOf, sameText, sessionToken, sha256, validSession } from "./admin-auth";

export type AdminBindings = {
  DB: D1Database;
  /** Contraseña del panel /admin (npx wrangler secret put ADMIN_PASSWORD). Mínimo 10 caracteres. */
  ADMIN_PASSWORD?: string;
};

type Ctx = Context<{ Bindings: AdminBindings }>;

export const ADMIN_KINDS = {
  message: { label: "Mensaje", plural: "Mensajes" },
  form: { label: "Formulario", plural: "Formularios" },
  client: { label: "Cliente", plural: "Clientes" },
  referral: { label: "Referido", plural: "Referidos" },
  app: { label: "App", plural: "App" },
} as const;
export type AdminKind = keyof typeof ADMIN_KINDS;
const isKind = (v: unknown): v is AdminKind => typeof v === "string" && Object.hasOwn(ADMIN_KINDS, v);

export interface AdminNotice {
  kind: AdminKind;
  title: string;
  body?: string;
  /** Agrupa los avisos en el móvil: uno nuevo con la misma etiqueta sustituye al anterior. */
  tag?: string;
  /** Cliente al que se refiere (para borrarlo con su portal). */
  clientId?: string;
}

/** Borra los avisos de más de 30 días (cada día, con el cron de wrangler.jsonc). */
export const purgeNotices = (db: D1Database, now = Date.now()) =>
  db
    .prepare("DELETE FROM admin_notifications WHERE created_at < ?")
    .bind(new Date(now - KEEP_DAYS * 86400_000).toISOString())
    .run();

const COOKIE = "portal_admin";
const PAGE = 50;
/** Los avisos llevan datos personales (mensajes, formularios): se borran a los 30 días. */
export const KEEP_DAYS = 30;
/** Avisos que se conservan como máximo (los más antiguos se borran). */
const KEEP = 1000;

// ── Claves push y avisos ──

async function vapidKeys(db: D1Database): Promise<VapidKeys> {
  const read = () => db.prepare("SELECT value FROM admin_meta WHERE key = 'vapid'").first<{ value: string }>();
  let row = await read();
  if (!row) {
    // Si dos peticiones las crean a la vez, se queda la primera.
    await db.prepare("INSERT OR IGNORE INTO admin_meta (key, value) VALUES ('vapid', ?)").bind(JSON.stringify(await generateVapidKeys())).run();
    row = await read();
  }
  return JSON.parse(row!.value) as VapidKeys;
}

const clip = (v: string | undefined, max: number) => {
  const s = v?.replace(/\r\n/g, "\n").trim();
  return s ? (s.length > max ? `${s.slice(0, max - 1)}…` : s) : undefined;
};

/**
 * Guarda un aviso y lo envía por push a tus dispositivos. Llamar con
 * executionCtx.waitUntil() para no retrasar la respuesta a quien lo provoca.
 */
export async function notifyAdmin(db: D1Database, origin: string, notice: AdminNotice) {
  const title = clip(notice.title, 140) ?? "Aviso";
  const body = clip(notice.body, 600);
  await db.batch([
    db.prepare("INSERT INTO admin_notifications (kind, title, body, client_id, created_at) VALUES (?, ?, ?, ?, ?)").bind(notice.kind, title, body ?? null, notice.clientId ?? null, new Date().toISOString()),
    db.prepare(`DELETE FROM admin_notifications WHERE seq <= (SELECT seq FROM admin_notifications ORDER BY seq DESC LIMIT 1 OFFSET ${KEEP})`),
  ]);

  const { results: devices } = await db.prepare("SELECT endpoint, p256dh, auth FROM admin_push").all<{ endpoint: string; p256dh: string; auth: string }>();
  if (!devices.length) return { sent: 0 };
  const keys = await vapidKeys(db);
  // El "sub" de VAPID debe ser https: o mailto: (en local, http://localhost no vale).
  const subject = origin.startsWith("https://") ? origin : "mailto:avisos@portal.invalid";
  const payload = { title, body: body?.slice(0, 180) ?? "", tag: notice.tag ?? `admin-${notice.kind}`, path: "" };
  let sent = 0;
  const gone: string[] = [];
  await Promise.all(
    devices.map(async (d) => {
      try {
        const status = await sendPush(d, payload, keys, subject);
        if (status === 404 || status === 410) gone.push(d.endpoint);
        else if (status >= 200 && status < 300) sent++;
        else console.error(`[admin] push ${status} en ${new URL(d.endpoint).host}`);
      } catch (err) {
        console.error(`[admin] push: ${(err as Error).message}`);
      }
    }),
  );
  if (gone.length) await db.batch(gone.map((e) => db.prepare("DELETE FROM admin_push WHERE endpoint = ?").bind(e)));
  return { sent };
}

// ── Formatos ──

async function timeZone(db: D1Database) {
  const row = await db.prepare("SELECT value FROM site WHERE key = 'site'").first<{ value: string }>();
  try {
    return row ? (JSON.parse(row.value) as { timeZone?: string }).timeZone || "UTC" : "UTC";
  } catch {
    return "UTC";
  }
}

async function brandName(db: D1Database) {
  const row = await db.prepare("SELECT value FROM site WHERE key = 'site'").first<{ value: string }>();
  try {
    return (row ? (JSON.parse(row.value) as { brand?: { name?: string } }).brand?.name : undefined) || "Portal";
  } catch {
    return "Portal";
  }
}

function when(iso: string, tz: string, now = new Date()) {
  const dayOf = (d: Date) => fmt(tz, { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const d = new Date(iso);
  const time = fmt(tz, { hour: "2-digit", minute: "2-digit" }).format(d);
  if (dayOf(d) === dayOf(now)) return `Hoy, ${time}`;
  if (dayOf(d) === dayOf(new Date(now.getTime() - 86400_000))) return `Ayer, ${time}`;
  const sameYear = fmt(tz, { year: "numeric" }).format(d) === fmt(tz, { year: "numeric" }).format(now);
  return `${fmt(tz, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(d)}, ${time}`;
}

// ── Páginas ──

const BellIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
  </svg>
);

function AdminLayout({ title, children }: { title: string; children: unknown }) {
  return (
    <Layout title={title} manifest="/admin/manifest.webmanifest" appleIcon="/admin/icon-192.png">
      {children as never}
    </Layout>
  );
}

function SetupPage() {
  return (
    <AdminLayout title="Avisos">
      <main class="center">
        <section class="card consent admin-login">
          <h1>Falta la contraseña</h1>
          <p class="muted">
            Para usar el panel de avisos, crea su contraseña (mínimo {MIN_PASSWORD} caracteres). En la carpeta <code>portal</code> ejecuta:
          </p>
          <p class="callout">
            <code>npx wrangler secret put ADMIN_PASSWORD</code>
          </p>
          <p class="muted small">Después vuelve a cargar esta página.</p>
        </section>
      </main>
    </AdminLayout>
  );
}

const LOGIN_ERRORS: Record<string, string> = {
  clave: "Contraseña incorrecta.",
  limite: "Demasiados intentos. Espera 15 minutos y vuelve a probar.",
};

function LoginPage({ brand, error }: { brand: string; error?: string }) {
  return (
    <AdminLayout title="Entrar">
      <main class="center">
        <section class="card consent admin-login">
          <span class="push-icon" aria-hidden="true">
            <BellIcon />
          </span>
          <h1>Avisos de {brand}</h1>
          <p class="muted">Entra para ver tus avisos y recibirlos en este dispositivo.</p>
          {error && LOGIN_ERRORS[error] && (
            <p class="callout err" role="alert">
              {LOGIN_ERRORS[error]}
            </p>
          )}
          <form method="post" action="/admin/entrar" class="accept">
            <input type="text" name="username" value="admin" autocomplete="username" hidden />
            <label>
              <span>Contraseña</span>
              <input type="password" name="password" required autocomplete="current-password" autofocus />
            </label>
            <button class="btn primary" type="submit">
              Entrar
            </button>
          </form>
        </section>
      </main>
    </AdminLayout>
  );
}

type Row = { seq: number; kind: AdminKind; title: string; body: string | null; created_at: string; read_at: string | null };

function ListPage({
  brand,
  rows,
  tz,
  kind,
  unread,
  latest,
  hasMore,
  pushKey,
}: {
  brand: string;
  rows: Row[];
  tz: string;
  kind?: AdminKind;
  unread: number;
  latest: number;
  hasMore: boolean;
  pushKey: string;
}) {
  const href = (k?: AdminKind) => (k ? `/admin?tipo=${k}` : "/admin");
  return (
    <AdminLayout title="Avisos">
      <header class="top">
        <a class="brand" href="/admin" aria-label="Avisos: inicio">
          <span class="logo" aria-hidden="true">
            {brand.slice(0, 1).toUpperCase()}
          </span>
          Avisos
        </a>
        <form method="post" action="/admin/salir">
          <button class="btn ghost" type="submit">
            Salir
          </button>
        </form>
      </header>
      <main>
        <section class="card push-card" data-admin-push data-key={pushKey} hidden aria-live="polite">
          <div class="push-row">
            <span class="push-icon" aria-hidden="true">
              <BellIcon />
            </span>
            <div class="push-text">
              <h2>Notificaciones</h2>
              <p class="muted small" data-push-status />
            </div>
            <div class="push-actions">
              <form method="post" action="/admin/prueba" data-push-test hidden>
                <button class="btn ghost" type="submit">
                  Enviar prueba
                </button>
              </form>
              <button class="btn" type="button" data-push-toggle hidden />
            </div>
          </div>
        </section>

        <nav class="chips" aria-label="Filtrar avisos">
          <a class={kind ? "chip" : "chip on"} href={href()} aria-current={kind ? undefined : "page"}>
            Todos{unread ? <span class="chip-count">{unread}</span> : null}
          </a>
          {(Object.keys(ADMIN_KINDS) as AdminKind[]).map((k) => (
            <a class={kind === k ? "chip on" : "chip"} href={href(k)} aria-current={kind === k ? "page" : undefined}>
              {ADMIN_KINDS[k].plural}
            </a>
          ))}
        </nav>

        {rows.length ? (
          <ul class="notes" data-admin-list data-latest={String(latest)}>
            {rows.map((r) => (
              <li class={r.read_at ? "note" : "note unread"}>
                <div class="note-head">
                  <span class="pill">{ADMIN_KINDS[r.kind]?.label ?? r.kind}</span>
                  <time class="muted small" datetime={r.created_at}>
                    {when(r.created_at, tz)}
                  </time>
                </div>
                <p class="note-title">{r.title}</p>
                {r.body && <p class="note-body">{r.body}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <section class="card center-text" data-admin-list data-latest={String(latest)}>
            <p class="muted">{kind ? `No hay avisos de ${ADMIN_KINDS[kind].plural.toLowerCase()}.` : "Aún no hay avisos. Aparecerán aquí en cuanto pase algo."}</p>
          </section>
        )}
        {hasMore && (
          <p class="center-text">
            <a class="btn" href={`${href(kind)}${kind ? "&" : "?"}antes=${rows[rows.length - 1].seq}`}>
              Ver anteriores
            </a>
          </p>
        )}
      </main>
    </AdminLayout>
  );
}

// ── Rutas (/admin/*) ──

export const admin = new Hono<{ Bindings: AdminBindings }>();

admin.use("*", async (c, next) => {
  await next();
  if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "private, no-store");
});

/** Solo formularios y peticiones del propio portal (igual que en el portal del cliente). */
const sameOrigin = (c: Ctx) => {
  const site = c.req.header("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = c.req.header("origin");
  return !origin || origin === "null" || origin === new URL(c.req.url).origin;
};

admin.get("/manifest.webmanifest", async (c) =>
  c.json(
    {
      name: `Avisos · ${await brandName(c.env.DB)}`,
      short_name: "Avisos",
      start_url: "/admin",
      scope: "/admin",
      display: "standalone",
      background_color: "#0a0a0a",
      theme_color: "#0a0a0a",
      lang: "es",
      icons: [
        { src: "/admin/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/admin/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "/admin/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    },
    200,
    { "Content-Type": "application/manifest+json", "Cache-Control": "no-cache" },
  ),
);

const png = (b64: string) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
const icon192 = png(ICON_192);
const icon512 = png(ICON_512);
admin.get("/icon-192.png", (c) => c.body(icon192, 200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" }));
admin.get("/icon-512.png", (c) => c.body(icon512, 200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" }));

admin.get("/entrar", async (c) => {
  if (!passwordOf(c.env)) return c.html(<SetupPage />, 503);
  if (await validSession(passwordOf(c.env), getCookie(c, COOKIE))) return c.redirect("/admin", 303);
  return c.html(<LoginPage brand={await brandName(c.env.DB)} error={c.req.query("error")} />);
});

admin.post("/entrar", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
  const password = passwordOf(c.env);
  if (!password) return c.html(<SetupPage />, 503);
  if (!sameOrigin(c)) return c.text("Origen no permitido", 403);
  const db = c.env.DB;
  const sender = await sha256(`admin|${c.req.header("cf-connecting-ip") ?? "?"}`);
  const since = new Date(Date.now() - 15 * 60_000).toISOString();
  const [mine, all] = await db.batch([
    db.prepare("SELECT COUNT(*) AS n FROM admin_attempts WHERE sender = ? AND created_at > ?").bind(sender, since),
    db.prepare("SELECT COUNT(*) AS n FROM admin_attempts WHERE created_at > ?").bind(since),
  ]);
  if ((mine.results[0] as { n: number }).n >= 5 || (all.results[0] as { n: number }).n >= 30) return c.redirect("/admin/entrar?error=limite", 303);

  const form = await c.req.parseBody();
  const given = typeof form.password === "string" ? form.password.trim() : "";
  // Se comparan las huellas: misma longitud siempre, sin pistas por el tiempo de respuesta.
  if (!sameText(await sha256(given), await sha256(password))) {
    await db.batch([
      db.prepare("INSERT INTO admin_attempts (sender, created_at) VALUES (?, ?)").bind(sender, new Date().toISOString()),
      db.prepare("DELETE FROM admin_attempts WHERE created_at < ?").bind(new Date(Date.now() - 86400_000).toISOString()),
    ]);
    return c.redirect("/admin/entrar?error=clave", 303);
  }
  await db.prepare("DELETE FROM admin_attempts WHERE sender = ?").bind(sender).run();
  setCookie(c, COOKIE, await sessionToken(password), {
    path: "/admin",
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    maxAge: SESSION_DAYS * 86400,
  });
  return c.redirect("/admin", 303);
});

admin.post("/salir", (c) => {
  if (!sameOrigin(c)) return c.text("Origen no permitido", 403);
  deleteCookie(c, COOKIE, { path: "/admin" });
  return c.redirect("/admin/entrar", 303);
});

// Todo lo demás exige sesión.
admin.use("*", async (c, next) => {
  const password = passwordOf(c.env);
  if (!password) return c.html(<SetupPage />, 503);
  if (!(await validSession(password, getCookie(c, COOKIE)))) {
    return c.req.path.endsWith(".json") || c.req.method !== "GET" ? c.json({ error: "Sesión caducada" }, 401) : c.redirect("/admin/entrar", 303);
  }
  await next();
});

const list = async (c: Ctx) => {
  const db = c.env.DB;
  const tipo = c.req.query("tipo");
  const kind = isKind(tipo) ? tipo : undefined;
  const before = Number(c.req.query("antes") ?? 0) || 0;
  const conds: string[] = [];
  const binds: (string | number)[] = [];
  if (kind) conds.push("kind = ?"), binds.push(kind);
  if (before) conds.push("seq < ?"), binds.push(before);
  const [rows, stats] = await db.batch([
    db
      .prepare(`SELECT seq, kind, title, body, created_at, read_at FROM admin_notifications ${conds.length ? `WHERE ${conds.join(" AND ")}` : ""} ORDER BY seq DESC LIMIT ${PAGE + 1}`)
      .bind(...binds),
    db.prepare("SELECT COALESCE(MAX(seq), 0) AS latest, COALESCE(SUM(read_at IS NULL), 0) AS unread FROM admin_notifications"),
  ]);
  const all = rows.results as Row[];
  const { latest, unread } = stats.results[0] as { latest: number; unread: number };
  // Al verlos quedan leídos (se resaltan solo en esta visita).
  if (unread) c.executionCtx.waitUntil(db.prepare("UPDATE admin_notifications SET read_at = ? WHERE read_at IS NULL").bind(new Date().toISOString()).run());
  const [tz, brand, keys] = await Promise.all([timeZone(db), brandName(db), vapidKeys(db)]);
  return c.html(
    <ListPage brand={brand} rows={all.slice(0, PAGE)} tz={tz} kind={kind} unread={unread} latest={latest} hasMore={all.length > PAGE} pushKey={keys.publicKey} />,
  );
};
admin.get("/", list);

/** Aviso de prueba, para comprobar que llegan al móvil. */
admin.post("/prueba", async (c) => {
  if (!sameOrigin(c)) return c.text("Origen no permitido", 403);
  await notifyAdmin(c.env.DB, new URL(c.req.url).origin, { kind: "app", title: "Prueba de avisos", body: "Las notificaciones funcionan en este dispositivo.", tag: "admin-test" });
  return c.redirect("/admin", 303);
});

/** Último aviso (para recargar la lista cuando llega uno nuevo). */
admin.get("/estado.json", async (c) => {
  const row = await c.env.DB.prepare("SELECT COALESCE(MAX(seq), 0) AS latest FROM admin_notifications").first<{ latest: number }>();
  return c.json({ latest: row?.latest ?? 0 });
});

/** Activa ({ endpoint, keys }) o desactiva ({ endpoint, remove: true }) los avisos en un dispositivo. */
admin.post("/push", bodyLimit({ maxSize: 8 * 1024 }), async (c) => {
  if (!sameOrigin(c)) return c.json({ error: "Origen no permitido" }, 403);
  const body = await c.req.json<{ endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; remove?: unknown }>().catch(() => undefined);
  const endpoint = typeof body?.endpoint === "string" && /^https:\/\/[^\s]{10,1000}$/.test(body.endpoint) ? body.endpoint : undefined;
  if (!endpoint) return c.json({ error: "Suscripción no válida" }, 400);
  const db = c.env.DB;
  if (body!.remove === true) {
    await db.prepare("DELETE FROM admin_push WHERE endpoint = ?").bind(endpoint).run();
    return c.json({ ok: true });
  }
  const key = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9_=-]{16,200}$/.test(v) ? v : undefined);
  const p256dh = key(body!.keys?.p256dh);
  const auth = key(body!.keys?.auth);
  if (!p256dh || !auth) return c.json({ error: "Suscripción no válida" }, 400);
  const count = await db.prepare("SELECT COUNT(*) AS n FROM admin_push WHERE endpoint != ?").bind(endpoint).first<{ n: number }>();
  if ((count?.n ?? 0) >= 10) return c.json({ error: "Demasiados dispositivos" }, 429);
  await db
    .prepare(
      `INSERT INTO admin_push (endpoint, p256dh, auth, user_agent, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(endpoint) DO UPDATE SET p256dh = ?2, auth = ?3, user_agent = ?4`,
    )
    .bind(endpoint, p256dh, auth, (c.req.header("user-agent") ?? "").slice(0, 300) || null, new Date().toISOString())
    .run();
  return c.json({ ok: true });
});

/** Para la API privada: valida un aviso que manda tu app. */
export function parseNotice(raw: unknown): AdminNotice | undefined {
  const n = raw as Partial<Record<keyof AdminNotice, unknown>> | undefined;
  if (!n || typeof n.title !== "string" || !n.title.trim()) return undefined;
  return {
    kind: isKind(n.kind) ? n.kind : "app",
    title: n.title,
    ...(typeof n.body === "string" ? { body: n.body } : {}),
    ...(typeof n.tag === "string" && /^[\w:.-]{1,80}$/.test(n.tag) ? { tag: n.tag } : {}),
  };
}
