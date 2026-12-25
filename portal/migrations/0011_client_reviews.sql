-- Qué proyectos ya reseñó cada cliente desde su portal (una por proyecto). La reseña en sí
-- va a reviews_inbound, como las de tu web, hasta que tu app la recoge.
CREATE TABLE IF NOT EXISTS client_reviews (
  client_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (client_id, project_id)
);
