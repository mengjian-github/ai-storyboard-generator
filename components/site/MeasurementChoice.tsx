"use client";
import { useEffect, useState } from "react";
import { allowMeasurement, mayReport, privacySignal } from "@/lib/shipsite-events";
import { CONSENT_EVENT } from "@/components/ProductionAnalytics";

const key = "usage-consent";

function stored(): string {
  try { return sessionStorage.getItem(key) || ""; } catch { return ""; }
}

export function MeasurementChoice() {
  const [choice, setChoice] = useState<"none" | "yes" | "declined">("none");
  const [blocked, setBlocked] = useState(false);

  function choose(value: boolean) {
    allowMeasurement(value);
    const active = mayReport();
    setChoice(value ? "yes" : "declined");
    setBlocked(value && !active);
    try {
      if (value) sessionStorage.setItem(key, "yes");
      else sessionStorage.removeItem(key);
    } catch { /* The choice lasts for this page view. */ }
    window.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail: value }));
  }

  useEffect(() => {
    setBlocked(privacySignal());
    // Only an explicit "yes" this session is restored. A tab the visitor opens
    // itself clones sessionStorage, so its consent matches the session it came from.
    if (stored() === "yes") choose(true);
  }, []);

  return <div className="ss-consent" data-consent={blocked ? "blocked" : choice}>
    <p>Optional analytics for this session: visits, tool activity and offer clicks. Decline and the site records nothing about you.</p>
    {blocked ? (
      <p role="status">Analytics are off: your browser sends a Do&nbsp;Not&nbsp;Track / Global Privacy Control signal.</p>
    ) : choice === "yes" ? (
      <p>
        Analytics are on for this session.{" "}
        <button type="button" onClick={() => choose(false)}>Turn analytics off</button>
      </p>
    ) : (
      <p className="ss-consent-actions">
        <button type="button" onClick={() => choose(true)}>Allow analytics</button>
        <button type="button" onClick={() => choose(false)}>Decline</button>
      </p>
    )}
  </div>;
}
