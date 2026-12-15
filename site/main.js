'use strict';
// Start-up, after all other scripts are loaded.

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadSw = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => {
    // Look for a new version whenever the app comes back to the front.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
  // A new version took over: reload once to show it, unless something is being edited.
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadSw || reloaded || document.querySelector('dialog[open], #reader:not([hidden])')) return;
    reloaded = true;
    location.reload();
  });
}

// The search bar sticks right under the header on phones; keep its offset exact.
const topEl = document.querySelector('.top');
new ResizeObserver(() => document.documentElement.style.setProperty('--top-h', topEl.offsetHeight + 'px')).observe(topEl);

render();
setSyncStatus(syncCfg ? 'busy' : 'off');
if (syncCfg) runSync();
