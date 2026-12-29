/**
 * Public storefront shell. The interactive catalog uses the Ecommerce SearchService projection.
 * PalCommerce contributes the visual language; its points and game-fulfilment model stay separate.
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { homeCopy, isLanguage, LANGUAGES } from "@/home/copy";
import { SiteFooter } from "@/home/SiteFooter";
import { SiteHeader } from "@/home/SiteHeader";
import { StorefrontCatalog } from "@/home/StorefrontCatalog";
import { homeUrl } from "@/home/site";
import "@/home/home.css";
import styles from "@/home/storefront-catalog.module.css";

export const dynamic = "force-static";

type PageParams = { lang: string };

export function generateStaticParams() {
  return LANGUAGES.map((lang) => ({ lang }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<PageParams>;
}): Promise<Metadata> {
  const { lang } = await params;
  const copy = homeCopy[isLanguage(lang) ? lang : "zh"];
  const current = isLanguage(lang) ? lang : "zh";
  return {
    title: { absolute: copy.title },
    description: copy.description,
    keywords: copy.keywords,
    // application-name 是站点名而不是页面标题：标题带了 slogan，这里只要品牌
    applicationName: copy.brand,
    // Lighthouse SEO 要求 canonical / hreflang 是绝对 URL;域名来源见 src/home/site.ts
    alternates: {
      canonical: homeUrl(current),
      languages: {
        "zh-CN": homeUrl("zh"),
        en: homeUrl("en"),
        "x-default": homeUrl("zh"),
      },
    },
  };
}

export default async function HomePage({ params }: { params: Promise<PageParams> }) {
  const { lang } = await params;
  if (!isLanguage(lang)) notFound();
  const copy = homeCopy[lang];
  return (
    <>
      <div className={`lantern-page ${styles.page}`}>
        <SiteHeader lang={lang} copy={copy} showSearch={false} />
        <main className="container">
          <StorefrontCatalog lang={lang} />
        </main>
        <SiteFooter copy={copy} />
      </div>
    </>
  );
}
