-- Reseñas que dejan en tu web, hasta que tu app las recoge (después se borran sus datos).
-- Las que apruebas se publican en la tabla site (clave "reviews"). seq ordena y sirve de
-- cursor; sender = hash de la IP (límite de envíos).
CREATE TABLE IF NOT EXISTS reviews_inbound (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  data TEXT NOT NULL,
  sender TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reviews_inbound_sender ON reviews_inbound (sender, created_at);
