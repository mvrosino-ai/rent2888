/** @type {import('next').NextConfig} */
const nextConfig = {
  // El navegador que arma los PDF (app/api/admin/pdf) va como archivo aparte.
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  outputFileTracingIncludes: {
    // Ruta real de pnpm: por el acceso directo (symlink) Vercel rechaza el paquete.
    "/api/admin/pdf": [
      "./node_modules/.pnpm/@sparticuz+chromium@*/node_modules/@sparticuz/chromium/bin/**",
    ],
  },
};

export default nextConfig;
