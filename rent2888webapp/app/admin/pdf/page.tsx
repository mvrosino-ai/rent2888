// Informe solo, sin menú ni filtros: es lo que se convierte en PDF.
// La fuente extra cubre huéspedes con nombres en chino o ruso.
import "@fontsource/noto-sans-sc/400.css";
import { getCommissionPct } from "@/lib/db";
import { computeLiquidacion } from "@/lib/liquidacion";
import { getSheetData } from "@/lib/sheetData";
import { LiquidacionReport } from "@/components/LiquidacionReport";

export const dynamic = "force-dynamic";

export default async function PdfPage({
  searchParams,
}: {
  searchParams: Promise<{ prop?: string; per?: string }>;
}) {
  const { prop = "", per = "" } = await searchParams;
  const [data, comPct] = await Promise.all([getSheetData(), getCommissionPct()]);
  if (!data.propMap[prop] || !/^\d{1,2}\/\d{4}$/.test(per)) return <p>No encontrado</p>;
  return (
    <main className="max-w-[900px] mx-auto p-7 r2-pdf">
      <LiquidacionReport liq={computeLiquidacion(data, prop, per, comPct)} chartVersion={1} />
    </main>
  );
}
