---
title: Portal del cliente
description: Un enlace privado donde cada cliente ve el avance de sus proyectos.
order: 8
---

# Portal del cliente

Cada cliente puede tener un **enlace privado** a una web donde, tras **aceptar el aviso legal y la política de privacidad** la primera vez, ve:

- Sus proyectos con el avance, el estado y la próxima entrega.
- El **cronograma** (hitos hechos, próximos y retrasados).
- Las **tareas** pendientes y completadas.
- El **presupuesto y los pagos**, solo si lo activas en el proyecto.
- Sus **propuestas, contratos y facturas** enviados, para leerlos, guardarlos en PDF y **aceptar o firmar** (ver [Propuestas, contratos y facturas](/ayuda/documentos)).
- Sus **mensajes** contigo: puede escribirte y ver tus respuestas (ver [Mensajes con clientes](/ayuda/mensajes)).
- Tus datos de contacto, con botón de WhatsApp y email.
- Las páginas legales: aviso legal, privacidad y cookies.

Funciona en el móvil y cambia solo a modo oscuro.

## Puesta en marcha (una vez)

El portal es una app aparte que se publica gratis en Cloudflare (carpeta `portal/`). Los pasos detallados están en `portal/README.md`. En resumen:

1. `cd portal`, `npm install`, `npx wrangler login` y `npx wrangler d1 create leads-portal`. Pega el id que te da en `wrangler.jsonc`.
2. `npm run db:migrate:remote`, `npx wrangler secret put PORTAL_SECRET` (invéntate un secreto de 16 caracteres o más) y `npm run deploy`.
3. En el `.env.local` de la app añade `PORTAL_URL` (la dirección del despliegue) y `PORTAL_SECRET` (el mismo secreto). Reinicia la app.
4. En [Ajustes → Portal del cliente](/ajustes?seccion=portal) rellena los datos de tu negocio y los **datos legales** (el **país** decide la legislación que citan los textos), y comprueba que pone "Conectado".

## Uso

En la ficha del cliente, tarjeta **Portal del cliente**:

- **Activar portal** y enviar el enlace por WhatsApp o email, o copiarlo.
- Ver cuándo lo **publicaste** y cuándo lo **abrió** el cliente por última vez.
- **Renovar enlace**: crea uno nuevo y el anterior deja de funcionar.
- **Desactivar portal**: el enlace deja de funcionar.

Para actualizar el portal: `cd portal && npm run deploy`. Aplica solo las migraciones nuevas de la base de datos (documentos, mensajes, avisos…) y después publica; si una migración falla, no publica.

Pulsar el **nombre de tu negocio** arriba a la izquierda lleva siempre a la página principal del cliente, también desde las páginas legales.

Se **actualiza solo**: cada cambio en sus proyectos, hitos, tareas o documentos se publica a los 2 segundos, mientras la app esté encendida. Si algo no se actualiza, pulsa **Publicar ahora**.

## Tus tareas en Google Calendar

En [Ajustes → Portal del cliente → Calendario en Google](/ajustes?seccion=portal#calendario) pulsa **Activar calendario** y después **Añadir a Google Calendar**. Verás en tu Google Calendar:

- Tus **tareas pendientes con fecha**, a su hora (con el teléfono, la dirección y el proyecto en la descripción).
- Los **hitos pendientes** de tus proyectos abiertos, como eventos de todo el día.

Las tareas e hitos nuevos o cambiados aparecen solos y los completados desaparecen. La app los publica en el portal cada 5 minutos si algo cambió (mientras está encendida), pero **Google vuelve a leer el calendario por su cuenta cada pocas horas** y no se puede forzar, así que los cambios no se ven al momento. Para algo urgente, mira el [Calendario](/calendario) de la app.

Si el botón no funciona: en Google Calendar, **Otros calendarios → + → Desde URL**, y pega el enlace de la tarjeta. Es privado: quien lo tenga puede ver tus tareas. Si lo compartiste por error, usa **Renovar enlace** (⋯) y vuelve a añadirlo.

## Tu panel de avisos en el móvil

El portal tiene una página solo para ti, **`/admin`**, con la lista de avisos: mensajes de clientes, formularios de tu web, clientes que entran a su portal o aceptan una propuesta, solicitudes de referido y tus recordatorios de tareas. Puedes **instalarla en el móvil** y recibir **notificaciones push aunque la app esté apagada**: las envía el propio portal en cuanto pasa algo. Los recordatorios de tareas sí necesitan la app encendida, porque salen de ella.

Para activarla:

1. En la carpeta `portal`: `npx wrangler secret put ADMIN_PASSWORD` (invéntate una contraseña de 10 caracteres o más) y `npm run deploy`.
2. Abre la dirección de tu portal con `/admin` al final en el móvil y entra.
3. Instálala: en Android, menú del navegador → **Instalar aplicación**; en iPhone, **Compartir → Añadir a pantalla de inicio**, y ábrela desde el icono.
4. Pulsa **Activar notificaciones**.

Con las notificaciones activadas, **Enviar prueba** te manda un aviso para comprobar que llegan al móvil.

## Privacidad

Al portal solo se envía lo marcado como visible. Tus notas, horas, hitos internos y el resto del CRM no salen de tu equipo. El portal no guarda el enlace del cliente, solo una huella cifrada; no lo indexan los buscadores y las páginas de clientes no usan cookies propias.
