import "server-only";
import { createHash } from "node:crypto";
import { auth } from "@/lib/auth";

// Únicas cuentas que ven Pagos y pueden enviar las liquidaciones. Va la huella del
// email (sha256, en minúsculas) y no el email, porque el repositorio es público.
const CUENTAS_PAGOS = new Set(["3ffd826490d56a8d67ea9d10dd4df6637c2d42de00e689875ea1c9d1e906dec7"]);

export function puedeVerPagos(user: { role?: string; email?: string | null } | undefined): boolean {
  if (user?.role !== "ADMIN" || !user.email) return false;
  return CUENTAS_PAGOS.has(createHash("sha256").update(user.email.trim().toLowerCase()).digest("hex"));
}

export async function requirePagos() {
  const session = await auth();
  if (!puedeVerPagos(session?.user)) throw new Error("No autorizado");
  return session!.user;
}
