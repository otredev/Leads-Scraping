-- Panel de avisos para ti (/admin): lo que pasa en el portal y lo que te reenvía tu app.
CREATE TABLE IF NOT EXISTS admin_notifications (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('message', 'form', 'client', 'referral', 'app')),
  title TEXT NOT NULL,
  body TEXT,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS admin_notifications_kind ON admin_notifications (kind, seq);

-- Dispositivos donde activaste los avisos push del panel.
CREATE TABLE IF NOT EXISTS admin_push (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

-- Claves del panel (las de push se generan solas la primera vez).
CREATE TABLE IF NOT EXISTS admin_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Intentos de entrada fallidos (límite contra quien pruebe contraseñas). sender = hash de la IP.
CREATE TABLE IF NOT EXISTS admin_attempts (
  sender TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_attempts_sender ON admin_attempts (sender, created_at);
