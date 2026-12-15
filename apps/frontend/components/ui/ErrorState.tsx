import { Button } from "@/components/ui/Button";
import styles from "./ErrorState.module.css";

type ErrorStateProps = {
  title: string;
  message?: string;
  onRetry?: () => void;
  pagina?: boolean; 
};

// Error con reintento (#70). role="alert" lo anuncia a lectores de pantalla
export function ErrorState({ title, message, onRetry, pagina }: ErrorStateProps) {
  return (
    <section className={`${styles.error} ${pagina ? styles.pagina : ""}`} role="alert">
      <h1 className={styles.title}>{title}</h1>
      {message && <p className={styles.message}>{message}</p>}
      {onRetry && <Button onClick={onRetry}>Reintentar</Button>}
    </section>
  );
}