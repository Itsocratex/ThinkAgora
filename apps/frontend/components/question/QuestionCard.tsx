import { InfoIcon, SocratesAvatar } from "@/components/icons";
import styles from "./QuestionCard.module.css";

type QuestionCardProps = {
  tutorLabel: string;
  current: number;
  total: number;
  statement: string;
  hint?: string; // instrucción fija de la fase; no viene de la API
};

export function QuestionCard({ tutorLabel, current, total, statement, hint }: QuestionCardProps) {
  return (
    <article className={styles.card}>
      <div className={styles.header}>
        <div className={styles.tutor}>
          <SocratesAvatar />
          <span className={styles.tutorLabel}>{tutorLabel}</span>
        </div>
        <div className={styles.progress}>
          <span className={styles.counter}>Pregunta {current} de {total}</span>
          <span className={styles.dots} aria-hidden="true">
            {Array.from({ length: total }, (_, i) => (
              <span key={i} className={i < current ? `${styles.dot} ${styles.dotDone}` : styles.dot} />
            ))}
          </span>
        </div>
      </div>

      {hint && (
        <p className={styles.hint}>
          <InfoIcon className={styles.hintIcon} />
          {hint}
        </p>
      )}

      <h2 className={styles.statement}>{statement}</h2>
    </article>
  );
}