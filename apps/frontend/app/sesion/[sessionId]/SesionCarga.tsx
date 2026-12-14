import { Spinner } from "@/components/ui/Spinner";
import styles from "./SesionCarga.module.css";

// Pantalla de carga mientras la sesión está en PREPARING (#72)
export function SesionCarga() {
  return (
    <section className={styles.carga} aria-busy="true">
      <h1 className={styles.title}>Estamos preparando tu sesión</h1>
      <Spinner label="Preparando tu sesión" />
    </section>
  );
}