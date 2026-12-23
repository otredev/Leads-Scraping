-- Cliente al que se refiere cada aviso: al borrar su portal se borran también sus avisos.
ALTER TABLE admin_notifications ADD COLUMN client_id TEXT;
