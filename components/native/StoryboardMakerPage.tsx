import type { NativeRouteProps as PageProps } from "./registry";
import Link from "next/link";
import { HeroTool, Closing, Section, Cards, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { PageSections } from "@/components/site/PageSections";
import { StoryboardWorkspace } from "@/components/StoryboardWorkspace";
import { uiStringsFor } from "@/lib/ui-strings";

import { blankShot } from "@/lib/storyboard";
import { artSvg } from "@/lib/shot-art";
import { reveal } from "@/content/storyboard-maker.json";

// A fixed sketch layer over the same scene used by the shot cards.
function frame(index: number) {
  const shot = blankShot();
  shot.camera = (["wide", "medium", "close"] as const)[index];
  const [x, y, scale, counter] = [[411, 91, .68, 228], [291, 84, 1, 234], [279, 30, 1.5, 255]][index];
  const label = index === 2 ? `<path d="M9 54H94V105H9Z M32 66H18V79H32V93H18 M40 93L49 66L58 93 M44 84H55 M66 93V66L75 81L84 66V93"/>` : "";
  const sketch = `<g stroke="#172c35" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none">
    <path transform="translate(0 ${counter})" d="M0 0H480 M0 13H480 M28 13V90 M450 13V90"/>
    <g transform="translate(${x} ${y}) scale(${scale})">
      <path d="M0 15L3 0L100 2L113 12L120 150H0L2 16Z M0 15L113 12 M101 14L104 149 M108 15L111 128L104 149 M111 128L120 150 M3 126L19 146 M5 118L14 129"/>
      ${label}
    </g>
  </g>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(artSvg(shot).replace("</svg>", sketch + "</svg>"));
}

export default function StoryboardMakerPage({ route, content, config }: PageProps) {
  const t = uiStringsFor(config.language);
  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <HeroTool id="workspace" title={content.h1}>
          <StoryboardWorkspace mode="maker" t={t} toolId="maker" />
        </HeroTool>
        <Section id="three-shot-example" title={reveal.title} className="sb-reveal">
          <p>{reveal.intro}</p>
          <Cards>
            {reveal.frames.map((item, i) => (
              <section key={item.title}>
                <h3>{item.title}</h3>
                <img src={frame(i)} alt={item.alt} />
                <p>{item.note}</p>
              </section>
            ))}
          </Cards>
          <p>{reveal.preview}</p>
        </Section>
        {/* The page's earlier section names stay as jump targets: the board, the handoff files and the plans note now sit on these sections. */}
        <PageSections content={content} faqTitle={t.faq} anchorAliases={{ "blank-cards": "image-board", "export-files": "handoff-check", faq: "plans" }} />
        <Section className="ss-related-pages" title="Related page">
          <p>
            Need the written list for the crew rather than drawn panels? <Link href="/script-to-shot-list/">Turn a pasted script into a numbered shot list</Link> and export the rows as CSV. To turn a pasted script straight into shot cards, use <Link href="/script-to-storyboard/">script to storyboard ai</Link>.
          </p>
        </Section>
        {/* The page ends on its own tool: the closing action returns to the board above. */}
        <Closing id="return-to-workspace" title={t.backToTool} line={inline(content.heroText)} action={<a className="ss-primary ss-closing-link" href="#workspace">{t.addShot}</a>} />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
