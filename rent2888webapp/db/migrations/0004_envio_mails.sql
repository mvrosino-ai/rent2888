-- Evita enviar dos veces el mismo mail. La app aplica esto sola (lib/db.ts).
ALTER TABLE mail_liquidacion ADD COLUMN IF NOT EXISTS enviando_at TIMESTAMPTZ;
