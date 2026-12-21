-- Referidos: su página privada (/ref/<token>) con el último resumen que publica tu app.
-- owner = cuenta de la app que lo publicó (los códigos son únicos en todo el portal).
CREATE TABLE IF NOT EXISTS referrers (
  code TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  snapshot TEXT NOT NULL,
  published_at TEXT NOT NULL,
  last_viewed_at TEXT,
  views INTEGER NOT NULL DEFAULT 0
);

-- Visitas a tu web con un enlace de referido: una por visitante, código y día.
-- visitor es una huella (hash) de IP + navegador + día: no se guarda la IP.
CREATE TABLE IF NOT EXISTS referral_visits (
  code TEXT NOT NULL,
  visitor TEXT NOT NULL,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (code, visitor, day)
);

-- Formularios de tu web: contactos y solicitudes para ser referido.
-- seq ordena y sirve de cursor para que tu app los recoja. sender = hash de la IP (límite de envíos).
CREATE TABLE IF NOT EXISTS web_inbound (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  owner TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('contact', 'referrer')),
  ref TEXT,
  data TEXT NOT NULL,
  sender TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS web_inbound_sender ON web_inbound (sender, created_at);
CREATE INDEX IF NOT EXISTS web_inbound_owner ON web_inbound (owner, seq);
