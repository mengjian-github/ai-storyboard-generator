import { IllustrationAvailability } from "../IllustrationAvailability";
import type { NativeRouteProps as PageProps } from "./registry";
import { Plans, PlanCard, Section, Faq, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { uiStringsFor, type UiStrings } from "@/lib/ui-strings";


// The pricing contract's offers (prd.md §2 / pricing.md), on sale: every paid tier
// in both billing periods keeps its own checkout link; the toggle only switches which
// set shows. Prices and the $1 first-month intro are exactly what the page states.
function PlanGrid({ t }: { t: UiStrings }) {
  const images = (n: number) => t.imagesMonthly.replace("{n}", String(n));
  const save = t.savePercent.replace("{n}", "17");
  const yearly = (amount: string) => t.billedYearly.replace("{amount}", amount);
  const checkout = (id: string, name: string) => <a className="ss-primary" href={`/api/pay/checkout?plan=${id}`} data-shipsite-checkout="" data-product={id}>Choose {name}</a>;
  return (
    <Plans periods={{ month: t.monthly, year: `${t.annual} · ${save}`, label: t.billingLabel }} defaultPeriod="month">
      <PlanCard
        name={t.free}
        price="$0"
        features={["Local editing and exports", "No account required"]}
        action={<a className="ss-primary" href="/#workspace">{t.openWorkspace}</a>}
      />
      <PlanCard
        name={<>{t.creator}<span className="ss-plan-rec">{t.recommended}</span></>}
        price="$1"
        period={t.creatorIntroPeriod}
        terms={t.creatorRenewal}
        features={[images(150)]}
        featured
        billing="month"
        action={checkout("creator", t.creator)}
      />
      <PlanCard
        name={t.creator}
        price="$10"
        period={t.perMonthShort}
        terms={`${yearly("$120")} ${t.annualIntroNote}`}
        features={[images(150)]}
        featured
        billing="year"
        action={checkout("creator-annual", t.creator)}
      />
      <PlanCard
        name={t.studio}
        price="$29"
        period={t.perMonthShort}
        terms={t.studioRenewal}
        features={[images(500)]}
        billing="month"
        action={checkout("studio", t.studio)}
      />
      <PlanCard
        name={t.studio}
        price="$24.17"
        period={t.perMonthShort}
        terms={yearly("$290")}
        features={[images(500)]}
        billing="year"
        action={checkout("studio-annual", t.studio)}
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
        <Section
          id="plans"
          title={sections.find((s) => s.id === "plans")?.title}
          lead={sections.find((s) => s.id === "plans")?.body}
          aside={
            <dl>
              <dt>{t.free}</dt>
              <dd>$0 — local editing and exports, no account</dd>
              <dt>{t.creator}</dt>
              <dd>$1 first month, then $12/mo — 150 cloud AI shot images/mo</dd>
              <dt>{t.studio}</dt>
              <dd>$29/mo — 500 cloud AI shot images/mo</dd>
            </dl>
          }
        >
          <IllustrationAvailability />
          <PlanGrid t={t} />
          <p>Already subscribed? <a href="/api/pay/portal" data-shipsite-billing-portal="">Manage or cancel subscription</a>. Paid as a guest? <a href="/api/pay/restore" data-shipsite-restore-purchase="">Restore your purchase</a> after signing in. Cancel to stop renewal and keep access through the paid period. For an unused allowance, <a href="/contact/">request a refund</a> within 14 days of the charge. See the <a href="/refund/">refund policy and exceptions</a>.</p>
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
