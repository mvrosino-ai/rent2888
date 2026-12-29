"use server";

import { z } from "zod";
import { auth } from "@/lib/auth";
import { getCommissionPct } from "@/lib/db";
import { getSheetData } from "@/lib/sheetData";
import { mismoNombre, resolveMainProp } from "@/lib/mailsSheet";
import { accionCierre, type Guardado, type PagosData } from "@/lib/pagos";
import { armarPagos, leerGuardado } from "@/lib/pagosServer";
import * as pdb from "@/lib/pagosDb";
import type { FilaBase } from "@/lib/pagosDb";

export type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function requireAdmin() {
  const session = await auth();
  if (session?.user?.role !== "ADMIN") throw new Error("No autorizado");
  return session.user.fullName || session.user.email || "admin";
}

const perSchema = z.string().regex(/^\d{1,2}\/\d{4}$/);
const filaSchema = z.object({
  periodo: perSchema,
  propietario: z.string().min(1),
  moneda: z.enum(["$", "u$"]),
  deptos: z.array(z.string()),
});
const montoSchema = z.number().finite();

/** Guarda y devuelve el mes ya actualizado, para que la pantalla nunca quede atrás de la base. */
async function mutar(per: string, fn: () => Promise<void>): Promise<Res<{ guardado: Guardado }>> {
  try {
    await requireAdmin();
    perSchema.parse(per);
    await fn();
    return { ok: true, guardado: await leerGuardado(per) };
  } catch (e) {
    return { ok: false, error: e instanceof Error && !(e instanceof z.ZodError) ? e.message : "No se pudo guardar" };
  }
}

// ── Cierre de mes ──

export interface CierreFila {
  propietario: string;
  moneda: string;
  antes: number | null;
  monto: number;
}
export interface Preview {
  completar: CierreFila[];
  noTocar: { propietario: string; motivo: "tiene_pagos" | "manual"; moneda: string; monto: number | null; neto: number }[];
  filasLeidas: number;
}

async function calcularCierre(per: string) {
  // Lectura fresca de la planilla: para cerrar no sirve la copia de hace 5 minutos.
  const [data, comPct] = await Promise.all([getSheetData(true), getCommissionPct()]);
  const { rows } = await armarPagos(data, comPct, per);
  const filas: { propietario: string; moneda: string; deptos: string[]; monto: number }[] = [];
  const preview: Preview = {
    completar: [],
    noTocar: [],
    filasLeidas: data.liqRows.filter((r) => r.mesano === per).length,
  };
  for (const r of rows) {
    const a = accionCierre(r);
    if (a === "completar") {
      const moneda = data.propMap[r.propietario]?.moneda || r.moneda;
      filas.push({ propietario: r.propietario, moneda, deptos: r.deptos, monto: r.netoActual! });
      preview.completar.push({ propietario: r.propietario, moneda, antes: r.monto, monto: r.netoActual! });
    } else if (a === "tiene_pagos" || a === "manual") {
      preview.noTocar.push({ propietario: r.propietario, motivo: a, moneda: r.moneda, monto: r.monto, neto: r.netoActual! });
    }
  }
  return { filas, preview, data, comPct };
}

export async function previewCierreAction(per: string): Promise<Res<{ preview: Preview }>> {
  try {
    await requireAdmin();
    const { preview } = await calcularCierre(perSchema.parse(per));
    return { ok: true, preview };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo calcular el cierre" };
  }
}

/** Guarda exactamente lo que se mostró: si la planilla cambió en el medio, frena y muestra lo nuevo. */
export async function cerrarMesAction(
  per: string,
  visto: CierreFila[]
): Promise<Res<{ cambio: Preview } | { data: PagosData }>> {
  try {
    const por = await requireAdmin();
    const { filas, preview, data, comPct } = await calcularCierre(perSchema.parse(per));
    if (preview.filasLeidas === 0)
      return { ok: false, error: "La planilla no tiene movimientos de este mes." };
    const firma = (fs: CierreFila[]) =>
      fs.map((f) => `${f.propietario}|${f.moneda}|${f.monto}`).sort().join("\n");
    if (firma(visto) !== firma(preview.completar)) return { ok: true, cambio: preview };
    await pdb.cerrarMes(per, por, filas);
    return { ok: true, data: await armarPagos(data, comPct, per) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo cerrar el mes" };
  }
}

export async function reabrirMesAction(per: string) {
  return mutar(per, () => pdb.reabrirMes(perSchema.parse(per)));
}

// ── Edición de filas ──

export async function setMarcaAction(f: FilaBase, campo: "pdf" | "correo", valor: boolean) {
  return mutar(f.periodo, () => pdb.setMarca(filaSchema.parse(f), z.enum(["pdf", "correo"]).parse(campo), !!valor));
}

export async function marcarPdfsAction(per: string, propietarios: string[]) {
  return mutar(per, () => pdb.marcarPdfs(per, z.array(z.string()).max(500).parse(propietarios)));
}

export async function setAnotacionesAction(f: FilaBase, texto: string) {
  return mutar(f.periodo, () => pdb.setAnotaciones(filaSchema.parse(f), z.string().max(5000).parse(texto).trim()));
}

export async function setMontoAction(f: FilaBase, monto: number | null) {
  return mutar(f.periodo, () => pdb.setMontoManual(filaSchema.parse(f), montoSchema.nullable().parse(monto)));
}

export async function addTransferenciaAction(
  f: FilaBase,
  t: { monto: number; fecha: string | null; tipo: "pago" | "saldo_anterior" }
) {
  return mutar(f.periodo, async () => {
    const v = z
      .object({
        monto: montoSchema.refine((n) => n !== 0, "El monto no puede ser 0"),
        fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
        tipo: z.enum(["pago", "saldo_anterior"]),
      })
      .parse(t);
    await pdb.addTransferencia(filaSchema.parse(f), v);
  });
}

export async function pagarRestoAction(per: string, propietario: string, mostrado: number, fecha: string) {
  return mutar(per, async () => {
    const ok = await pdb.pagarResto(
      per,
      z.string().min(1).parse(propietario),
      montoSchema.parse(mostrado),
      z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(fecha)
    );
    if (!ok) throw new Error("El saldo de este propietario cambió. Recargá la página y revisalo antes de marcarlo.");
  });
}

export async function deleteTransferenciaAction(per: string, id: string) {
  return mutar(per, () => pdb.deleteTransferencia(z.string().uuid().parse(id)));
}

export async function saveContactoAction(per: string, c: pdb.Contacto) {
  return mutar(per, () =>
    pdb.saveContacto(
      z
        .object({
          propietario: z.string().min(1),
          mail: z.string().trim(),
          saludo: z.string().trim(),
          etiqueta: z.string().trim(),
        })
        .parse(c)
    )
  );
}

// ── Importación única del sheet viejo ──

const importSchema = z.object({
  filas: z.array(
    z.object({
      periodo: perSchema,
      propietario: z.string().min(1),
      moneda: z.enum(["$", "u$"]),
      deptos: z.array(z.string()),
      monto: z.number().nullable(),
      pdf: z.boolean(),
      correo: z.boolean(),
      anotaciones: z.string(),
      transferencias: z.array(z.number()),
    })
  ),
  cerrados: z.array(perSchema),
  correcciones: z
    .array(z.object({ de: z.string().min(1), a: z.string().min(1), periodos: z.array(perSchema) }))
    .default([]),
  contactos: z.array(
    z.object({
      propietario: z.string().min(1),
      deptos: z.array(z.string()),
      periodo: perSchema,
      mail: z.string(),
      saludo: z.string(),
      etiqueta: z.string(),
    })
  ),
});

export async function importarAction(per: string, json: string): Promise<Res<{ data: PagosData; filas: number; contactos: number; sinMatch: string[] }>> {
  try {
    await requireAdmin();
    const imp = importSchema.parse(JSON.parse(json));
    for (const r of imp.correcciones) await pdb.renombrarPropietario(r);
    const data = await getSheetData();

    // El sheet viejo y la planilla principal escriben distinto a algunos dueños
    // (ej. "Federico Glin"): se llevan todos al nombre de la planilla principal.
    const propuesta = new Map<string, string>();
    for (const c of imp.contactos)
      propuesta.set(c.propietario, resolveMainProp(c.propietario, c.deptos, data, c.periodo) ?? c.propietario);
    const exactos = new Set([...propuesta].filter(([a, b]) => mismoNombre(a, b)).map(([, b]) => b));
    const usados = new Set(exactos);
    const nombre = new Map<string, string>();
    for (const [a, b] of propuesta) {
      if (mismoNombre(a, b)) nombre.set(a, b);
      else if (!usados.has(b)) {
        nombre.set(a, b);
        usados.add(b);
      } else nombre.set(a, a); // otro dueño ya usa ese nombre: no mezclar
    }
    const n = (p: string) => nombre.get(p) ?? p;

    const contactos = imp.contactos.map((c) => ({
      propietario: n(c.propietario),
      mail: c.mail,
      saludo: c.saludo,
      etiqueta: c.etiqueta,
    }));
    const filas = await pdb.importarHistorial(
      imp.filas.map((f) => ({ ...f, propietario: n(f.propietario) })),
      imp.cerrados,
      contactos,
      [...nombre].filter(([a, b]) => a !== b).map(([de, a]) => ({ de, a }))
    );
    const conContacto = new Set(contactos.filter((c) => c.mail).map((c) => c.propietario));
    const sinMatch = Object.entries(data.propMap)
      .filter(([p, v]) => v.activo && !conContacto.has(p))
      .map(([p]) => p)
      .sort();
    return { ok: true, data: await armarPagos(data, await getCommissionPct(), perSchema.parse(per)), filas, contactos: contactos.length, sinMatch };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof z.ZodError || e instanceof SyntaxError ? "El archivo no tiene el formato esperado." : e instanceof Error ? e.message : "No se pudo importar",
    };
  }
}
