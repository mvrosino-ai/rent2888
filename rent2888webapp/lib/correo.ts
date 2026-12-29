import "server-only";
import nodemailer from "nodemailer";
import { FIRMA_PNG } from "./firma";
import { buildMailBody, buildMailHtml, type MailResult } from "./mailTypes";

/** Gmail de Rent (consultas.rent2888) con contraseña de aplicación, cargados en Vercel. */
export function correoConfigurado(): boolean {
  return !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
}

const IMAGENES = [
  ["instagram", "instagram"],
  ["whatsapp", "whatsapp"],
  ["logo", "logo"],
] as const;

/** Firma igual a la de Gmail de Rent 2888. */
const firmaHtml = `
<div style="font-family:Arial,sans-serif;color:#222">
  <p style="margin:16px 0;font-family:'Arial Black',Arial,sans-serif;font-weight:900;font-size:13px">Rent 2888</p>
  <p style="margin:16px 0;font-family:'Arial Black',Arial,sans-serif;font-weight:900;font-size:13px"><a href="https://www.rent2888.com.ar" style="color:#1155cc">www.rent2888.com.ar</a></p>
  <p style="margin:16px 0;font-size:18px"><img src="cid:instagram@rent2888" width="17" height="17" alt="Instagram" style="vertical-align:middle">&nbsp; Rent2888</p>
  <p style="margin:12px 0;font-size:13px"><img src="cid:whatsapp@rent2888" width="17" height="18" alt="WhatsApp" style="vertical-align:middle"> <a href="https://wa.me/5491136244106" style="color:#1155cc">+54 9 11 3624 4106</a></p>
  <p style="margin:12px 0;font-size:13px"><img src="cid:whatsapp@rent2888" width="17" height="18" alt="WhatsApp" style="vertical-align:middle"> <a href="https://wa.me/5491122469063" style="color:#1155cc">+54 9 11 2246 9063</a></p>
  <p style="margin:16px 0"><img src="cid:logo@rent2888" width="96" height="54" alt="Rent 2888"></p>
</div>`;

const firmaTexto =
  "Rent 2888\nwww.rent2888.com.ar\nInstagram: Rent2888\nWhatsApp: +54 9 11 3624 4106\nWhatsApp: +54 9 11 2246 9063";

/** Separa "a@x.com, b@y.com" y valida. */
export function destinatarios(s: string): string[] | null {
  const ds = s.split(/[,;\s]+/).filter(Boolean);
  return ds.length && ds.every((d) => /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>".]+$/.test(d)) ? ds : null;
}

export async function enviarLiquidacion(
  m: MailResult,
  para: string[],
  opts: { asunto: string; adjunto?: { nombre: string; pdf: Uint8Array } }
): Promise<void> {
  const user = process.env.GMAIL_USER!;
  const auth = { user, pass: process.env.GMAIL_APP_PASSWORD!.replace(/\s/g, "") };
  const transporte = process.env.SMTP_PRUEBA_PUERTO
    ? nodemailer.createTransport({ host: "127.0.0.1", port: Number(process.env.SMTP_PRUEBA_PUERTO), secure: false, ignoreTLS: true, auth })
    : nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth });
  await transporte.sendMail({
    from: { name: "Rent 2888", address: user },
    to: para,
    subject: opts.asunto,
    html: buildMailHtml(m) + firmaHtml,
    text: `${buildMailBody(m)}\n\n${firmaTexto}`,
    attachments: [
      ...IMAGENES.map(([k, cid]) => ({
        filename: `${k}.png`,
        content: Buffer.from(FIRMA_PNG[k], "base64"),
        contentType: "image/png",
        cid: `${cid}@rent2888`,
        contentDisposition: "inline" as const,
      })),
      ...(opts.adjunto
        ? [{ filename: opts.adjunto.nombre, content: Buffer.from(opts.adjunto.pdf), contentType: "application/pdf" }]
        : []),
    ],
  });
}
