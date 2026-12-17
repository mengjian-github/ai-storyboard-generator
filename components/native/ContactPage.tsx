"use client";
import { useState } from "react";
import type { NativeRouteProps as PageProps } from "./registry";
import { Section, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { PageSections } from "@/components/site/PageSections";
import { uiStringsFor } from "@/lib/ui-strings";

export function ContactPage({ route, content, config }: PageProps) {
  const t = uiStringsFor(config.language);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    setBusy(true); setStatus(t.sending);
    try {
      const res = await fetch("/api/_site/contact", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
      const json = await res.json().catch(() => ({}));
      setStatus(res.ok ? t.contactStored : (json.error || t.contactFailed));
      if (res.ok) form.reset();
    } catch { setStatus(t.contactFailed); }
    finally { setBusy(false); }
  }
  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <section className="ss-hero ss-contact-hero">
          <h1>{content.h1}</h1>
          <p className="ss-lede">{inline(content.heroText)}</p>
        </section>
        <Section id="write" title={t.contactTitle}>
          <form className="ss-contact" data-shipsite-contact onSubmit={submit}>
            <div className="ss-field"><label htmlFor="c-email">{t.email}</label><input id="c-email" type="email" name="email" required placeholder={t.emailPlaceholder} /></div>
            <div className="ss-field"><label htmlFor="c-topic">{t.topic}</label><select id="c-topic" name="topic"><option value="storyboard">{t.topicStoryboard}</option><option value="billing">{t.topicBilling}</option><option value="privacy">{t.topicPrivacy}</option></select></div>
            <div className="ss-field"><label htmlFor="c-message">{t.message}</label><textarea id="c-message" name="message" required rows={6} placeholder={t.messagePlaceholder} /></div>
            <button className="ss-primary" type="submit" aria-busy={busy}>{busy ? t.sending : t.send}</button>
            <p data-shipsite-status role="status" aria-live="polite">{status}</p>
          </form>
        </Section>
        <PageSections content={content} faqTitle={t.faq} />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
