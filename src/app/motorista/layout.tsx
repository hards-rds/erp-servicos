import styles from "./motorista.module.css";

export default function DriverLayout({ children }: { children: React.ReactNode }) {
  return <main className={styles.shell}>{children}</main>;
}
