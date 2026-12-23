---
title: Contacto y plantillas
description: Email y llamadas a leads, WhatsApp a clientes, con plantillas y registro del contacto.
order: 5
---

# Contacto y plantillas

## Contactar desde la ficha

En la ficha de cada lead, sección **Contactar**:

- **Escribir email** con asunto y texto de plantilla.
- **Llamar**, **Copiar teléfono** y **Copiar email**.

Cada acción queda en el **historial de contacto** del lead y actualiza la columna **Último contacto**. Si el lead está marcado como "no contactar", los botones se desactivan.

## WhatsApp: solo para clientes

La app no ofrece escribir por WhatsApp a un lead, porque WhatsApp pide que la persona haya aceptado recibir tus mensajes y puede bloquear tu número (ver [Buenas prácticas legales](/ayuda/legal)). Cuando un lead acepta trabajar contigo, pulsa **Convertir en cliente**: en su ficha de [Clientes](/clientes) tendrás el botón **WhatsApp**, con o sin plantilla.

## Plantillas

Se editan en [Ajustes → CRM → Plantillas de mensaje](/ajustes?seccion=crm#plantillas), con vista previa. Las de **email** (con asunto) se usan con los leads y las de **WhatsApp**, con los clientes. Admiten estas variables (en los clientes, valoración, reseñas y etapa quedan vacías):

| Variable | Se sustituye por |
|---|---|
| `{nombre}` | Nombre del negocio |
| `{categoria}` | Categoría |
| `{direccion}` | Dirección |
| `{telefono}` | Teléfono |
| `{email}` | Primer email |
| `{web}` | Web |
| `{valoracion}` | Valoración en Google |
| `{resenas}` | Nº de reseñas |
| `{etapa}` | Etapa en tu CRM |

Ejemplo:

```
Hola, ¿hablo con {nombre}? Vi vuestra ficha de {categoria} en Google Maps ({valoracion}★)…
```

> Antes de escribir a un negocio que no te conoce, revisa [Buenas prácticas legales](/ayuda/legal).
