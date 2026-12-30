import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLanguage, LANGUAGES } from "@/home/copy";
import { GameCatalog } from "@/home/GameCatalog";
import { homeUrl } from "@/home/site";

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
  if (!isLanguage(lang)) notFound();
  return {
    title: { absolute: lang === "en" ? "PalCommerce · Game Catalog" : "PalCommerce · 游戏商城" },
    applicationName: "PalCommerce",
    description:
      lang === "en"
        ? "Browse the published shop catalog and game reference library."
        : "浏览本店已发布的商品与游戏资料库。",
    robots: { index: false, follow: false },
    alternates: {
      canonical: homeUrl(lang),
      languages: { "zh-CN": homeUrl("zh"), en: homeUrl("en"), "x-default": homeUrl("zh") },
    },
  };
}

export default async function HomePage({ params }: { params: Promise<PageParams> }) {
  const { lang } = await params;
  if (!isLanguage(lang)) notFound();
  return <GameCatalog lang={lang} />;
}
