"use client";

import { zipSync } from "fflate";
import { useState } from "react";
import { fmt, mesLabel } from "@/lib/format";
import type { Guardado, PagoRow } from "@/lib/pagos";
import { marcarPdfsAction } from "./actions";

/** Nombre igual al que usa Mery en Drive: "Octubre 2026 - Cabildo.pdf". */
const archivo = (per: string, prop: string) =>
  `${mesLabel(per)} - ${prop.trim().replace(/[\\/:*?"<>|]/g, "-")}.pdf`;

export function DescargarPdfs({
  per,
  rows,
  cerrado,
  disabled,
  className,
  onGuardado,
  onAviso,
  onError,
}: {
  per: string;
  rows: PagoRow[];
  cerrado: boolean;
  disabled: boolean;
  className: string;
  onGuardado: (g: Guardado) => void;
  onAviso: (s: string) => void;
  onError: (s: string) => void;
}) {
  const [hechos, setHechos] = useState<number | null>(null);
  const lista = rows.filter((r) => r.netoActual != null);

  const bajar = async () => {
    setHechos(0);
    const zip: Record<string, Uint8Array> = {};
    const ok: string[] = [];
    const fallaron: string[] = [];
    const cola = [...lista];
    const uno = async (r: PagoRow) => {
      for (let intento = 0; intento < 2; intento++) {
        try {
          const res = await fetch(
            `/api/admin/pdf?${new URLSearchParams({ prop: r.propietario, per })}`
          );
          if (!res.ok || !res.headers.get("content-type")?.includes("pdf")) continue;
          const carpeta = r.monedaActual === "u$" ? "Dólares" : "Pesos";
          zip[`${mesLabel(per)}/${carpeta}/${archivo(per, r.propietario)}`] = new Uint8Array(
            await res.arrayBuffer()
          );
          ok.push(r.propietario);
          return;
        } catch {
          // reintenta una vez
        }
      }
      fallaron.push(r.propietario);
    };
    const trabajador = async () => {
      for (let r = cola.shift(); r; r = cola.shift()) {
        await uno(r);
        setHechos((n) => (n ?? 0) + 1);
      }
    };
    try {
      // El primero va solo: deja la planilla y el navegador listos para el resto.
      const primero = cola.shift();
      if (primero) {
        await uno(primero);
        setHechos(1);
      }
      await Promise.all([trabajador(), trabajador(), trabajador()]);
      if (ok.length) {
        const blob = new Blob([zipSync(zip, { level: 0 }) as Uint8Array<ArrayBuffer>], { type: "application/zip" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${mesLabel(per)}.zip`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
        const m = await marcarPdfsAction(per, ok);
        if (m.ok) onGuardado(m.guardado);
        else onError(m.error);
      }
      const distintos = lista.filter((r) => r.monto != null && r.monto !== r.netoActual);
      onAviso(
        `Se descargaron ${ok.length} PDF en ${mesLabel(per)}.zip.` +
          (distintos.length
            ? ` Ojo, el PDF muestra otro monto que el guardado en: ${distintos
                .map((r) => `${r.propietario} (PDF ${fmt(r.netoActual, r.monedaActual)}, guardado ${fmt(r.monto, r.moneda)})`)
                .join("; ")}.`
            : "")
      );
      if (fallaron.length) onError(`No se pudo generar el PDF de: ${fallaron.join(", ")}. Probá de nuevo.`);
    } catch {
      onError("Se cortó la descarga. Probá de nuevo.");
    } finally {
      setHechos(null);
    }
  };

  return (
    <button
      className={className}
      disabled={disabled || hechos != null || !cerrado || lista.length === 0}
      onClick={bajar}
      title={cerrado ? "Baja un zip con el informe de cada propietario" : "Se habilita al cerrar el mes"}
    >
      {hechos != null ? `Armando PDF ${hechos} de ${lista.length}…` : "Descargar PDF del mes"}
    </button>
  );
}
