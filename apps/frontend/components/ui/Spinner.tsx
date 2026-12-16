import styles from "./Spinner.module.css";

type SpinnerProps = { size?: number; label?: string };

export function Spinner({ size = 40, label = "Cargando" }: SpinnerProps) {
  return (
    <span role="status" className={styles.wrapper}>
      <svg className={styles.ring} width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
        <path
          d="M36 20C36 28.8366 28.8366 36 20 36C11.1634 36 4 28.8366 4 20C4 11.1634 11.1634 4 20 4C28.8366 4 36 11.1634 36 20Z"
          stroke="currentColor" strokeOpacity="0.2" strokeWidth="4"
        />
        <path
          d="M20 4C24.2435 4 28.3131 5.68571 31.3137 8.68629C34.3143 11.6869 36 15.7565 36 20"
          stroke="currentColor" strokeWidth="4" strokeLinecap="round"
        />
      </svg>
      <span className="sr-only">{label}</span>
    </span>
  );
}