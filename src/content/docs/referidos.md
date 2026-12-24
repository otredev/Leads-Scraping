---
title: Referidos y formularios de tu web
description: Enlaces de referido con comisión del primer proyecto de cada cliente, su página privada, y los contactos de tu web que entran como leads.
order: 8.7
---

# Referidos y formularios de tu web

Un **referido** es alguien que te recomienda: un cliente contento, un amigo, una agencia. Tiene su propio enlace (`tuweb.com/?ref=CÓDIGO`) y gana un **porcentaje (10% por defecto) del primer proyecto** de cada cliente que llegue con él: el proyecto por el que te contactó. **No cuentan** proyectos posteriores, mantenimientos ni suscripciones. Todo se gestiona en [Referidos](/referidos).

Necesita el [portal](/ayuda/portal) conectado (`PORTAL_URL` y `PORTAL_SECRET`): ahí viven la página privada de cada referido y los formularios de tu web.

## Crear un referido

1. En [Referidos](/referidos), pulsa **Nuevo referido**: nombre, email o WhatsApp, **comisión** (10% por defecto) y, si quieres, un **código** (si lo dejas vacío se genera a partir del nombre, p. ej. `MARIA7K2`).
2. Se activa al momento. En su ficha tienes **su enlace**, **su página privada** y el botón **Enviar por WhatsApp**, que le manda los dos con un mensaje de bienvenida.

También pueden **pedirlo desde tu web**: el formulario *Programa de referidos* llega como **solicitud** arriba de la página. **Aprobar** activa su enlace y su página; **Rechazar** la archiva (puedes ver las rechazadas marcando *Rechazados*). En su ficha queda **cuándo aceptó la política de privacidad y los términos del programa, y qué versiones**.

## Su página privada

Con el enlace `…/ref/<token>` el referido ve, sin registrarse:

- su enlace, con **Compartir por WhatsApp** y **Copiar enlace**;
- **visitas** (personas distintas que abrieron tu web con su enlace, una por día), **contactos** (los que te escribieron desde la web con su enlace) y **clientes**;
- **generado, pagado y por cobrar**, la comisión de cada cliente (y la total cuando se pague su proyecto), **cómo se calcula** y los **pagos** que le hiciste;
- tus **condiciones** (las escribes en **Ajustes** de la página Referidos).

Solo ve el **nombre** de cada cliente y su comisión (que deja ver el valor de ese proyecto): ni nombres de proyectos, ni pagos, ni notas. La página se actualiza sola unos segundos después de cada pago o cambio. Si el enlace se filtra, **Renovar enlace de su página** crea uno nuevo y el anterior deja de funcionar.

## Comisiones

Las reglas completas que aceptan los referidos están en la página **Condiciones del programa de referidos** de tu web (`/referral-terms`). En resumen: 10% del primer proyecto, una sola comisión por cliente, el cliente debe contactarte **dentro de los 30 días** siguientes a hacer clic en el enlace (tu web recuerda el código 30 días) y la comisión se paga **solo después de que el cliente pague**.

- Cuenta **un solo proyecto por cliente**: el **primero** que creas para él en [Clientes](/clientes) (sin contar los cancelados). Si el que te trajo fue otro, elígelo en la ficha del cliente → **Editar → Proyecto que genera la comisión**.
- La comisión se va generando **a medida que el cliente paga ese proyecto** (los pagos registrados en el proyecto), **hasta su presupuesto**: si apuntas en ese proyecto pagos de más (un mantenimiento, por ejemplo), no cuentan. Ponle presupuesto al proyecto para que el tope y la comisión total estimada sean exactos.
- **No cuentan** otros proyectos del cliente, mantenimientos, suscripciones ni hosting. Si registras la factura con impuestos como pago, el tope del presupuesto evita que el IVA genere comisión.
- El % se **fija en el cliente al enlazarlo**: si luego cambias el del referido, solo afecta a los clientes nuevos.
- Para enlazar un cliente: en su ficha, **Editar → Referido por**. Los contactos que llegan con su enlace ya vienen enlazados: al **convertirlos en cliente** quedan a su nombre (canal *Referido*).
- En la ficha del referido ves, por cliente, el proyecto que cuenta, cuánto se ha pagado de él y la comisión generada **de la total** (si el proyecto tiene presupuesto).
- Cuando le pagues, en su ficha **Registrar pago** (importe, moneda, fecha, nota). Se resta de *Por pagar* y, si es en la moneda de [Finanzas](/finanzas), se guarda también como **gasto de captación** del canal *Referido* (así ves cuánto te cuesta cada cliente referido).
- **Pausar** un referido mantiene su página y sus comisiones, pero le avisa de que su enlace está en pausa.

## Formularios de tu web

Tu web (OtreDev) envía al portal:

- el **formulario de contacto**: entra en [Leads](/leads) en la etapa inicial, **en verde** para que destaque, con las etiquetas **Web** (y **Referido** si llegó con un enlace), el mensaje como nota y la ficha *Llegó desde tu web*. Si la misma persona vuelve a escribir (mismo email o teléfono), se le añade otra nota en vez de duplicarla. Al pie de la ficha queda **cuándo aceptó la política de privacidad y qué versión**;
- la **solicitud para ser referido**: aparece en Referidos como pendiente;
- las **visitas** de cada enlace.

La app lo recoge **cada 15 segundos mientras tienes la app abierta en pantalla** (cada minuto si la pestaña está oculta o cerrada, y nada más arrancar lo que llegó con ella apagada): el lead aparece solo en la lista, sin recargar. Te avisa con una **notificación push**, y el [panel de avisos](/ayuda/portal#tu-panel-de-avisos-en-el-movil) del portal te avisa al momento aunque la app esté apagada. Una vez recogido, el portal borra sus datos personales. El portal solo acepta envíos de las webs de `WEB_ORIGINS` (en `portal/wrangler.jsonc`), limita los envíos por persona y descarta los robots con un campo trampa.
