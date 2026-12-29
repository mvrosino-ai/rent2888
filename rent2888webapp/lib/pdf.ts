import "server-only";
import chromium from "@sparticuz/chromium";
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
export async function imprimir(
  url: string,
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
    // Si no está el informe (login, error), fallar en vez de guardar un PDF equivocado.
    await page.waitForSelector("[data-pdf-filename]", { timeout: 60_000 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    return await page.pdf({ format: "A4", preferCSSPageSize: false });
  } finally {
    await ctx.close().catch(() => undefined);
  }
}
