import { Section, Points, Faq, inline } from "@/components/Layout";
import type { ReactNode } from "react";
import type { PageContent, PageSection } from "@/lib/content";

function Table({ table }: { table: NonNullable<PageSection["table"]> }) {
  return (
    <div className="ss-scroll">
      <table className="ss-table">
        {table.caption ? <caption>{table.caption}</caption> : null}
        <thead><tr>{table.columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
        <tbody>{table.rows.map((r, i) => <tr key={i}>{r.cells.map((cell, j) => <td key={j}>{inline(cell)}</td>)}</tr>)}</tbody>
      </table>
      {table.lastCheckedAt ? <p className="ss-table-date">Last checked <time dateTime={table.lastCheckedAt}>{table.lastCheckedAt}</time></p> : null}
    </div>
  );
}

/** Renders a page's approved sections in their stored order, then its FAQ. */
export function PageSections({ content, faqTitle, reading, sectionExtras }: { content: PageContent; faqTitle: string; reading?: boolean; sectionExtras?: Record<string, ReactNode> }) {
  return (
    <>
      {content.sections.map((s) => (
        <Section key={s.id} id={s.id} title={s.title} lead={inline(s.body)} className={reading ? "ss-reading" : undefined}>
          {sectionExtras?.[s.id]}
          {s.steps?.length ? <Points ordered items={s.steps.map((x) => ({ title: x.title, text: x.body }))} /> : null}
          {s.items?.length ? <Points items={s.items.map(x=>({title:x.title,text:x.body}))} /> : null}
          {s.table ? <Table table={s.table} /> : null}
          {s.image ? <figure className="ss-figure"><img src={s.image.src} alt={s.image.alt} loading="lazy" />{s.image.caption ? <figcaption>{s.image.caption}</figcaption> : null}</figure> : null}
        </Section>
      ))}
      {content.faq?.length ? (
        <Section id="faq" title={faqTitle}>
          <Faq items={content.faq.map((f) => ({ question: f.question, answer: inline(f.answer) }))} />
        </Section>
      ) : null}
    </>
  );
}
