import Link from "next/link";
import styles from "./Breadcrumbs.module.css";

export type Crumb = { label: string; href?: string };

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Migas de pan">
      <ol className={styles.list}>
        {items.map((item, i) => {
          const isLast = i === items.length - 1;
          return (
            <li key={`${i}-${item.label}`} className={styles.item}>
              {isLast ? (
                <span aria-current="page" className={styles.current}>{item.label}</span>
              ) : item.href ? (
                <Link href={item.href} className={styles.link}>{item.label}</Link>
              ) : (
                <span className={styles.text}>{item.label}</span>
              )}
              {!isLast && <span aria-hidden="true" className={styles.separator}>›</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}