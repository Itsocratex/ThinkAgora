import styles from "./SesionCarga.module.css";

// No se pudo preparar la sesión (ERROR en GENERATE_LEARNING_PATH). Reintentar viene en la #75
export function SesionErrorPreparacion({ message }: { message: string }) {
  return (
    <section className={styles.carga} role="alert">
      <h1 className={styles.title}>{message}</h1>
    </section>
  );
}