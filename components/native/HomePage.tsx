import { MeasurementChoice } from "@/components/site/MeasurementChoice";
import type { NativeRouteProps as PageProps } from "./registry";
import { HeroTool, Closing, inline, Section } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { PageSections } from "@/components/site/PageSections";
import { StoryboardWorkspace } from "@/components/StoryboardWorkspace";
import { uiStringsFor } from "@/lib/ui-strings";

import { SAMPLE_LANTERN, parseScript } from "@/lib/storyboard";

export default function HomePage({ route, content, config }: PageProps) {
  const t = uiStringsFor(config.language);
  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <HeroTool id="workspace" title={content.h1}>
          <StoryboardWorkspace mode="home" t={t} toolId="board" />
        </HeroTool>
        <div className="ss-container"><MeasurementChoice /></div>
        <Section title="Check the sample shot by shot">
          <figure data-shipsite-proof="sample">
            <figcaption>Run this script above with the default settings. Compare each card’s framing and action with the original lines.</figcaption>
            <p style={{whiteSpace: "pre-line"}}>{SAMPLE_LANTERN}</p>
            <div className="ss-scroll"><table>
              <thead><tr><th>Shot</th><th>Camera</th><th>Action or dialogue</th></tr></thead>
              <tbody>{parseScript(SAMPLE_LANTERN, "board").map((shot, i) => <tr key={i}>
                <th scope="row">{i+1}</th><td>{shot.camera}</td><td>{[shot.action, shot.dialogue].filter(Boolean).join(" · ") || shot.scene}</td>
              </tr>)}</tbody>
            </table></div>
          </figure>
        </Section>
        <PageSections compact content={content} faqTitle={t.faq} />
        <Closing id="back" title={t.backToTool} line={inline(content.heroText)} action={<a className="ss-primary ss-closing-link" href="#workspace">{t.create}</a>} />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
