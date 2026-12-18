"use client";
import { useEffect, useState } from "react";

export function IllustrationAvailability() {
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/pay/plan', {cache:'no-store', signal:controller.signal})
      .then(async result => result.ok && (await result.json()).illustrationReady === true)
      .then(setReady).catch(() => { if (!controller.signal.aborted) setReady(false); });
    return () => controller.abort();
  }, []);
  return ready ? null : <p role="status">{ready === null ? 'Checking illustration availability…' : 'AI illustrations are unavailable. Please wait to subscribe. Drawing, uploads and exports remain free.'}</p>;
}
