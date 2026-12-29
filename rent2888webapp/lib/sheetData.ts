import "server-only";
import { randomUUID } from "node:crypto";
import { unstable_cache } from "next/cache";
import { pn, splitCSV } from "./format";

// ── Tipos ──

export interface PropInfo {
  moneda: string;
  activo: boolean;
}

export interface EdifMember {
  prop: string;
  cantidad: number;
  moneda: string;
  activo: boolean;
}

export interface PropEdifEntry {
  edificio: string;
  cantidad: number;
  esIndividual?: boolean;
  esCompartido?: boolean;
}

/** Fila para la vista de liquidación (portada de index.html parseMainSheet). */
export interface LiqRow {
  edificio: string;
  depto: string;
  propietario: string;
  moneda: string;
  plataforma: string;
  conceptoIngreso: string;
  huesped: string;
  fechaIngreso: string;
  fechaEgreso: string;
  noches: number;
  ingresos: number;
  egresos: number;
  egrPorDepto: number | null;
  egrPorDeptoU: number | null;
  egrAaU: number | null;
  conceptoEgreso: string;
  mesano: string;
  mes: number;
  ano: number;
}

/** Fila para cuentas internas (portada de interno.html parseMainSheet). */
export interface InternoRow {
  cuenta: string;
  depto: string;
  propietario: string;
  moneda: string;
  isUSD: boolean;
  plataforma: string;
  concepto: string;
  huesped: string;
  fechaIngreso: string;
  fechaEgreso: string;
  noches: number;
  entrada: number;
  salida: number;
  mesano: string;
}

export interface SheetData {
  liqRows: LiqRow[];
  internoRows: InternoRow[];
  propMap: Record<string, PropInfo>;
  edificioMap: Record<string, EdifMember[]>;
  propToEdif: Record<string, PropEdifEntry[]>;
  edificioNames: Set<string>;
  sharedBuildingMap: Record<string, number>;
}

// ── Config desde env ──

function cfg() {
  const sid = process.env.GOOGLE_SHEET_ID;
  if (!sid) throw new Error("Falta la variable de entorno GOOGLE_SHEET_ID");
  return {
    sid,
    tab: process.env.SHEET_TAB_MAIN || "$$$",
    ptab: process.env.SHEET_TAB_PROP || "Departamento - Propietario - Edificio",
  };
}

// Cada cuánto se vuelve a leer la planilla (segundos). Ver selloPlanilla más abajo.
const SHEET_REVALIDATE = Number(process.env.SHEET_REVALIDATE) || 300;

async function fetchCSV(sheetId: string, tabName: string): Promise<string> {
  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tabName)}`;
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok)
    throw new Error(
      `No se pudo acceder a la hoja "${tabName}". Verificá que el Sheet sea público.`
    );
  return r.text();
}

// ── Parse hoja de propietarios ──
// Dos tablas lado a lado: cols 0-4 deptos individuales, cols 5-8 edificios compartidos.

function parsePropSheet(csv: string) {
  const propMap: Record<string, PropInfo> = {};
  const edificioMap: Record<string, EdifMember[]> = {};
  const propToEdif: Record<string, PropEdifEntry[]> = {};
  const edificioNames = new Set<string>();

  // El estado activo/inactivo de un propietario se decide ÚNICAMENTE por el
  // Estado de sus deptos INDIVIDUALES (Tabla A, columna E). Los edificios
  // compartidos (Tabla B, y las filas de Tabla A cuyo "depto" es en realidad
  // un edificio compartido) son solo para división de pagos y NO deben influir
  // en si el prop se muestra o se liquida.
  //
  // Caso real: Carlos Shapira tiene en la Tabla A el edificio compartido
  // "Italiano" en Activo (es el receptor del informe consolidado) y su depto
  // individual "IT436" en Inactivo. Debe quedar OCULTO porque su único depto
  // individual está inactivo; la fila del edificio compartido no lo reactiva.
  //
  // Como los nombres de edificios compartidos (Tabla B) pueden aparecer en
  // líneas posteriores a la fila de Tabla A que los referencia, se clasifica
  // TODO al final del parseo.
  const propHasTablaB = new Set<string>(); // aparece en Tabla B (edificio compartido)
  const sharedEdifNames = new Set<string>(); // nombres de edificios compartidos (Tabla B col F)
  const tablaARows: { prop: string; depto: string; active: boolean }[] = [];

  const lines = csv.split("\n").filter((l) => l.trim());
  if (lines.length < 2) return { propMap, edificioMap, propToEdif, edificioNames };

  let hi = 0;
  for (let i = 0; i < Math.min(10, lines.length); i++) {
    const c = splitCSV(lines[i]);
    if (
      (c[0] || "").toLowerCase().includes("depto") &&
      (c[5] || "").toLowerCase().includes("edif")
    ) {
      hi = i;
      break;
    }
  }

  for (let i = hi + 1; i < lines.length; i++) {
    const c = splitCSV(lines[i]);

    // Tabla A (cols 0-4): deptos individuales
    const deptoA = (c[0] || "").trim();
    const propA = (c[1] || "").trim();
    const cantA = pn(c[2]);
    const monA = (c[3] || "$").trim();
    const estA = (c[4] || "Activo").trim();
    const activoA = estA === "Activo" && cantA > 0;

    if (deptoA && propA && propA !== "#N/A" && !deptoA.toLowerCase().includes("depto")) {
      edificioNames.add(deptoA);
      if (!edificioMap[deptoA]) edificioMap[deptoA] = [];
      edificioMap[deptoA].push({ prop: propA, cantidad: cantA, moneda: monA, activo: activoA });
      tablaARows.push({ prop: propA, depto: deptoA, active: activoA });
      if (activoA) {
        if (!propToEdif[propA]) propToEdif[propA] = [];
        propToEdif[propA].push({ edificio: deptoA, cantidad: cantA, esIndividual: true });
      }
      // La moneda se toma preferentemente de una entrada activa.
      if (!propMap[propA]) propMap[propA] = { moneda: monA, activo: false };
      if (activoA) propMap[propA].moneda = monA;
    }

    // Tabla B (cols 5-8): edificios compartidos (sin columna estado)
    const edifB = (c[5] || "").trim();
    const propB = (c[6] || "").trim();
    const cantB = pn(c[7]);
    const monB = (c[8] || "$").trim();
    const activoB = cantB > 0;

    const edifBlow = edifB.toLowerCase();
    if (
      edifB &&
      propB &&
      propB !== "#N/A" &&
      !edifBlow.includes("edif") &&
      !edifBlow.includes("prop") &&
      !edifBlow.includes("propietario")
    ) {
      edificioNames.add(edifB);
      sharedEdifNames.add(edifB);
      if (!edificioMap[edifB]) edificioMap[edifB] = [];
      edificioMap[edifB].push({ prop: propB, cantidad: cantB, moneda: monB, activo: activoB });
      propHasTablaB.add(propB);
      if (activoB) {
        if (!propToEdif[propB]) propToEdif[propB] = [];
        propToEdif[propB].push({ edificio: edifB, cantidad: cantB, esCompartido: true });
      }
      // La Tabla B NO define el estado activo del prop (solo división de pagos).
      // Solo se usa para completar la moneda si el prop no vino de la Tabla A.
      if (!propMap[propB]) propMap[propB] = { moneda: monB, activo: false };
    }
  }

  // ── Finalizar estado activo por propietario ──
  // Se separan las filas de Tabla A entre deptos INDIVIDUALES (el "depto" no es
  // un edificio compartido) y filas de edificio compartido (el "depto" coincide
  // con un edificio de la Tabla B).
  const propHasIndividual = new Set<string>(); // tiene ≥1 depto individual (activo o no)
  const propActiveIndividual = new Set<string>(); // tiene ≥1 depto individual ACTIVO
  for (const { prop, depto, active } of tablaARows) {
    if (sharedEdifNames.has(depto)) continue; // fila de edificio compartido → no cuenta
    propHasIndividual.add(prop);
    if (active) propActiveIndividual.add(prop);
  }

  // Regla de visibilidad/liquidación:
  //  - Si el prop tiene deptos individuales: activo ⇔ al menos uno está Activo.
  //    (Carlos Shapira: IT436 Inactivo y sólo el edificio compartido Italiano
  //     Activo → queda INACTIVO y no aparece en el desplegable.)
  //  - Si el prop NO tiene ningún depto individual (sólo participa de edificios
  //    compartidos): se mantiene visible por presencia en Tabla B, para no
  //    ocultar a quienes únicamente reciben informes de edificios compartidos.
  for (const p of Object.keys(propMap)) {
    propMap[p].activo = propHasIndividual.has(p)
      ? propActiveIndividual.has(p)
      : propHasTablaB.has(p);
  }

  return { propMap, edificioMap, propToEdif, edificioNames };
}

// ── Parse hoja principal ($$$) ──
// Un solo pase que produce las dos vistas de fila (liquidación e interno),
// replicando exactamente las condiciones de inclusión de cada HTML original.

function parseMainSheet(csv: string, propMap: Record<string, PropInfo>) {
  const lines = csv.split("\n").filter((l) => l.trim());
  let headers: string[] = [];
  let hi = -1;

  for (let i = 0; i < Math.min(5, lines.length); i++) {
    const c = splitCSV(lines[i]);
    if (c.some((x) => x === "mes/ano") && c.some((x) => x === "Propietario")) {
      headers = c;
      hi = i;
      break;
    }
  }
  if (hi < 0)
    throw new Error(
      "No encontré los encabezados en la hoja $$$. Verificá el nombre de la pestaña."
    );

  const ci = (n: string) => headers.findIndex((h) => h.trim() === n.trim());

  // Índices fijos intencionales (NO cambiar a lookup por nombre):
  //  - col 19 = "Donde $?" (cuenta interna)
  //  - col 20 = "Edificio" col U (hay otra columna "Edificio" en col AE que rompería el lookup)
  //  - cols 30/31 = filas de referencia AE/AF con el mapa edificio->cantidad de deptos
  const COL = {
    edificio: 20,
    dondePesos: 19,
    depto: ci("Departamento"),
    concIngr: ci("Concepto Ingresos"),
    concEgr: ci("Concepto Egresos"),
    huesped: ci("Huésped"),
    plataforma: ci("Plataforma"),
    fechaIn: ci("Fecha de ingreso"),
    fechaEg: ci("Fecha de Egreso"),
    noches: ci("Noches"),
    ing_ars: ci("Ingresos u$ a $"), // col AJ — u$ convertido a pesos
    ing_ars_orig: ci("TOTAL"), // col Y — ingreso original en pesos
    ing_usd: ci("Ingresos Total $"), // col AQ — ya convertido a u$
    egr_ars: ci("Egresos"), // col X — pesos
    egr_usd: ci("Egresos $ a u$"), // col AH — ya convertido a u$
    eprDepto: ci("$ por Depto"), // col AB — egreso dividido por depto (pesos)
    eprDeptoU: ci("$ por depto en u$"), // col AI — egreso por depto en u$
    propietario: ci("Propietario"),
    mesano: ci("mes/ano"),
    mes: ci("mes"),
    ano: ci("ano"),
    moneda: ci("Moneda del Reporte"),
    moneda2: ci("Moneda Reporte"),
    moneda3: ci("Moneda"),
  };

  const monCol =
    COL.moneda >= 0 ? COL.moneda : COL.moneda2 >= 0 ? COL.moneda2 : COL.moneda3;

  // sharedBuildingMap: filas de referencia embebidas en la zona de datos (cols 30/31)
  const sharedBuildingMap: Record<string, number> = {};
  for (let i = 0; i < lines.length; i++) {
    const c = splitCSV(lines[i]);
    const edif = (c[30] || "").trim();
    const dptos = parseInt(c[31]);
    if (edif && edif !== "Edificio" && !isNaN(dptos) && dptos > 0) {
      sharedBuildingMap[edif] = dptos;
    }
  }

  const liqRows: LiqRow[] = [];
  const internoRows: InternoRow[] = [];

  for (let i = hi + 1; i < lines.length; i++) {
    const c = splitCSV(lines[i]);
    const mano = (c[COL.mesano] || "").trim();
    if (!mano || mano === "#N/A" || mano === "mes/ano") continue;
    if (!/^\d{1,2}\/\d{4}$/.test(mano)) continue;

    const prop = (c[COL.propietario] || "").trim();
    const rawMoneda = monCol >= 0 ? (c[monCol] || "").trim() : "";

    // ── Vista liquidación (condiciones de index.html) ──
    {
        const edif = (c[COL.edificio] || "").trim();
        const egrRaw =
          (COL.egr_ars >= 0 ? pn(c[COL.egr_ars]) : 0) ||
          (COL.egr_usd >= 0 ? pn(c[COL.egr_usd]) : 0);
        const reporteProp =
          edif.toLocaleLowerCase("es-AR") === "costa rica" && egrRaw !== 0
            ? "Fedeglin"
            : prop;
        const skip = (!reporteProp && !edif) || (reporteProp === "#N/A" && !edif);
      if (!skip) {
        const moneda = rawMoneda || propMap[reporteProp]?.moneda || "$";
        const isUSD = moneda === "u$";
        // Pesos: col AJ (Ingresos u$ a $) si tiene valor, sino col Y (TOTAL)
        const ing = isUSD
          ? pn(c[COL.ing_usd])
          : pn(c[COL.ing_ars]) || pn(c[COL.ing_ars_orig]);
        const egr = isUSD ? pn(c[COL.egr_usd]) : pn(c[COL.egr_ars]);
        const concIngr = (c[COL.concIngr] || "").trim();

        if (ing || egr || concIngr) {
          liqRows.push({
            edificio: edif,
            depto: (c[COL.depto] || "").trim(),
            propietario: reporteProp,
            moneda,
            plataforma: (c[COL.plataforma] || "").trim(),
            conceptoIngreso: concIngr,
            huesped: (c[COL.huesped] || "").trim(),
            fechaIngreso: (c[COL.fechaIn] || "").trim(),
            fechaEgreso: (c[COL.fechaEg] || "").trim(),
            noches: pn(c[COL.noches]),
            ingresos: ing,
            egresos: egr,
            egrPorDepto: COL.eprDepto >= 0 ? pn(c[COL.eprDepto]) : null,
            egrPorDeptoU: COL.eprDeptoU >= 0 ? pn(c[COL.eprDeptoU]) : null,
            egrAaU: COL.egr_usd >= 0 ? pn(c[COL.egr_usd]) : null,
            conceptoEgreso: (c[COL.concEgr] || "").trim(),
            mesano: mano,
            mes: pn(c[COL.mes]),
            ano: pn(c[COL.ano]),
          });
        }
      }
    }

    // ── Vista interno (condiciones de interno.html) ──
    {
      const cuenta = (c[COL.dondePesos] || "").trim();
      if (cuenta) {
        const moneda = rawMoneda || "$";
        const isUSD = moneda === "u$";
        const rawARS = pn(c[COL.egr_ars]);
        const rawUSD = pn(c[COL.egr_usd]);
        const raw = isUSD ? rawUSD : rawARS;
        if (raw) {
          const entrada = raw > 0 ? raw : 0;
          const salida = raw < 0 ? raw : 0;
          const concepto =
            (c[COL.concEgr] || "").trim() || (c[COL.concIngr] || "").trim();
          internoRows.push({
            cuenta,
            depto: (c[COL.depto] || "").trim(),
            propietario: prop,
            moneda,
            isUSD,
            plataforma: (c[COL.plataforma] || "").trim(),
            concepto,
            huesped: (c[COL.huesped] || "").trim(),
            fechaIngreso: (c[COL.fechaIn] || "").trim(),
            fechaEgreso: (c[COL.fechaEg] || "").trim(),
            noches: pn(c[COL.noches]),
            entrada: Math.round(entrada),
            salida: Math.round(salida),
            mesano: mano,
          });
        }
      }
    }
  }

  return { liqRows, internoRows, sharedBuildingMap };
}

// ── API pública ──

/** Parseo puro (sin red) — separado de getSheetData para poder testearlo. */
export function parseSheetData(csvProp: string, csvMain: string): SheetData {
  const { propMap, edificioMap, propToEdif, edificioNames } = parsePropSheet(csvProp);
  const { liqRows, internoRows, sharedBuildingMap } = parseMainSheet(csvMain, propMap);

  if (!liqRows.length)
    throw new Error("Sin datos en la hoja $$$. Verificá el nombre de la pestaña.");

  return { liqRows, internoRows, propMap, edificioMap, propToEdif, edificioNames, sharedBuildingMap };
}

async function leerPlanilla(): Promise<SheetData> {
  const { sid, tab, ptab } = cfg();
  const [csvProp, csvMain] = await Promise.all([fetchCSV(sid, ptab), fetchCSV(sid, tab)]);
  return parseSheetData(csvProp, csvMain);
}

// La $$$ pesa más de 30 MB y la caché de Next no guarda respuestas de más de
// 2 MB, así que la copia ya procesada se guarda en memoria. El sello (chico) sí
// va en la caché de Next con la tag "sheet": vence a los 5 minutos o cuando se
// toca "Actualizar datos", y así todas las instancias saben que hay que releer.
const selloPlanilla = unstable_cache(async () => randomUUID(), ["sello-planilla"], {
  revalidate: SHEET_REVALIDATE,
  tags: ["sheet"],
});
let copia: { sello: string; datos: Promise<SheetData> } | null = null;

/** fresco = true lee la planilla en el momento, sin usar la copia (cierre de mes). */
export async function getSheetData(fresco = false): Promise<SheetData> {
  const sello = await selloPlanilla();
  if (!fresco && copia?.sello === sello) return copia.datos;
  const nueva = { sello, datos: leerPlanilla() };
  copia = nueva;
  try {
    return await nueva.datos;
  } catch (e) {
    if (copia === nueva) copia = null; // no dejar guardado un error
    throw e;
  }
}
