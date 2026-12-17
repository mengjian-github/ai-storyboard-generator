"use client";
import { useEffect, useState } from "react";
import { allowMeasurement, mayReport } from "@/lib/shipsite-events";

const key = "usage-consent";
export function MeasurementChoice() {
  const [enabled, setEnabled] = useState(false);
  const [blocked, setBlocked] = useState(false);
  function choose(value: boolean) {
    allowMeasurement(value);
    const active = mayReport();
    setEnabled(active);
    setBlocked(value && !active);
    try {
      if (active) sessionStorage.setItem(key, "yes");
      else sessionStorage.removeItem(key);
    } catch { /* Choice lasts for this page only. */ }
  }
  useEffect(() => {
    try { if (sessionStorage.getItem(key) === "yes") choose(true); } catch { /* Off by default. */ }
  }, []);
  return <div>
    <p>Optional analytics for this tab: visits, tool activity and offer clicks. No script text.</p>
    {blocked ? <p>Analytics off by browser preference.</p> : <button className="quiet" style={{ color: "#fff", backgroundColor: "#123846", borderColor: "currentColor" }} type="button" onClick={() => choose(!enabled)}>{enabled ? "Turn off analytics" : "Allow analytics"}</button>}
  </div>;
}
