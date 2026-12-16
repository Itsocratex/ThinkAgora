import { defineConfig } from '@playwright/test';

// Una carpeta de evidencias por corrida.
process.env.CORRIDA ??= new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

// Sin BASE_URL se levanta el front local con datos simulados.
const entorno = process.env.BASE_URL;

export default defineConfig({
  testDir: './tests',
  outputDir: './resultados',
  timeout: entorno ? 300_000 : 60_000,
  expect: { timeout: 10_000 },
  retries: 0,
  workers: 1,
  reporter: [['list'], ['html', { outputFolder: 'informe', open: 'never' }], ['junit', { outputFile: 'resultados/junit.xml' }], ['./reporte-evidencias.ts']],
  metadata: {
    origen: entorno ? `Entorno ${entorno}` : 'Datos simulados: no es resultado del producto',
    despliegue: process.env.DESPLIEGUE ?? 'sin indicar',
  },
  use: {
    baseURL: entorno ?? 'http://localhost:3000',
    viewport: { width: 1440, height: 900 },
    // Las trazas de las sesiones compartidas se graban en recorrido.spec.ts.
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  webServer: entorno
    ? undefined
    : {
        command: 'npm --prefix ../apps/frontend run dev',
        url: 'http://localhost:3000',
        // Forzado: la app ya está integrada con el backend y aquí no debe gastar APIs.
        env: { NEXT_PUBLIC_USE_MOCKS: 'true' },
        reuseExistingServer: true,
        timeout: 120_000,
      },
});
