---
title: Portafolio
description: Los proyectos que se ven en tu web. Añade, edita, ordena, destaca, oculta o borra sin tocar código.
order: 8.9
---

# Portafolio

En [Portafolio](/portafolio) administras los proyectos que se ven en tu web, tanto en la galería de la portada como en la página de portafolio. Necesita el [portal](/ayuda/portal) conectado: tu web lee de ahí los cambios, **al momento y sin volver a publicarla**.

## La primera vez

Al abrir la página se traen los proyectos que ya tiene tu web. Desde entonces **manda la app**: si cambias `PROJECTS` en el código de tu web, no se verá.

Si no los puede traer, te dice por qué y no deja editar todavía: así no se borran de tu web los que ya tenías.

## Qué puedes hacer

- **Nuevo proyecto**: nombre, tipo, resumen, reto, solución, tecnologías y enlaces. Los textos van en español e inglés; si dejas uno vacío, se usa el otro. Aparece el primero.
- **Imagen**: sube una captura horizontal (JPG, PNG o WebP). Se reduce sola. Sin imagen se muestra un dibujo con dos colores a tu elección.
- **Flechas**: cambian el orden.
- **Destacar**: sale entre los primeros de la galería de la portada.
- **Ocultar**: deja de verse, pero se conserva todo. **Borrar** no se puede deshacer.

## Google y respaldo

Tu web lleva escritos los proyectos que tenía al publicarla: es lo que leen algunos buscadores y asistentes de IA, y lo que se muestra si el portal no responde. Para ponerlos al día, en la carpeta de tu web:

```bash
node tools/prerender.js --sync
```

y sube los cambios. Hazlo después de añadir o quitar proyectos.
