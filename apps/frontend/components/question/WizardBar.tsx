import styles from "./WizardBar.module.css";

type WizardBarProps = {
  steps: string[];
  current: number; // índice de la etapa activa (0 = primera)
};

export function WizardBar({ steps, current }: WizardBarProps) {
  return (
    <nav className={styles.bar} aria-label="Etapas de la sesión">
      <ol className={styles.list}>
        {steps.map((label, i) => (
          <li
            key={label}
            className={i === current ? `${styles.step} ${styles.active}` : styles.step}
            aria-current={i === current ? "step" : undefined}
          >
            <span className={styles.circle}>{i + 1}</span>
            <span className={styles.label}>{label}</span>
          </li>
        ))}
      </ol>
    </nav>
  );
}