import styles from "./TopicCard.module.css";

type TopicCardProps = {
  name: string;
  description?: string;
  selected: boolean;
  onSelect: () => void;
};

export function TopicCard({ name, description, selected, onSelect }: TopicCardProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={selected ? `${styles.card} ${styles.selected}` : styles.card}
    >
      <span className={styles.name}>{name}</span>
      {description && <span className={styles.description}>{description}</span>}
    </button>
  );
}