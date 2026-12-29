import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./detail.module.css";

export default async function DetailLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ lang: string }>;
}) {
  const { lang } = await params;
  const en = lang === "en";
  return (
    <div className={styles.page}>
      <nav aria-label={en ? "Storefront" : "商城导航"}>
        <Link href={en ? "/en" : "/zh"} prefetch={false}>
          <span aria-hidden="true">←</span> {en ? "Back to catalog" : "返回商品目录"}
        </Link>
        <span>{en ? "Lantern Market" : "灯市"}</span>
      </nav>
      {children}
    </div>
  );
}
