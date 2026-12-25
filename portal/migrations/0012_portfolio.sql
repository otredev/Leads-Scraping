-- Imágenes de los proyectos de tu portafolio (id = huella del contenido, en base64).
-- La lista publicada va en la tabla site (clave "portfolio").
CREATE TABLE IF NOT EXISTS portfolio_images (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL
);
