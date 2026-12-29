"use client";
import { useEffect, useState } from "react";

function useIllustrationAvailability() {
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/pay/plan', {cache:'no-store', signal:controller.signal})
      .then(async result => result.ok && (await result.json()).illustrationReady === true)
      .then(setReady).catch(() => { if (!controller.signal.aborted) setReady(false); });
    return () => controller.abort();
  }, []);
  return ready;
}

/** The status as text only, for a paragraph the page itself owns: the layout's
    Section reads its children, and a paragraph is reading text to it, a component is not. */
export function IllustrationAvailabilityText() {
  const ready = useIllustrationAvailability();
  return ready ? null : (ready === null ? 'Checking illustration availability…' : 'AI illustrations are unavailable. Please wait to subscribe. Drawing, uploads and exports remain free.');
}

export function IllustrationAvailability() {
  return <p role="status"><IllustrationAvailabilityText /></p>;
}
