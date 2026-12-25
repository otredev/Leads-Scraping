# Portal del cliente (Cloudflare Workers + D1)

Web pública donde cada cliente ve, con su enlace privado, el avance de sus proyectos: progreso, cronograma, tareas pendientes y (si lo activas) presupuesto y pagos. Tu app (local) le envía solo lo marcado como visible; el portal no tiene acceso a tu CRM.

Todo cabe en el plan gratuito de Cloudflare.

## Desplegar (una vez)

Necesitas una cuenta gratuita de Cloudflare y Node.js.

```bash
cd portal
npm install
npx wrangler login                       # abre el navegador para autorizar
npx wrangler d1 create leads-portal      # copia el "database_id" que imprime
```

1. Pega ese `database_id` en `wrangler.jsonc` (sustituye `PEGA-AQUI-EL-ID-DE-TU-BASE-DE-DATOS`).
2. Crea las tablas y el secreto compartido con tu app (invéntate uno largo, mínimo 16 caracteres):

   ```bash
   npm run db:migrate:remote
   npx wrangler secret put PORTAL_SECRET
   ```

3. Publica:

   ```bash
   npm run deploy
   ```

   Te devuelve la dirección, algo como `https://leads-portal.tu-subdominio.workers.dev`.

4. En el `.env.local` de tu app (la carpeta de arriba) añade:

   ```
   PORTAL_URL=https://leads-portal.tu-subdominio.workers.dev
   PORTAL_SECRET=el-mismo-secreto-del-paso-2
   ```

   Reinicia la app. En **Ajustes → Portal del cliente** debe salir "Conectado".

Para usar tu propio dominio (p. ej. `clientes.tudominio.com`), añádelo en el panel de Cloudflare: Workers → leads-portal → Settings → Domains & Routes, y cambia `PORTAL_URL`.

## Actualizar el portal

Cuando cambie el código del portal: `cd portal && npm run deploy`. Aplica antes las migraciones nuevas de `migrations/` en la base de datos de Cloudflare y, si alguna falla, no publica (así el código nuevo nunca queda sin sus tablas). Para publicar sin tocar la base de datos: `npm run deploy:only`.

> Si publicas desde GitHub con **Workers Builds** (Cloudflare → Worker → Settings → Build), pon como comando de despliegue `npm run deploy` en vez de `npx wrangler deploy`.

## Probar en local

```bash
cd portal
cp .dev.vars.example .dev.vars           # pon un PORTAL_SECRET y un ADMIN_PASSWORD de pruebas
npm run db:migrate:local
npm run dev                              # http://localhost:8787
```

Y en el `.env.local` de la app: `PORTAL_URL=http://localhost:8787` con el mismo secreto.

## Páginas legales

`/legal/aviso-legal`, `/legal/privacidad` y `/legal/cookies`, enlazadas en el pie de todas las páginas. Se generan con los datos legales que rellenas en tu app (**Ajustes → Portal del cliente → Datos legales**), que los publica al guardar en la tabla `site` (migración `0002_site.sql`). Son plantillas orientativas, no asesoramiento legal.

La plantilla depende del **país** de los datos legales: con España cita la LSSI, el RGPD y la AEPD y marca los datos obligatorios que falten; con cualquier otro (o vacío) usa un texto general, omite lo vacío y no publica tu identificación fiscal.

## Documentos

Las propuestas, contratos y facturas que envías desde la app aparecen en el portal del cliente (`/p/<token>/d/<documento>`). El cliente puede **aceptar una propuesta o firmar un contrato** con su nombre y una casilla; se guarda en la tabla `acceptances` (migración `0003_acceptances.sql`) con la fecha, la IP y el navegador, y tu app la recoge por `GET /api/acceptances`.

Si actualizas un portal ya desplegado: `npm run deploy` (aplica la migración y publica).

## Condiciones y mensajes

- **Aceptación de condiciones**: antes de ver su portal, el cliente acepta el aviso legal y la política de privacidad (nombre + casilla). Se guarda en la tabla `consents` con la fecha, la IP, el navegador y la versión de los textos (cambia si cambias tus datos legales, y entonces se pide de nuevo). Las páginas legales se pueden leer antes, en `/p/<token>/legal/<página>`.
- **Mensajes**: `/p/<token>/mensajes`. El cliente escribe (máximo 30 por hora) y ve tus respuestas. Tabla `messages`; `message_seen` guarda cuándo los vio.
- Tu app recoge todo con `GET /api/inbox?after=<seq>` y responde con `POST /api/portals/<cliente>/messages`.
- Migración `0004_consents_messages.sql`. Si actualizas un portal ya desplegado: `npm run deploy` (aplica la migración y publica).

## Referidos y formularios de tu web

- **Página del referido**: `/ref/<token>` (enlace, visitas, contactos, clientes, comisiones, pagos y condiciones). Tu app la publica con `PUT /api/referrers/<código>` y la retira con `DELETE`. Tabla `referrers` (solo el hash del token).
- **Enlace corto**: `/r/<código>` lleva a tu web con `?ref=<código>`.
- **Tu web** envía, como JSON en `text/plain` (sin petición previa de CORS):
  - `POST /w/visit` `{ ref }`: una visita por visitante (huella de IP + navegador, sin guardar la IP), código y día. Tabla `referral_visits`.
  - `POST /w/lead` `{ name, email?, phone?, company?, service?, message?, ref?, page?, lang?, privacy?, website }` y `POST /w/apply` (solicitud para ser referido; admite también `terms?`, la versión aceptada de los términos del programa). Tabla `web_inbound`. `website` es un campo trampa: si llega relleno se responde "ok" y no se guarda. `privacy` es la versión (AAAA-MM-DD) de la política de privacidad aceptada. Cuando tu app los recoge (`POST /api/web/ack`), el portal borra sus datos personales; la fila vacía se elimina a los 2 días.
  - `GET /w/reviews` devuelve las reseñas publicadas y `POST /w/review` `{ name, email, rating, text, company?, lang?, privacy, website }` deja una pendiente (tabla `reviews_inbound`; máximo 5 por hora por IP). Tu app las recoge con `GET /api/reviews?after=<seq>`, borra sus datos con `POST /api/reviews/ack` y publica las aprobadas con `PUT /api/reviews`. El cliente también puede dejar una desde la página de su proyecto (`POST /p/<token>/<proyecto>/resena`, una por proyecto, tabla `client_reviews`): llega con su cliente y proyecto.
  - `GET /w/portfolio` devuelve el portafolio publicado (`null` si aún no se publicó ninguno) y `GET /img/<huella>.jpg` sus imágenes. Tu app los sube con `PUT /api/portfolio` y `PUT /api/portfolio/images/<huella>` (tabla `portfolio_images`).
  - Solo se aceptan desde los orígenes de `WEB_ORIGINS` (`wrangler.jsonc`, admite `https://*.dominio`), con un máximo de 10 envíos por hora por IP y 200 en total.
- Tu app recoge todo con `GET /api/web?after=<seq>&owner=<cuenta>` (la primera cuenta añade `&default=1` para lo que no es de ningún referido) junto con las visitas por código.
- Migración `0006_referrals.sql`. Si actualizas un portal ya desplegado: `npm run deploy` (aplica la migración y publica).

## Tu calendario en Google (`/cal/<token>.ics`)

Tus tareas pendientes con fecha y los hitos pendientes de tus proyectos, como un calendario que añades a Google Calendar (u Outlook, Apple Calendar…). Se activa en la app: **Ajustes → Portal del cliente → Calendario en Google**, que te da el enlace y un botón para añadirlo.

- La app lo publica con `PUT /api/calendar/<cuenta>` `{ tokenHash, snapshot }` cuando algo cambia (lo comprueba cada 5 minutos mientras está encendida) y lo retira con `DELETE`. `GET /api/calendar/<cuenta>` dice cuándo lo leyó tu calendario por última vez.
- El portal solo guarda el hash del token. Renovar el enlace en la app hace que el anterior deje de funcionar.
- Google vuelve a leer los calendarios suscritos por su cuenta cada pocas horas; no se puede forzar.
- Migración `0008_calendar.sql` (tabla `calendar_feeds`).

## Tu panel de avisos (`/admin`)

Una página solo para ti, que puedes instalar en el móvil, con la lista de avisos: **mensajes** de clientes, **formularios** de tu web, **clientes** (primer acceso al portal, propuestas aceptadas y contratos firmados), **solicitudes de referido** y lo que te reenvía tu app (recordatorios de tareas, pruebas de notificaciones). Te avisa con **notificaciones push aunque tu app esté apagada**: las envía el propio portal.

1. Crea la contraseña del panel (mínimo 10 caracteres) y publica:

   ```bash
   npx wrangler secret put ADMIN_PASSWORD
   npm run deploy
   ```

2. Abre `https://<tu-portal>/admin` en el móvil y entra con la contraseña.
3. Instálalo: en Android, menú del navegador → **Instalar aplicación**; en iPhone, **Compartir → Añadir a pantalla de inicio** y ábrelo desde el icono (en iPhone los avisos solo funcionan así).
4. Pulsa **Activar notificaciones** y, para comprobarlo, **Enviar prueba**.

- Al abrir la lista, los avisos nuevos se resaltan y quedan leídos. Se borran a los 30 días (tarea diaria de `triggers.crons`), al desactivar el portal de su cliente o al superar los 1000.
- La sesión dura 180 días. Si cambias la contraseña (`wrangler secret put ADMIN_PASSWORD` otra vez), se cierran todas las sesiones. Tras 5 intentos fallidos desde la misma IP hay que esperar 15 minutos.
- Las claves push (VAPID) del panel se generan solas la primera vez y se guardan en la tabla `admin_meta`. Tu app reenvía sus avisos con `POST /api/admin/notify` `{ kind?, title, body?, tag? }`.
- Migración `0007_admin.sql` (tablas `admin_notifications`, `admin_push`, `admin_meta` y `admin_attempts`).

## Seguridad

- Cada cliente tiene un enlace con un token aleatorio. El portal solo guarda su hash, no el token.
- Puedes renovar el enlace (el anterior deja de funcionar) o desactivar el portal desde la ficha del cliente.
- La API de publicación exige `PORTAL_SECRET`. Las páginas no se indexan en buscadores y no envían el enlace a otras webs (sin Referer).
- Los formularios (aceptaciones y mensajes) solo se admiten desde el propio portal (CSP `form-action 'self'` y cabecera `Sec-Fetch-Site`). El HTML escrito a mano en los documentos se muestra como texto.
- Las páginas de clientes no usan cookies propias (Cloudflare puede poner su cookie técnica de seguridad `__cf_bm`). Solo el panel `/admin` usa una cookie de sesión (`portal_admin`, HttpOnly, limitada a `/admin`).
