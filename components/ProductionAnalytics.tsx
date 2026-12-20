"use client";

import { useEffect } from "react";
import siteConfig from "../lib/site-config.json";
import { mayReport } from "@/lib/shipsite-events";

type Tags = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

type AnalyticsWindow = Window & {
  dataLayer: unknown[];
  gtag: (...args: unknown[]) => void;
  clarity: ((...args: unknown[]) => void) & { q?: IArguments[] };
};

/** The plan's consent contract (owner-accounts.md, Analytics): the consent control dispatches
 * CustomEvent("shipsite:analytics-consent", { detail: true | false }) on window. The measurement kit
 * and this loader both listen for it; the kit's own allowMeasurement call is idempotent. */
export const CONSENT_EVENT = "shipsite:analytics-consent";

/** Only the vendor hosts the configured analyticsTags may point at. */
const VENDOR_HOST = /googletagmanager\.com|clarity\.ms|static\.cloudflareinsights\.com|plausible\./;

function load(src: string, initialize?: (script: HTMLScriptElement) => void) {
  if (Array.from(document.scripts).some(script => script.src === src)) return;
  const script = document.createElement("script");
  script.async = true;
  script.src = src;
  initialize?.(script);
  document.head.appendChild(script);
}

function withdrawVendors() {
  const before = document.scripts.length;
  for (const script of Array.from(document.scripts)) {
    let vendor = false;
    try { vendor = VENDOR_HOST.test(new URL(script.src).host); } catch { /* not a URL */ }
    if (vendor) script.remove();
  }
  // Clarity, GA4 and the Cloudflare beacon expose no stop API: a clean reload
  // stops their listeners. The reload keeps the sign-in session and saved projects.
  if (before - document.scripts.length > 0) location.reload();
}

export default function ProductionAnalytics() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    const tags = (siteConfig as { analyticsTags?: Tags }).analyticsTags;
    if (!tags) return;
    const { ga4, clarity, gtm, cloudflare, plausible } = tags;
    const w = window as Window & typeof globalThis & AnalyticsWindow;

    function loadAll() {
      if (!mayReport()) return;
      if (ga4) load(`https://www.googletagmanager.com/gtag/js?id=${ga4}`, () => {
        w.dataLayer ||= [];
        w.gtag = function () { w.dataLayer.push(arguments); };
        w.gtag("js", new Date());
        w.gtag("config", ga4);
      });
      if (clarity) load(`https://www.clarity.ms/tag/${clarity}`, () => {
        w.clarity ||= function () { (w.clarity.q ||= []).push(arguments); };
      });
      if (gtm) load(`https://www.googletagmanager.com/gtm.js?id=${gtm}`, () => {
        w.dataLayer ||= [];
        w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      });
      if (cloudflare) load("https://static.cloudflareinsights.com/beacon.min.js", script => {
        script.setAttribute("data-cf-beacon", JSON.stringify({ token: cloudflare }));
      });
      const domain = plausible?.domain;
      if (plausible?.src && domain) load(plausible.src, script => {
        script.setAttribute("data-domain", domain);
      });
    }

    if (mayReport()) loadAll();
    const onConsent = (event: Event) => {
      const allowed = (event as CustomEvent<boolean>).detail === true;
      if (allowed) loadAll();
      else withdrawVendors();
    };
    window.addEventListener(CONSENT_EVENT, onConsent);
    return () => window.removeEventListener(CONSENT_EVENT, onConsent);
  }, []);
  return null;
}
