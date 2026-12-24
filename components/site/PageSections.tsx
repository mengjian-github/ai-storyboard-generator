import { Section, Points, Faq, inline } from "@/components/Layout";
import { Fragment, type ReactNode } from "react";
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

/** Renders a page's approved sections in their stored order, then its FAQ.
 *  A page whose own sections end with an FAQ section (id "faq") gets the
 *  entries inside that section, so the heading is printed once. */
export function PageSections({ compact, content, faqTitle, reading, sectionExtras, anchorAliases }: { compact?: boolean; content: PageContent; faqTitle: string; reading?: boolean; sectionExtras?: Record<string, ReactNode>; anchorAliases?: Record<string, string> }) {
  const faq = content.faq?.length ? content.faq.map((f) => ({ question: f.question, answer: inline(f.answer) })) : null;
  const ownsFaq = !!faq && content.sections.some((s) => s.id === "faq");
  return (
    <>
      {content.sections.map((s) => (
        <Fragment key={s.id}>
          {/* A second, earlier jump target for a section whose link name predates its id: an empty block, so the spacing between sections is unchanged. */}
          {anchorAliases?.[s.id] ? (
          <>
            <div id={anchorAliases[s.id]} />
            {/* The FAQ carries the page's frozen section ids: an anchor the alias maps to must also land on it, not on an empty block above. */}
            {s.id === "faq" ? <div id={s.id} /> : null}
          </>
        ) : null}
          <Section id={s.id} title={s.title} lead={inline(s.body)} className={reading ? "ss-reading" : undefined}>
            {sectionExtras?.[s.id]}
            {[s.steps, s.items].map((entries, index) => {
              if (!entries?.length) return null;
              const points = <Points key={index} ordered={index === 0} items={entries.map(x => ({ title: x.title, text: x.body }))} />;
              return compact ? (
                <details key={index} className="ss-faq-item">
                  <summary>{entries.map(item => item.title).join(" · ")}</summary>
                  {points}
                </details>
              ) : points;
            })}
            {s.table ? <Table table={s.table} /> : null}
            {s.image ? <figure className="ss-figure"><img src={s.image.src} alt={s.image.alt} loading="lazy" />{s.image.caption ? <figcaption>{s.image.caption}</figcaption> : null}</figure> : null}
            {faq && s.id === "faq" ? <Faq items={faq} /> : null}
          </Section>
        </Fragment>
      ))}
      {faq && !ownsFaq ? (
        <Section id="faq" title={faqTitle}>
          {/* An alias that maps to the FAQ lands on the FAQ itself, not on a zero-height block above it. */}
          {anchorAliases?.faq ? <div id={anchorAliases.faq} /> : null}
          <Faq items={faq} />
        </Section>
      ) : null}
    </>
  );
}
