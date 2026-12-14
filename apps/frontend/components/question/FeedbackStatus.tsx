import { LightbulbIcon } from "@/components/icons";
import styles from "./FeedbackStatus.module.css";

type FeedbackStatusProps = { correct: boolean; text: string };

// Retroalimentación tras responder (Status de Figma). role="status" la anuncia a lectores de pantalla
export function FeedbackStatus({ correct, text }: FeedbackStatusProps) {
  return (
    <div role="status" className={styles.status}>
      <LightbulbIcon className={styles.icon} />
      <p className={styles.body}>
        <strong className={styles.label}>{correct ? "Correcto" : "Incorrecto"}</strong>
        <span className={styles.text}>{text}</span>
      </p>
    </div>
  );
}