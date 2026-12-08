import { SelectableCard } from "@/components/ui/Card";
import styles from "./OptionCard.module.css";

type OptionCardProps = {
  letter: string;
  text: string;
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
};

export function OptionCard({ letter, text, selected, onSelect, disabled }: OptionCardProps) {
  return (
    <SelectableCard
      selected={selected}
      onClick={onSelect}
      disabled={disabled}
      className={styles.option}
    >
      <span className={styles.badge}>{letter}</span>
      <span className={styles.text}>{text}</span>
    </SelectableCard>
  );
}