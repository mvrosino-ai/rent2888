import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePagos } from "@/lib/accesoPagos";
import { correoConfigurado, destinatarios, enviarLiquidacion } from "@/lib/correo";
import { getCommissionPct, getMailById, liberarEnvio, reservarEnvio, setMailSent } from "@/lib/db";
import { fmt, mesLabel } from "@/lib/format";
import { computeLiquidacion } from "@/lib/liquidacion";
import { toResult } from "@/lib/mailResult";
import { getMes, listPagos } from "@/lib/pagosDb";
import { informePdf } from "@/lib/pdf";
import { getSheetData } from "@/lib/sheetData";

export const runtime = "nodejs";
export const maxDuration = 180;

const cuerpo = z.object({ id: z.string().uuid(), prueba: z.boolean().default(false) });
const error = (msg: string, status = 400, cortar = false) =>
  NextResponse.json({ error: msg, cortar }, { status });

/** Envía un mail de liquidación con firma y PDF. Con prueba = true va a MAIL_PRUEBAS (o al usuario de la sesión) y no marca nada. */
export async function POST(req: NextRequest) {
  let yo: string;
  try {
    yo = (await requirePagos()).email!;
  } catch {
    return error("No autorizado", 401, true);
  }
  // Solo desde la propia app.
  const origen = req.headers.get("origin");
  if (origen && new URL(origen).host !== req.headers.get("host")) return error("No autorizado", 403, true);
  const p = cuerpo.safeParse(await req.json().catch(() => null));
  if (!p.success) return error("Pedido inválido");
  if (!correoConfigurado()) return error("Falta conectar el Gmail de Rent en Vercel.", 503, true);

  const { id, prueba } = p.data;
  const fila = await getMailById(id);
  if (!fila) return error("No encontré ese mail.", 404);
  const m = toResult(fila);
  const para = prueba ? destinatarios(process.env.MAIL_PRUEBAS || yo) : destinatarios(m.mail);
  if (!para) return error("La dirección de mail falta o está mal escrita.");
  if (!prueba && m.sent) return error("Este mail ya figura como enviado.", 409);

  let reservado = false;
  try {
    let adjunto: { nombre: string; pdf: Uint8Array } | undefined;
    if (!m.especial) {
      if (!prueba) {
        const [mes, pagos, data, comPct] = await Promise.all([
          getMes(m.periodo),
          listPagos(m.periodo),
          getSheetData(),
          getCommissionPct(),
        ]);
        if (!mes.cerrado_at)
          return error(`${mesLabel(m.periodo)} todavía está abierto. Cerralo en Pagos antes de enviar.`, 409, true);
        const pago = pagos.find((x) => x.propietario === m.propietario);
        const neto = computeLiquidacion(data, m.propietario, m.periodo, comPct).neto;
        if (!pago || pago.monto == null) return error("No tiene un monto guardado en Pagos.", 409);
        if (pago.monto !== neto)
          return error(
            `El PDF daría ${fmt(neto, data.propMap[m.propietario]?.moneda ?? "$")} y en Pagos guardaste ${fmt(pago.monto, pago.moneda)}. Revisalo antes de enviar.`,
            409
          );
      }
      adjunto = {
        nombre: `${mesLabel(m.periodo)} - ${m.propietario.replace(/[\\/:*?"<>|]/g, "-")}.pdf`,
        pdf: await informePdf(req, m.propietario, m.periodo),
      };
    }
    if (!prueba) {
      reservado = await reservarEnvio(id);
      if (!reservado) return error("Este mail ya se envió o se está enviando.", 409);
    }
    await enviarLiquidacion(m, para, { asunto: prueba ? `[PRUEBA] ${m.asunto}` : m.asunto, adjunto });
  } catch (e) {
    console.error("Envío de mail", id, e instanceof Error ? e.message : e);
    const code = (e as { code?: string }).code;
    if (code === "EAUTH") {
      if (reservado) await liberarEnvio(id);
      return error("Gmail rechazó la clave. Revisá la contraseña de aplicación en Vercel.", 502, true);
    }
    // Si se cortó en el medio no se sabe si salió: queda reservado 10 minutos.
    return error(
      reservado
        ? "Se cortó durante el envío. Fijate en Enviados de Gmail si salió antes de reintentar."
        : "No se pudo preparar el mail. Probá de nuevo.",
      502
    );
  }
  if (!prueba) {
    try {
      await setMailSent(id, true);
    } catch {
      return error("El mail salió, pero no se pudo marcar como enviado. Marcalo a mano.", 500, true);
    }
  }
  return NextResponse.json({ ok: true, para });
}
