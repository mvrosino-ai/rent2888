import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { puedeVerPagos } from "@/lib/accesoPagos";
import { informePdf } from "@/lib/pdf";

export const runtime = "nodejs";
export const maxDuration = 180;

/** PDF del informe de un propietario: /api/admin/pdf?prop=...&per=12/2026 (solo quien ve Pagos). */
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!puedeVerPagos(session?.user))
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const prop = req.nextUrl.searchParams.get("prop") ?? "";
  const per = req.nextUrl.searchParams.get("per") ?? "";
  if (!prop || !/^\d{1,2}\/\d{4}$/.test(per))
    return NextResponse.json({ error: "Faltan datos" }, { status: 400 });
  try {
    const pdf = await informePdf(req, prop, per);
    return new NextResponse(Buffer.from(pdf), {
      headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store" },
    });
  } catch (e) {
    console.error("PDF", prop, per, e);
    return NextResponse.json({ error: "No se pudo generar el PDF" }, { status: 500 });
  }
}
