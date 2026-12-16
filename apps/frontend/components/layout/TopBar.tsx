import { Breadcrumbs, type Crumb } from "@/components/ui/Breadcrumbs";
import styles from "./TopBar.module.css";

type TopBarProps = {
  crumbs: Crumb[];
  userName: string;
  userInitials: string;
};

export function TopBar({ crumbs, userName, userInitials }: TopBarProps) {
  return (
    <>
      <Breadcrumbs items={crumbs} />
      <div className={styles.profile}>
        <span className={styles.avatar} aria-hidden="true">{userInitials}</span>
        <span className={styles.name}>{userName}</span>
      </div>
    </>
  );
}