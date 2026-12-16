import { SelectableCard } from "@/components/ui/Card";
import styles from "./OptionCard.module.css";

type OptionCardProps = {
  letter: string;
  text: string;
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
  submitted?: boolean; // la opción enviada (CA-05.2)
  incorrect?: boolean; // enviada y equivocada: fondo terracota (Figma)
};

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

export function OptionCard({ letter, text, selected, onSelect, disabled, submitted, incorrect }: OptionCardProps) {
  return (
    <SelectableCard
      selected={selected}
      onClick={onSelect}
      disabled={disabled}
      className={cx(styles.option, incorrect && styles.incorrect)}
    >
      <span className={styles.badge}>{letter}</span>
      <span className={styles.text}>
        {text}
        {/* Texto solo para lectores de pantalla: qué opción se envió (CA-05.2) */}
        {submitted && <span className="sr-only"> (tu respuesta{incorrect ? ", incorrecta" : ", correcta"})</span>}
      </span>
    </SelectableCard>
  );
}