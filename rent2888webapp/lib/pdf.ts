import "server-only";
import chromium from "@sparticuz/chromium";
import type { NextRequest } from "next/server";
import { mesLabel } from "./format";
import puppeteer, { type Browser } from "puppeteer-core";

let navegador: Promise<Browser> | null = null;

async function abrir(): Promise<Browser> {
  const local = process.env.CHROMIUM_PATH;
  const b = await puppeteer.launch(
    local
      ? { executablePath: local, args: ["--no-sandbox"], headless: true }
      : {
          executablePath: await chromium.executablePath(),
          args: await puppeteer.defaultArgs({ args: chromium.args, headless: "shell" }),
          headless: "shell",
        }
  );
  b.on("disconnected", () => (navegador = null));
  return b;
}

/** Imprime una página propia igual que "Guardar como PDF" en Chrome, con la sesión de quien la pide. */
async function imprimir(
  url: string,
  titulo: string,
  cookies: { name: string; value: string }[]
): Promise<Uint8Array> {
  navegador ??= abrir().catch((e) => {
    navegador = null;
    throw e;
  });
  const u = new URL(url);
  const ctx = await (await navegador).createBrowserContext();
  try {
    await ctx.setCookie(
      ...cookies.map((c) => ({
        ...c,
        domain: u.hostname,
        path: "/",
        secure: u.protocol === "https:",
        httpOnly: true,
      }))
    );
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: "load", timeout: 90_000 });
    // El informe llega oculto detrás de "Leyendo la planilla…": esperar a que se
    // VEA y sea el pedido. Si no (login, error), falla en vez de guardar otra cosa.
    await page.waitForFunction(
      (t: string) => {
        const el = document.querySelector<HTMLElement>("[data-pdf-filename]");
        return (
          !!el &&
          el.dataset.pdfFilename === t &&
          el.offsetHeight > 300 &&
          !document.querySelector("[aria-busy=true]")
        );
      },
      { timeout: 60_000 },
      titulo
    );
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    return await page.pdf({ format: "A4", preferCSSPageSize: false });
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

/** PDF del informe de un propietario, con la sesión de quien hace el pedido. */
export async function informePdf(req: NextRequest, prop: string, per: string): Promise<Uint8Array> {
  const url = new URL("/admin/pdf", req.nextUrl.origin);
  url.searchParams.set("prop", prop);
  url.searchParams.set("per", per);
  const cookies = req.cookies
    .getAll()
    .filter((c) => c.name.includes("session-token"))
    .map(({ name, value }) => ({ name, value }));
  return imprimir(url.toString(), `${mesLabel(per)} - ${prop}`, cookies);
}
