import { auth } from "@/lib/auth";
import { puedeVerPagos } from "@/lib/accesoPagos";
import { correoConfigurado } from "@/lib/correo";
import { Topbar } from "@/components/Topbar";
import { listPeriodosMails } from "@/lib/db";
import { mesLabel, sp } from "@/lib/format";
import { periodoALiquidar } from "@/lib/pagos";
import { MailsClient } from "./MailsClient";
import { loadMailsAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function MailsPage({
  searchParams,
}: {
  searchParams: Promise<{ per?: string }>;
}) {
  const { per } = await searchParams;
  // Carga inicial de los mails ya guardados del mes en curso (sin llamar a la IA).
  const initial = await loadMailsAction(per);
  const guardados = await listPeriodosMails().catch(() => [] as string[]);
  const actual = initial.ok ? initial.per : (per ?? periodoALiquidar());
  const periodos = [...new Set([...guardados, periodoALiquidar(), actual])]
    .filter((p) => /^\d{1,2}\/\d{4}$/.test(p))
    .sort(sp)
    .reverse()
    .map((p) => ({ value: p, label: mesLabel(p) }));
  const session = await auth();
  const envio = puedeVerPagos(session?.user) ? { conectado: correoConfigurado() } : null;
  return (
    <>
      <Topbar />
      <MailsClient key={actual} initial={initial} envio={envio} per={actual} periodos={periodos} />
    </>
  );
}
