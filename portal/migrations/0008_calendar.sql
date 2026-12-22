-- Calendario suscrito (/cal/<token>.ics): tus tareas e hitos para Google Calendar u otros.
-- owner = cuenta de la app. Solo se guarda el hash del token del enlace.
CREATE TABLE IF NOT EXISTS calendar_feeds (
  owner TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  snapshot TEXT NOT NULL,
  published_at TEXT NOT NULL,
  last_fetched_at TEXT,
  fetches INTEGER NOT NULL DEFAULT 0
);
