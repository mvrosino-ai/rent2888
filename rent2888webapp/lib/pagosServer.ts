import "server-only";
import type { SheetData } from "./sheetData";
import { computeLiquidacion, getTodosPropietarios, soloMes, tieneMovimientos, type Liquidacion } from "./liquidacion";
import { getMes, listContactos, listPagos, listTransferencias } from "./pagosDb";
import { deptosDe, deudaDe, periodoAnterior, type PagoRow, type Guardado, type PagosData } from "./pagos";

/** Junta lo guardado del mes con lo que da el informe de cada propietario. */
export async function armarPagos(data: SheetData, comPct: number, per: string): Promise<PagosData> {
  const prev = periodoAnterior(per);
  const [mes, pagos, transf, prevPagos, prevTransf, contactos] = await Promise.all([
    getMes(per),
    listPagos(per),
    listTransferencias(per),
    listPagos(prev),
    listTransferencias(prev),
    listContactos(),
  ]);
  const activos = new Set(getTodosPropietarios(data));
  const guardados = new Map(pagos.map((p) => [p.propietario, p]));
  const contacto = new Map(contactos.map((c) => [c.propietario, c]));
  const conFilas = new Set(data.liqRows.filter((r) => r.mesano === per).map((r) => r.propietario));

  // La lista sale del MES que se liquida, no de la fecha de hoy: propietarios
  // activos con movimientos en ese período, más lo que ya esté guardado.
  const delMes = soloMes(data, per);
  const liqs = new Map<string, Liquidacion>();
  for (const p of new Set([...activos, ...guardados.keys()]))
    if (data.propMap[p]) liqs.set(p, computeLiquidacion(delMes, p, per, comPct));
  const conMov = [...activos].filter((p) => tieneMovimientos(liqs.get(p)!));

  const importado = mes.cerrado_por === "Importado del sheet";
  const nombres = new Set(guardados.keys());
  if (!importado) for (const p of conMov) nombres.add(p);

  const rows: PagoRow[] = [...nombres].map((prop) => {
    const g = guardados.get(prop);
    const c = contacto.get(prop);
    const liq = activos.has(prop) || conFilas.has(prop) ? liqs.get(prop) : undefined;
    const pp = prevPagos.find((x) => x.propietario === prop);
    const saldoAnterior = pp
      ? (deudaDe({ monto: pp.monto, transferencias: prevTransf.filter((t) => t.propietario === prop) }) ?? 0)
      : 0;
    // Si cambió la moneda del reporte entre meses, el saldo no se puede sumar.
    const moneda = g?.monto != null ? g.moneda : data.propMap[prop]?.moneda || g?.moneda || "$";
    return {
      propietario: prop,
      moneda,
      deptos: g?.deptos.length ? g.deptos : liq?.deptos.length ? liq.deptos : deptosDe(data, prop),
      monto: g?.monto ?? null,
      montoManual: g?.monto_manual ?? false,
      monedaActual: data.propMap[prop]?.moneda || moneda,
      netoActual: liq ? liq.neto : null,
      pdf: g?.pdf ?? false,
      correo: g?.correo ?? false,
      anotaciones: g?.anotaciones ?? "",
      transferencias: transf
        .filter((t) => t.propietario === prop)
        .map(({ id, monto, fecha, tipo }) => ({ id, monto, fecha, tipo })),
      saldoAnterior: pp && pp.moneda === moneda ? saldoAnterior : 0,
      mail: c?.mail ?? "",
      saludo: c?.saludo ?? "",
      etiqueta: c?.etiqueta ?? "",
    };
  });
  rows.sort((a, b) => a.propietario.localeCompare(b.propietario, "es"));
  return {
    per,
    cerradoAt: mes.cerrado_at,
    cerradoPor: mes.cerrado_por,
    rows,
    hayContactos: contactos.length > 0,
    inactivosConMovimientos: importado
      ? []
      : [...conFilas]
          .filter((p) => p && data.propMap[p] && !activos.has(p) && !guardados.has(p))
          .filter((p) => !(p in data.sharedBuildingMap))
          .sort(),
    activosSinMovimientos: importado
      ? []
      : [...activos].filter((p) => !conMov.includes(p) && !guardados.has(p)).sort(),
  };
}

/** Solo lo guardado en la base (sin leer la planilla): respuesta rápida después de cada cambio. */
export async function leerGuardado(per: string): Promise<Guardado> {
  const [mes, pagos, transf, contactos] = await Promise.all([
    getMes(per),
    listPagos(per),
    listTransferencias(per),
    listContactos(),
  ]);
  return {
    cerradoAt: mes.cerrado_at,
    cerradoPor: mes.cerrado_por,
    pagos: pagos.map((p) => ({
      propietario: p.propietario,
      monto: p.monto,
      montoManual: p.monto_manual,
      pdf: p.pdf,
      correo: p.correo,
      anotaciones: p.anotaciones,
      transferencias: transf
        .filter((t) => t.propietario === p.propietario)
        .map(({ id, monto, fecha, tipo }) => ({ id, monto, fecha, tipo })),
    })),
    contactos,
  };
}
