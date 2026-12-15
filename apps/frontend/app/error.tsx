"use client";

import { ErrorState } from "@/components/ui/ErrorState";

// Red de seguridad de Next: cualquier error no controlado de una pantalla cae aquí (#70)
export default function Error({ retry }: { error: unknown; retry: () => void }) {
  return (
    <ErrorState pagina title="Algo salió mal" message="No pudimos mostrar esta pantalla." onRetry={() => retry()} />
  );
}