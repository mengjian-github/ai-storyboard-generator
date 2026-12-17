// Resolve the kit's extensionless import on checkouts without the generated sibling JS file.
// A generated shipsite-funnel.js takes precedence over this directory.
export const eventAliases = Object.freeze({});
export function installShipsiteFunnel(track, mayReport = () => true) {
  if (window.__shipsiteFunnel) return window.__shipsiteFunnel;
  const shown = new WeakSet();
  const attributes = node => ({moment: node.dataset.shipsiteMoment || node.dataset.shipsitePaywall || 'page', offer: node.dataset.shipsiteOffer || '', tier: node.dataset.product || '', variant: node.dataset.variant || '', experiment: node.dataset.experiment || ''});
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting || !mayReport() || shown.has(entry.target)) continue;
      shown.add(entry.target);
      track('paywall_shown', attributes(entry.target));
      observer.unobserve(entry.target);
    }
  });
  function refresh() {
    if (!mayReport()) return;
    for (const node of document.querySelectorAll('[data-shipsite-paywall]')) {
      if (!shown.has(node)) observer.observe(node);
    }
  }
  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-shipsite-cta]');
    if (button && mayReport()) track('cta_click', attributes(button));
  }, true);
  new MutationObserver(refresh).observe(document.body, {childList:true, subtree:true});
  window.__shipsiteFunnel = {refresh};
  refresh();
  return window.__shipsiteFunnel;
}
