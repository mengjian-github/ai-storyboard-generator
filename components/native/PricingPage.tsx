import type { NativeRouteProps as PageProps } from "./registry";
import { Plans, PlanCard, Section, Faq, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { uiStringsFor, type UiStrings } from "@/lib/ui-strings";


// The pricing contract's comparison offers (prd.md §2 / pricing.md). Public sales are
// paused, so these are shown for comparison only — no checkout, no buy button.
function PlanGrid({ t }: { t: UiStrings }) {
  const images = (n: number) => t.imagesMonthly.replace("{n}", String(n));
  const save = t.savePercent.replace("{n}", "17");
  const yearly = (amount: string) => `${t.billedYearly.replace("{amount}", amount)} · ${save}`;
  const note = <p className="ss-plan-note">{t.notOnSale}</p>;
  return (
    <Plans periods={{ month: t.monthly, year: t.annual, label: t.billingLabel }} defaultPeriod="month">
      <PlanCard
        name={t.free}
        price="$0"
        features={["Unlimited local storyboards", "No account required"]}
        action={<a className="ss-primary" href="/#workspace">{t.openWorkspace}</a>}
      />
      <PlanCard
        name={<>{t.creator}<span className="ss-plan-rec">{t.recommended}</span></>}
        price={<>$1 <s className="ss-plan-strike">$12</s></>}
        period={t.firstMonthTag}
        terms={t.creatorRenewal}
        features={[images(150)]}
        featured
        billing="month"
        action={note}
      />
      <PlanCard
        name={t.creator}
        price="$10"
        period={t.perMonthShort}
        terms={yearly("$120")}
        features={[images(150)]}
        featured
        billing="year"
        action={note}
      />
      <PlanCard
        name={t.studio}
        price="$29"
        period={t.perMonthShort}
        terms={t.studioRenewal}
        features={[images(500)]}
        billing="month"
        action={note}
      />
      <PlanCard
        name={t.studio}
        price="$24.17"
        period={t.perMonthShort}
        terms={yearly("$290")}
        features={[images(500)]}
        billing="year"
        action={note}
      />
    </Plans>
  );
}

export function PricingPage({ content, config, route }: PageProps) {
  const t = uiStringsFor(config.language);
  const sections = content.sections;
  const faq = (content.faq ?? []) as { question: string; answer: string }[];
  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <Section level={1} title={content.h1} lead={content.heroText} className="ss-legal-hero" />
        <Section id="plans" title={sections.find((s) => s.id === "plans")?.title}>
          <PlanGrid t={t} />
        </Section>
        <article className="ss-article">
          {sections.filter((s) => s.id !== "plans").map((s) => (
            <Section key={s.id} id={s.id} title={s.title}>
              {s.body && <p>{inline(s.body)}</p>}
              {s.table && (
                <div className="ss-scroll">
                  <table className="ss-table">
                    <thead><tr>{s.table.columns.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
                    <tbody>{s.table.rows.map((r, i) => <tr key={i}>{r.cells.map((c, j) => j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>)}</tr>)}</tbody>
                  </table>
                </div>
              )}
            </Section>
          ))}
          {faq.length > 0 && <Section id="faq" title={t.faq}><Faq items={faq.map((f) => ({ question: f.question, answer: f.answer }))} /></Section>}
        </article>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
