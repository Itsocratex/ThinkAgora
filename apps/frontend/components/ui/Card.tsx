import type { ButtonHTMLAttributes, HTMLAttributes } from "react";
import styles from "./Card.module.css";

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx(styles.card, className)} {...rest} />;
}

type SelectableCardProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  selected?: boolean;
};

export function SelectableCard({
  selected = false,
  className,
  type = "button",
  ...rest
}: SelectableCardProps) {
  return (
    <button
      type={type}
      aria-pressed={selected}
      className={cx(styles.card, styles.selectable, selected && styles.selected, className)}
      {...rest}
    />
  );
}