import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { puedeVerPagos } from "@/lib/accesoPagos";
import { Topbar } from "@/components/Topbar";
import { getSheetData } from "@/lib/sheetData";
import { getCommissionPct } from "@/lib/db";
import { getPeriodos } from "@/lib/liquidacion";
import { mesLabel, sp } from "@/lib/format";
import { periodoALiquidar } from "@/lib/pagos";
import { listPeriodosPagos } from "@/lib/pagosDb";
import { armarPagos } from "@/lib/pagosServer";
import { PagosClient } from "./PagosClient";

export const dynamic = "force-dynamic";

export default async function PagosPage({
  searchParams,
}: {
  searchParams: Promise<{ per?: string }>;
}) {
  const session = await auth();
  if (!puedeVerPagos(session?.user)) redirect("/admin");
  const { per: pedido } = await searchParams;
  let content: React.ReactNode;
  try {
    const [data, comPct, guardados] = await Promise.all([
      getSheetData(),
      getCommissionPct(),
      listPeriodosPagos(),
    ]);
    const actual = periodoALiquidar();
    const periodos = [...new Set([...getPeriodos(data), ...guardados, actual])].sort(sp).reverse();
    const per = pedido && periodos.includes(pedido) ? pedido : actual;
    content = (
      <PagosClient
        key={per}
        data={await armarPagos(data, comPct, per)}
        periodos={periodos.map((p) => ({ value: p, label: mesLabel(p) }))}
      />
    );
  } catch (e) {
    content = (
      <main className="text-center py-16 text-[13px] text-ink2">
        <div className="font-semibold text-ink mb-1">Error al cargar</div>
        {e instanceof Error ? e.message : "No se pudieron leer los datos"}
      </main>
    );
  }
  return (
    <>
      <Topbar />
      {content}
    </>
  );
}
