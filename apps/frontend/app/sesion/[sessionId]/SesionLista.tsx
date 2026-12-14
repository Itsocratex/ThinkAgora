import { CheckCircleIcon } from "@/components/icons";
import styles from "./SesionCarga.module.css";

// La sesión terminó de prepararse y espera que el estudiante la comience (#69)
export function SesionLista() {
  return (
    <section className={styles.carga} aria-live="polite">
      <h1 className={styles.title}>Tu sesión está lista</h1>
      <CheckCircleIcon className={styles.icon} />
    </section>
  );
}