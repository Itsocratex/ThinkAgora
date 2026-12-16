import styles from "./SesionCarga.module.css";
// La sesión quedó en ERROR (preparación o fallo interno): se muestra el mensaje del backend (#69, #70)
export function SesionErrorPreparacion({ message }: { message: string }) {
  return (
    <section className={styles.carga} role="alert">
      <h1 className={styles.title}>{message}</h1>
    </section>
  );
}