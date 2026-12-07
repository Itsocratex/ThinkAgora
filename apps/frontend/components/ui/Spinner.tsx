import styles from "./Spinner.module.css";

type SpinnerProps = {
  size?: number;
  label?: string;
};

export function Spinner({ size = 28, label = "Cargando" }: SpinnerProps) {
  return (
    <span role="status" className={styles.wrapper}>
      <span className={styles.ring} style={{ width: size, height: size }} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}