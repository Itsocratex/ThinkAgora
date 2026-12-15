import { mensajeDeError } from "@/lib/api";
import { useCallback, useState } from "react";

export type Fallo = { title: string; message: string; retry: () => void };

// Ejecuta una acción; si falla, guarda el error con un reintento de esa misma acción (#70)
export function useFallo() {
  const [fallo, setFallo] = useState<Fallo | null>(null);

  const intentar = useCallback(async function run(title: string, accion: () => Promise<void>) {
    try {
      await accion();
    } catch (error) {
      setFallo({
        title,
        message: mensajeDeError(error),
        retry: () => {
          setFallo(null);
          run(title, accion);
        },
      });
    }
  }, []);

  return { fallo, intentar };
}