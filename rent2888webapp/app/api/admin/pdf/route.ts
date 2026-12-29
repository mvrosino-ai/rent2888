import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { mesLabel } from "@/lib/format";
import { imprimir } from "@/lib/pdf";

export const runtime = "nodejs";
export const maxDuration = 180;

/** PDF del informe de un propietario: /api/admin/pdf?prop=...&per=12/2026 (solo admin). */
export async function GET(req: NextRequest) {
  const session = await auth();
  if (session?.user?.role !== "ADMIN")
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const prop = req.nextUrl.searchParams.get("prop") ?? "";
  const per = req.nextUrl.searchParams.get("per") ?? "";
  if (!prop || !/^\d{1,2}\/\d{4}$/.test(per))
    return NextResponse.json({ error: "Faltan datos" }, { status: 400 });
  try {
    const url = new URL("/admin/pdf", req.nextUrl.origin);
    url.searchParams.set("prop", prop);
    url.searchParams.set("per", per);
    const cookies = req.cookies
      .getAll()
      .filter((c) => c.name.includes("session-token"))
      .map(({ name, value }) => ({ name, value }));
    const pdf = await imprimir(url.toString(), `${mesLabel(per)} - ${prop}`, cookies);
    return new NextResponse(Buffer.from(pdf), {
      headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store" },
    });
  } catch (e) {
    console.error("PDF", prop, per, e);
    return NextResponse.json({ error: "No se pudo generar el PDF" }, { status: 500 });
  }
}
