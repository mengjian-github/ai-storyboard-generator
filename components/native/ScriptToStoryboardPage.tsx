import type { NativeRouteProps as PageProps } from "./registry";
import { HeroTool, Closing, inline } from "@/components/Layout";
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
        <Closing id="back" title={t.backToTool} line={inline(content.heroText)} action={<a className="ss-primary ss-closing-link" href="#workspace">{t.create}</a>} />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
