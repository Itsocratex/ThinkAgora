import type { ReactNode } from "react";
import styles from "./AppShell.module.css";

type AppShellProps = {
  sidebar: ReactNode;
  topBar: ReactNode;
  actions?: ReactNode;
  fullBleed?: boolean;
  children: ReactNode;
};

export function AppShell({ sidebar, topBar, actions, fullBleed, children }: AppShellProps) {
  return (
    <div className={styles.shell}>
      <aside className={styles.sidebar}>{sidebar}</aside>
      <div className={styles.main}>
        <header className={styles.topBar}>{topBar}</header>
        <main className={fullBleed ? `${styles.content} ${styles.fullBleed}` : styles.content}>{children}</main>
        {actions && <footer className={styles.actions}>{actions}</footer>}
      </div>
    </div>
  );
}