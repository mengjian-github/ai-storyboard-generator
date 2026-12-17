import type { NativeRouteProps as PageProps } from "./registry";
import { Section, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { PageSections } from "@/components/site/PageSections";
import { uiStringsFor } from "@/lib/ui-strings";

export function PrivacyPage({ route, content, config }: PageProps) {
  const t = uiStringsFor(config.language);
  return (
    <>
      <SiteHeader config={config} />
      <main id="main" data-reading>
        <section className="ss-hero ss-legal-hero"><h1>{content.h1}</h1><p className="ss-lede">{inline(content.heroText)}</p></section>
        <PageSections content={content} faqTitle={t.faq} reading />
        <Section id="reach" title={t.contactTitle} lead={<a href="/contact/">{t.contact}</a>} />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
