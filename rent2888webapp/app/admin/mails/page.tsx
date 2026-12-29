import { Topbar } from "@/components/Topbar";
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
  return (
    <>
      <Topbar />
      <MailsClient key={per ?? ""} initial={initial} />
    </>
  );
}
