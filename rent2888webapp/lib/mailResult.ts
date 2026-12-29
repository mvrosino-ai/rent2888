import "server-only";
import type { DbMail } from "./db";
import { MESES } from "./format";
import type { MailResult } from "./mailTypes";

export const DEFAULT_COMENTARIO = "Sin arreglos ni compras adicionales durante este período.";

function mesNombreOf(per: string): string {
  const idx = Number(per.split("/")[0]);
  return MESES[idx] || "";
}

export function toResult(m: DbMail): MailResult {
  const hasNov =
    m.compras.length + m.arreglos.length > 0 ||
    m.comentarios.some((c) => c.trim() && c !== DEFAULT_COMENTARIO);
  return {
    id: m.id,
    periodo: m.periodo,
    propietario: m.propietario,
    mail: m.mail,
    asunto: m.asunto,
    nombre: m.nombre,
    moneda: m.moneda,
    deptos: m.deptos,
    mesNombre: mesNombreOf(m.periodo),
    compras: m.compras,
    arreglos: m.arreglos,
    comentarios: m.comentarios,
    notaLibre: m.nota_libre || "",
    especial: m.especial,
    edited: m.edited,
    sent: m.sent,
    sentAt: m.sent_at,
    hasNov: m.especial ? true : hasNov,
    matched: m.matched,
  };
}
