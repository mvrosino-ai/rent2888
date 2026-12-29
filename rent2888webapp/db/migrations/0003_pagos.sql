-- Pagos a propietarios (reemplaza al sheet "Liquidaciones Mery"). La app aplica esto sola (lib/db.ts).
CREATE TABLE IF NOT EXISTS liq_mes (
  periodo TEXT PRIMARY KEY,
  cerrado_at TIMESTAMPTZ,
  cerrado_por TEXT
);
CREATE TABLE IF NOT EXISTS liq_pago (
  periodo TEXT NOT NULL,
  propietario TEXT NOT NULL,
  moneda TEXT NOT NULL DEFAULT '$',
  deptos TEXT[] NOT NULL DEFAULT '{}',
  monto NUMERIC,
  monto_manual BOOLEAN NOT NULL DEFAULT FALSE,
  pdf BOOLEAN NOT NULL DEFAULT FALSE,
  correo BOOLEAN NOT NULL DEFAULT FALSE,
  anotaciones TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (periodo, propietario)
);
CREATE TABLE IF NOT EXISTS liq_transferencia (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  periodo TEXT NOT NULL,
  propietario TEXT NOT NULL,
  monto NUMERIC NOT NULL,
  fecha DATE,
  tipo TEXT NOT NULL DEFAULT 'pago',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (periodo, propietario) REFERENCES liq_pago (periodo, propietario)
    ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS liq_transf_saldo_uq
  ON liq_transferencia (periodo, propietario) WHERE tipo = 'saldo_anterior';
CREATE INDEX IF NOT EXISTS liq_transf_idx ON liq_transferencia (periodo, propietario);
CREATE TABLE IF NOT EXISTS prop_contacto (
  propietario TEXT PRIMARY KEY,
  mail TEXT NOT NULL DEFAULT '',
  saludo TEXT NOT NULL DEFAULT '',
  etiqueta TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
