// Lógica PURA de pagos a propietarios (sin servidor): la usan el server y el cliente.
import { MESES } from "./format";
import type { SheetData } from "./sheetData";

export interface Transferencia {
  id: string;
  monto: number;
  fecha: string | null; // "yyyy-mm-dd"; null en las importadas del sheet
  tipo: "pago" | "saldo_anterior";
}

export interface PagoRow {
  propietario: string;
  moneda: string;
  deptos: string[];
  /** A transferir guardado al cerrar el mes. null = todavía no se completó. */
  monto: number | null;
  montoManual: boolean;
  /** Lo que da el informe ahora mismo. null = el propietario ya no está activo. */
  netoActual: number | null;
  /** Moneda del reporte hoy (puede haber cambiado desde ese mes). */
  monedaActual: string;
  pdf: boolean;
  correo: boolean;
  anotaciones: string;
  transferencias: Transferencia[];
  /** Deuda que quedó del mes anterior (negativo = se le transfirió de más). */
  saldoAnterior: number;
  mail: string;
  saludo: string;
  etiqueta: string;
}

export interface PagosData {
  per: string;
  cerradoAt: string | null;
  cerradoPor: string | null;
  rows: PagoRow[];
  hayContactos: boolean;
  /** Inactivos hoy en la planilla, pero con movimientos propios ese mes: el informe no los liquida. */
  inactivosConMovimientos: string[];
  /** Activos sin ningún movimiento ese mes: no se listan. */
  activosSinMovimientos: string[];
}

/** Lo que vuelve de la base después de un cambio. */
export interface Guardado {
  cerradoAt: string | null;
  cerradoPor: string | null;
  pagos: Pick<
    PagoRow,
    "propietario" | "monto" | "montoManual" | "pdf" | "correo" | "anotaciones" | "transferencias"
  >[];
  contactos: { propietario: string; mail: string; saludo: string; etiqueta: string }[];
}

/** Actualiza la pantalla con lo guardado, conservando lo que viene de la planilla. */
export function aplicarGuardado(d: PagosData, g: Guardado): PagosData {
  const pagos = new Map(g.pagos.map((p) => [p.propietario, p]));
  const contactos = new Map(g.contactos.map((c) => [c.propietario, c]));
  return {
    ...d,
    cerradoAt: g.cerradoAt,
    cerradoPor: g.cerradoPor,
    rows: d.rows.map((r) => ({ ...r, ...pagos.get(r.propietario), ...contactos.get(r.propietario) })),
  };
}

const cent = (n: number) => Math.round(n * 100) / 100;

/** Misma cuenta que la col. Deuda del sheet: monto − todo lo transferido. */
export function deudaDe(r: Pick<PagoRow, "monto" | "transferencias">): number | null {
  if (r.monto == null) return null;
  return cent(r.monto - r.transferencias.reduce((s, t) => s + t.monto, 0));
}

export type Estado = "sin_monto" | "nada" | "pendiente" | "parcial" | "pagado";

export function estadoDe(r: Pick<PagoRow, "monto" | "transferencias">): Estado {
  const d = deudaDe(r);
  if (d == null) return "sin_monto";
  if (r.transferencias.length === 0) return r.monto! > 0 ? "pendiente" : "nada";
  return d > 0 ? "parcial" : "pagado";
}

/** Qué hace el cierre con cada fila: nunca pisa pagos hechos ni montos a mano. */
export function accionCierre(
  r: Pick<PagoRow, "monto" | "montoManual" | "netoActual" | "transferencias">
): "completar" | "igual" | "tiene_pagos" | "manual" | "sin_informe" {
  if (r.netoActual == null) return "sin_informe";
  if (r.monto === r.netoActual) return "igual";
  if (r.transferencias.length > 0) return "tiene_pagos";
  if (r.montoManual) return "manual";
  return "completar";
}

export function periodoAnterior(per: string): string {
  const [m, y] = per.split("/").map(Number);
  return m === 1 ? `12/${y - 1}` : `${m - 1}/${y}`;
}

/** Mes que se está liquidando: desde el 20 el mes en curso; antes, el anterior. */
export function periodoALiquidar(now = new Date()): string {
  const [y, m, d] = now
    .toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" })
    .split("-")
    .map(Number);
  const actual = `${m}/${y}`;
  return d >= 20 ? actual : periodoAnterior(actual);
}

export function asuntoDe(per: string, etiqueta: string): string {
  const [m, y] = per.split("/");
  return `Liquidación ${MESES[+m]}/${y.slice(2)} - ${etiqueta.trim()}`;
}

/** Deptos individuales activos del propietario. */
export function deptosDe(data: SheetData, prop: string): string[] {
  const ds = (data.propToEdif[prop] || [])
    .filter((e) => e.esIndividual && !(e.edificio in data.sharedBuildingMap))
    .map((e) => e.edificio);
  return [...new Set(ds)].sort();
}

/** "1.500.000" | "319.306,69" | "371309.31" → número. null si no se entiende. */
export function parseMonto(s: string): number | null {
  let t = s.replace(/[\s$]|u\$/gi, "");
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  return cent(Number(t));
}
