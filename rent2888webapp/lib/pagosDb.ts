import "server-only";
import { q } from "./db";
import type { Transferencia } from "./pagos";

export interface DbPago {
  propietario: string;
  moneda: string;
  deptos: string[];
  monto: number | null;
  monto_manual: boolean;
  pdf: boolean;
  correo: boolean;
  anotaciones: string;
}

export interface Contacto {
  propietario: string;
  mail: string;
  saludo: string;
  etiqueta: string;
}

/** Datos mínimos para crear la fila si todavía no existe. */
export interface FilaBase {
  periodo: string;
  propietario: string;
  moneda: string;
  deptos: string[];
}

export async function listContactos(): Promise<Contacto[]> {
  const { rows } = await q<Contacto>(
    `SELECT propietario, mail, saludo, etiqueta FROM prop_contacto ORDER BY propietario`
  );
  return rows;
}

export async function saveContacto(c: Contacto): Promise<void> {
  await q(
    `INSERT INTO prop_contacto (propietario, mail, saludo, etiqueta) VALUES ($1,$2,$3,$4)
     ON CONFLICT (propietario) DO UPDATE SET
       mail = EXCLUDED.mail, saludo = EXCLUDED.saludo, etiqueta = EXCLUDED.etiqueta, updated_at = now()`,
    [c.propietario, c.mail, c.saludo, c.etiqueta]
  );
}

export async function listPeriodosPagos(): Promise<string[]> {
  const { rows } = await q<{ periodo: string }>(`SELECT DISTINCT periodo FROM liq_pago`);
  return rows.map((r) => r.periodo);
}

export async function listPagos(periodo: string): Promise<DbPago[]> {
  const { rows } = await q<DbPago>(
    `SELECT propietario, moneda, deptos, monto::float8 AS monto, monto_manual, pdf, correo, anotaciones
     FROM liq_pago WHERE periodo = $1`,
    [periodo]
  );
  return rows;
}

export async function listTransferencias(
  periodo: string
): Promise<(Transferencia & { propietario: string })[]> {
  const { rows } = await q<Transferencia & { propietario: string }>(
    `SELECT id, propietario, monto::float8 AS monto, to_char(fecha, 'YYYY-MM-DD') AS fecha, tipo
     FROM liq_transferencia WHERE periodo = $1 ORDER BY created_at, id`,
    [periodo]
  );
  return rows;
}

export async function getMes(
  periodo: string
): Promise<{ cerrado_at: string | null; cerrado_por: string | null }> {
  const { rows } = await q<{ cerrado_at: string | null; cerrado_por: string | null }>(
    `SELECT to_char(cerrado_at AT TIME ZONE 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY') AS cerrado_at,
            cerrado_por FROM liq_mes WHERE periodo = $1`,
    [periodo]
  );
  return rows[0] ?? { cerrado_at: null, cerrado_por: null };
}

/** Cierra el mes y completa los montos en una sola sentencia (todo o nada). */
export async function cerrarMes(
  periodo: string,
  por: string,
  filas: { propietario: string; moneda: string; deptos: string[]; monto: number }[]
): Promise<void> {
  await q(
    `WITH mes AS (
       INSERT INTO liq_mes (periodo, cerrado_at, cerrado_por) VALUES ($1, now(), $2)
       ON CONFLICT (periodo) DO UPDATE SET cerrado_at = now(), cerrado_por = EXCLUDED.cerrado_por
     )
     INSERT INTO liq_pago (periodo, propietario, moneda, deptos, monto)
     SELECT $1, x.propietario, x.moneda, x.deptos, x.monto
     FROM jsonb_to_recordset($3::jsonb) AS x(propietario text, moneda text, deptos text[], monto numeric)
     ON CONFLICT (periodo, propietario) DO UPDATE SET
       monto = EXCLUDED.monto, moneda = EXCLUDED.moneda, deptos = EXCLUDED.deptos, updated_at = now()
     WHERE liq_pago.monto_manual = FALSE AND NOT EXISTS (
       SELECT 1 FROM liq_transferencia t
       WHERE t.periodo = liq_pago.periodo AND t.propietario = liq_pago.propietario)`,
    [periodo, por, JSON.stringify(filas)]
  );
}

export async function reabrirMes(periodo: string): Promise<void> {
  await q(`UPDATE liq_mes SET cerrado_at = NULL, cerrado_por = NULL WHERE periodo = $1`, [periodo]);
}

async function asegurarFila(f: FilaBase): Promise<void> {
  await q(
    `INSERT INTO liq_pago (periodo, propietario, moneda, deptos) VALUES ($1,$2,$3,$4)
     ON CONFLICT (periodo, propietario) DO NOTHING`,
    [f.periodo, f.propietario, f.moneda, f.deptos]
  );
}

export async function setMarca(f: FilaBase, campo: "pdf" | "correo", valor: boolean): Promise<void> {
  await asegurarFila(f);
  const col = campo === "pdf" ? "pdf" : "correo";
  await q(
    `UPDATE liq_pago SET ${col} = $3, updated_at = now() WHERE periodo = $1 AND propietario = $2`,
    [f.periodo, f.propietario, valor]
  );
  if (campo === "correo") {
    await q(
      `UPDATE mail_liquidacion
       SET sent = $3, sent_at = CASE WHEN $3 THEN now() ELSE NULL END, updated_at = now()
       WHERE periodo = $1 AND propietario = $2 AND especial = FALSE AND sent <> $3`,
      [f.periodo, f.propietario, valor]
    );
  }
}

/** Marca "PDF generado" en las filas que ya existen. */
export async function marcarPdfs(periodo: string, propietarios: string[]): Promise<void> {
  await q(
    `UPDATE liq_pago SET pdf = TRUE, updated_at = now()
     WHERE periodo = $1 AND propietario = ANY($2::text[]) AND NOT pdf`,
    [periodo, propietarios]
  );
}

export async function setAnotaciones(f: FilaBase, texto: string): Promise<void> {
  await asegurarFila(f);
  await q(
    `UPDATE liq_pago SET anotaciones = $3, updated_at = now() WHERE periodo = $1 AND propietario = $2`,
    [f.periodo, f.propietario, texto]
  );
}

/** monto = null vuelve al cálculo automático (se completa en el próximo cierre). */
export async function setMontoManual(f: FilaBase, monto: number | null): Promise<void> {
  await asegurarFila(f);
  await q(
    `UPDATE liq_pago SET monto = $3::numeric, monto_manual = ($3::numeric IS NOT NULL), updated_at = now()
     WHERE periodo = $1 AND propietario = $2`,
    [f.periodo, f.propietario, monto]
  );
}

export async function addTransferencia(
  f: FilaBase,
  t: { monto: number; fecha: string | null; tipo: "pago" | "saldo_anterior" }
): Promise<void> {
  await asegurarFila(f);
  await q(
    `INSERT INTO liq_transferencia (periodo, propietario, monto, fecha, tipo) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT DO NOTHING`,
    [f.periodo, f.propietario, t.monto, t.fecha, t.tipo]
  );
}

/**
 * Anota lo que falta transferir. Solo inserta si el saldo real en la base es el
 * que se mostró en pantalla; devuelve false si cambió (otro usuario, doble clic).
 */
export async function pagarResto(
  periodo: string,
  propietario: string,
  mostrado: number,
  fecha: string
): Promise<boolean> {
  const { rowCount } = await q(
    `INSERT INTO liq_transferencia (periodo, propietario, monto, fecha, tipo)
     SELECT p.periodo, p.propietario, r.resto, $4::date, 'pago'
     FROM liq_pago p, LATERAL (
       SELECT p.monto - COALESCE(SUM(t.monto), 0) AS resto FROM liq_transferencia t
       WHERE t.periodo = p.periodo AND t.propietario = p.propietario) r
     WHERE p.periodo = $1 AND p.propietario = $2 AND r.resto > 0 AND r.resto = $3::numeric`,
    [periodo, propietario, mostrado, fecha]
  );
  return (rowCount ?? 0) > 0;
}

export async function deleteTransferencia(id: string): Promise<void> {
  await q(`DELETE FROM liq_transferencia WHERE id = $1`, [id]);
}

// ── Importación del sheet ──

export interface ImportFila {
  periodo: string;
  propietario: string;
  moneda: string;
  deptos: string[];
  monto: number | null;
  pdf: boolean;
  correo: boolean;
  anotaciones: string;
  transferencias: number[];
}

export interface Renombre {
  de: string;
  a: string;
  /** Meses a mover. Vacío = todos. */
  periodos: string[];
}

/** Pasa pagos, mails y contacto de un nombre a otro (dueño importado con el nombre equivocado). */
export async function renombrarPropietario(r: Renombre): Promise<void> {
  const args = [r.de, r.a, r.periodos];
  const enMes = "(cardinality($3::text[]) = 0 OR o.periodo = ANY($3::text[]))";
  // Si en el destino hay una fila sin tocar (solo el monto automático), se reemplaza.
  await q(
    `DELETE FROM liq_pago d USING liq_pago o
     WHERE o.propietario = $1 AND d.propietario = $2 AND d.periodo = o.periodo AND ${enMes}
       AND NOT d.monto_manual AND NOT d.pdf AND NOT d.correo AND d.anotaciones = ''
       AND NOT EXISTS (SELECT 1 FROM liq_transferencia t
         WHERE t.periodo = d.periodo AND t.propietario = d.propietario)`,
    args
  );
  for (const tabla of ["liq_pago", "mail_liquidacion"]) {
    await q(
      `UPDATE ${tabla} o SET propietario = $2 WHERE o.propietario = $1 AND ${enMes}
         AND NOT EXISTS (SELECT 1 FROM ${tabla} x WHERE x.periodo = o.periodo AND x.propietario = $2)`,
      args
    );
  }
  await q(
    `UPDATE prop_contacto SET propietario = $2 WHERE propietario = $1
       AND NOT EXISTS (SELECT 1 FROM prop_contacto WHERE propietario = $2)`,
    [r.de, r.a]
  );
}

/** Se puede repetir sin duplicar ni pisar nada cargado a mano. */
export async function importarHistorial(
  filas: ImportFila[],
  cerrados: string[],
  contactos: Contacto[],
  renombres: { de: string; a: string }[]
): Promise<number> {
  const { rows } = await q<{ n: number }>(
    `WITH x AS (
       SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(periodo text, propietario text, moneda text,
         deptos text[], monto numeric, pdf boolean, correo boolean, anotaciones text, transferencias numeric[])
     ), ins AS (
       INSERT INTO liq_pago (periodo, propietario, moneda, deptos, monto, monto_manual, pdf, correo, anotaciones)
       SELECT periodo, propietario, moneda, deptos, monto, monto IS NOT NULL, pdf, correo, anotaciones FROM x
       -- Filas ya existentes: solo se completan si nadie las tocó (sin marcas, notas,
       -- monto a mano ni transferencias), p. ej. un mes cerrado antes de importar.
       ON CONFLICT (periodo, propietario) DO UPDATE SET
         moneda = EXCLUDED.moneda, deptos = EXCLUDED.deptos, monto = EXCLUDED.monto,
         monto_manual = EXCLUDED.monto_manual, pdf = EXCLUDED.pdf, correo = EXCLUDED.correo,
         anotaciones = EXCLUDED.anotaciones, updated_at = now()
       WHERE EXCLUDED.monto IS NOT NULL AND NOT liq_pago.monto_manual AND NOT liq_pago.pdf
         AND NOT liq_pago.correo AND liq_pago.anotaciones = '' AND NOT EXISTS (
           SELECT 1 FROM liq_transferencia t
           WHERE t.periodo = liq_pago.periodo AND t.propietario = liq_pago.propietario)
       RETURNING periodo, propietario
     ), tr AS (
       INSERT INTO liq_transferencia (periodo, propietario, monto)
       SELECT x.periodo, x.propietario, t FROM x JOIN ins USING (periodo, propietario), unnest(x.transferencias) t
     ), me AS (
       INSERT INTO liq_mes (periodo, cerrado_at, cerrado_por)
       SELECT p, now(), 'Importado del sheet' FROM unnest($2::text[]) p ON CONFLICT DO NOTHING
     ), co AS (
       INSERT INTO prop_contacto (propietario, mail, saludo, etiqueta)
       SELECT * FROM jsonb_to_recordset($3::jsonb) AS c(propietario text, mail text, saludo text, etiqueta text)
       ON CONFLICT DO NOTHING
     ), re AS (
       UPDATE mail_liquidacion m SET propietario = r.a
       FROM jsonb_to_recordset($4::jsonb) AS r(de text, a text)
       WHERE m.propietario = r.de AND NOT EXISTS (
         SELECT 1 FROM mail_liquidacion o WHERE o.periodo = m.periodo AND o.propietario = r.a)
     )
     SELECT count(*)::int AS n FROM ins`,
    [JSON.stringify(filas), cerrados, JSON.stringify(contactos), JSON.stringify(renombres)]
  );
  return rows[0].n;
}
