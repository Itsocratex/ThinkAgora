import { BookIcon } from "@/components/icons";
import type { Scenario } from "@/lib/api";
import styles from "./SesionEscenario.module.css";

// Presentación del escenario antes de las preguntas (#68)
export function SesionEscenario({ scenario }: { scenario: Scenario }) {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <span className={styles.headerIcon} aria-hidden="true">
          <BookIcon width={22} height={28} />
        </span>
        <h1 className={styles.title}>Escenario: {scenario.title}</h1>
      </header>

      <article className={styles.scenario} aria-labelledby="escenario-lead">
        <h2 id="escenario-lead" className={styles.lead}>Imagina que...</h2>
        <p className={styles.text}>{scenario.description}</p>
      </article>
    </div>
  );
}