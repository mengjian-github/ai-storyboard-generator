"use client";
import { useState } from "react";
import type { NativeRouteProps as PageProps } from "./registry";
import Link from "next/link";
import { HeroTool, Closing, Section, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { PageSections } from "@/components/site/PageSections";
import { StoryboardWorkspace } from "@/components/StoryboardWorkspace";
import { parseScript, type Shot } from "@/lib/storyboard";
import { uiStringsFor } from "@/lib/ui-strings";

// The plain-text preset: the exact worked example from the page copy, parsed
// by the same local engine the workspace uses. No network request is made.
const PLAIN_TEXT_SAMPLE = `A courier parks her scooter outside a bakery before it opens.

She lifts a paper bag from the delivery box. The bag is still warm.

Inside, the baker wipes the counter and looks up.

The courier sets the bag down and waits for a signature.`;

const CAMERAS = ["wide", "medium", "close"] as const;

function PlainTextExample() {
  const [source, setSource] = useState(PLAIN_TEXT_SAMPLE);
  const [shots, setShots] = useState<Shot[]>([]);
  const generate = () => setShots(parseScript(source, "board"));
  const update = (i: number, patch: Partial<Shot>) =>
    setShots((prev) => prev.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  return (
    <div className="sb-tool" data-operation="text-example">
      <label>
        <span>Plain text input (editable)</span>
        <textarea value={source} onChange={(e) => setSource(e.target.value)} rows={8} aria-label="Plain text input" />
      </label>
      <button type="button" className="ss-primary" data-tool-run onClick={generate}>Create shot cards</button>
      {shots.length > 0 && (
        <ol className="sb-grid">
          {shots.map((s, i) => (
            <li key={s.id} data-shot data-shot-index={i} className="sb-card">
              <span className="sb-card-meta"><strong>Shot {i + 1}</strong><span>{s.duration}s · {s.camera}</span></span>
              <label>
                <span>Title</span>
                <input value={s.title} onChange={(e) => update(i, { title: e.target.value })} aria-label={`Shot ${i + 1} title`} />
              </label>
              <label>
                <span>Action</span>
                <textarea rows={2} value={s.action} onChange={(e) => update(i, { action: e.target.value })} aria-label={`Shot ${i + 1} action`} />
              </label>
              <label>
                <span>Camera</span>
                <select value={s.camera} onChange={(e) => update(i, { camera: e.target.value as Shot["camera"] })} aria-label={`Shot ${i + 1} camera`}>
                  {CAMERAS.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label>
                <span>Duration (seconds)</span>
                <input type="number" min={1} max={60} value={s.duration} onChange={(e) => update(i, { duration: Math.max(1, Math.min(60, Number(e.target.value) || 1)) })} aria-label={`Shot ${i + 1} duration`} />
              </label>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export default function TextToStoryboardPage({ route, content, config }: PageProps) {
  const t = uiStringsFor(config.language);
  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <HeroTool id="workspace" title={<span className="text-display">{content.h1}</span>}>
          <StoryboardWorkspace mode="board" t={t} toolId="text" />
        </HeroTool>
        <PageSections
          content={content}
          faqTitle={t.faq}
          sectionExtras={{ "worked-example": <PlainTextExample /> }}
        />
        <Section className="ss-related-pages" title="Related pages">
          <p>
            Working from a formatted script with scene headings and speaker cues? The <Link href="/script-to-storyboard/">script to storyboard</Link> workflow explains that reading line by line. Want drawn frames beside the rows? The <Link href="/storyboard-maker/">storyboard maker</Link> reopens the same project with sketching. Need the written list only? See <Link href="/script-to-shot-list/">script to shot list</Link>. The <Link href="/">homepage workspace</Link> runs the same breakdown with a bundled sample.
          </p>
        </Section>
        <Closing id="back" title={t.backToTool} line={inline(content.heroText)} action={<a className="ss-primary ss-closing-link" href="#workspace">{t.create}</a>} />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
