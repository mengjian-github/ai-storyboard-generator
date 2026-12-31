import type { NativeRouteProps as PageProps } from "./registry";
import Link from "next/link";
import { Closing, HeroTool, Section, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { PageSections } from "@/components/site/PageSections";
import { ShotListWorkspace } from "@/components/ShotListWorkspace";
import { ScriptBreakdownExample } from "@/components/ScriptBreakdownExample";
import { UnheadedBreakdownExample } from "@/components/UnheadedBreakdownExample";
import { uiStringsFor } from "@/lib/ui-strings";

// The closing line of this page names its own tool, not the storyboard one the
// other tool pages return to.
const BACK_TITLE = "Back to the shot list";

export default function ScriptToShotListPage({ content, config }: PageProps) {
  const t = uiStringsFor(config.language);
  const primary = content.ctas?.find((cta) => cta.primary) ?? content.ctas?.[0];
  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <HeroTool id="workspace" title={<span className="text-display">{content.h1}</span>}>
          <ShotListWorkspace toolId="shotlist" />
        </HeroTool>
        <PageSections
          content={content}
          faqTitle={t.faq}
          sectionExtras={{
            "sample-headed-script": <ScriptBreakdownExample />,
            "sample-unheaded-script": <UnheadedBreakdownExample />,
          }}
        />
        <Section className="ss-related-pages" title="Related page">
          <p>
            Want drawn panels rather than the written list? <Link href="/script-to-storyboard/">Turn the same script into a storyboard</Link>, or <Link href="/storyboard-maker/">start a blank board in the storyboard maker</Link>. If you need drawn panels from the same text, try <Link href="/script-to-storyboard/">script to storyboard ai</Link>.
          </p>
        </Section>
        <Closing id="back" title={BACK_TITLE} line={inline(content.heroText)} action={<a className="ss-primary ss-closing-link" href="#workspace">{primary?.label ?? "Create the shot list"}</a>} />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
