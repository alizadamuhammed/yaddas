'use strict';
// Start-up, after all other scripts are loaded.

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// The search bar sticks right under the header on phones; keep its offset exact.
const topEl = document.querySelector('.top');
new ResizeObserver(() => document.documentElement.style.setProperty('--top-h', topEl.offsetHeight + 'px')).observe(topEl);

render();
setSyncStatus(syncCfg ? 'busy' : 'off');
if (syncCfg) runSync();
