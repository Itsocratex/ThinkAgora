import { BackIcon, BookIcon, ChatIcon, LogoColumnIcon } from "@/components/icons";
import Link from "next/link";
import styles from "./Sidebar.module.css";

export type SidebarTopic = { id: string; label: string; href: string };
export type SidebarSession = { id: string; label: string; href: string };

type SidebarProps = {
  notebook: string;
  notebookHref?: string;
  topics: SidebarTopic[];
  selectedTopicId?: string;
  sessions?: SidebarSession[];
  selectedSessionId?: string;
  notebooksHref?: string;
};

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

export function Sidebar({
  notebook,
  notebookHref,
  topics,
  selectedTopicId,
  sessions = [],
  selectedSessionId,
  notebooksHref = "/",
}: SidebarProps) {
  return (
    <nav aria-label="Navegación principal" className={styles.nav}>
      <Link href="/" className={styles.logo}>
        <LogoColumnIcon className={styles.logoIcon} />
        <span>ThinkAgora</span>
      </Link>

      <div className={styles.groups}>
        <Link href={notebooksHref} className={styles.heading}>
          <BackIcon />
          Todos los cuadernos
        </Link>
        <ul className={styles.list}>
          <li>
            {notebookHref ? (
              <Link href={notebookHref} className={cx(styles.item, styles.active)}>
                <BookIcon />
                {notebook}
              </Link>
            ) : (
              <span className={cx(styles.item, styles.active)}>
                <BookIcon />
                {notebook}
              </span>
            )}
          </li>
        </ul>

        <h2 id="sidebar-temas" className={styles.heading}>Temas</h2>
        <ul className={styles.list} aria-labelledby="sidebar-temas">
          {topics.map((topic) => {
            const isSelected = topic.id === selectedTopicId;
            return (
              <li key={topic.id}>
                <Link
                  href={topic.href}
                  aria-current={isSelected ? "page" : undefined}
                  className={cx(styles.item, isSelected && styles.selected)}
                >
                  {topic.label}
                </Link>
              </li>
            );
          })}
        </ul>

        {/* Solo aparece cuando hay sesiones creadas */}
        {sessions.length > 0 && (
          <>
            <h2 id="sidebar-sesiones" className={styles.heading}>Sesiones</h2>
            <ul className={styles.list} aria-labelledby="sidebar-sesiones">
              {sessions.map((session) => {
                const isSelected = session.id === selectedSessionId;
                return (
                  <li key={session.id}>
                    <Link
                      href={session.href}
                      aria-current={isSelected ? "page" : undefined}
                      className={cx(styles.item, isSelected && styles.selected)}
                    >
                      <ChatIcon className={styles.sessionIcon} />
                      {session.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </nav>
  );
}