import type { NativeRouteProps as PageProps } from "./registry";
import Link from "next/link";
import { HeroTool, Closing, Section, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { PageSections } from "@/components/site/PageSections";
import { StoryboardWorkspace } from "@/components/StoryboardWorkspace";
import { ScriptBreakdownExample } from "@/components/ScriptBreakdownExample";
import { TreatmentBreakdownExample } from "@/components/TreatmentBreakdownExample";
import { uiStringsFor } from "@/lib/ui-strings";

export default function ScriptToStoryboardPage({ route, content, config }: PageProps) {
  const t = uiStringsFor(config.language);
  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <HeroTool id="workspace" title={<span className="text-display">{content.h1}</span>}>
          <StoryboardWorkspace mode="script" t={t} toolId="script" />
        </HeroTool>
        <PageSections content={content} faqTitle={t.faq} sectionExtras={{ "script-example": <ScriptBreakdownExample />, "treatment-example": <TreatmentBreakdownExample /> }} />
        <Section className="ss-related-pages" title="Related page">
          <p>
            Need the written list for the crew rather than drawn panels? <Link href="/script-to-shot-list/">Turn the same script into a numbered shot list</Link> and export the rows as CSV.
          </p>
        </Section>
        <Closing id="back" title={t.backToTool} line={inline(content.heroText)} action={<a className="ss-primary ss-closing-link" href="#workspace">{t.create}</a>} />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
