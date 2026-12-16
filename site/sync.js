'use strict';
// The header status pill and the settings window (backup).
// The pill shows the online account's sync (cloud.js fills cloudState) and notes this device
// could not save (storeError). Signed out it reads "Bu cihazda" and opens the sign-in.

// One-shot cleanup: GitHub sync and "GitHub ilə dostlar" were removed. Their repo names and
// tokens ('…sync', '…sync.last', '…friends', per account too) and the list of notes moved
// away from the signed-out GitHub repo ('yaddas-online.moved') must not stay on the device.
for (const k of Object.keys(localStorage)) {
  if (/^yaddas-online\.(u\.[^.]+\.)?(sync|sync\.last|friends)$/.test(k)) localStorage.removeItem(k);
}
kvDel('yaddas-online.moved').catch(() => {});

let cloudState = null;   // { kind, detail, last } while signed in
const SYNC_TEXT = { off: 'Bu cihazda', busy: 'Sinxronlaşır…', offline: 'Offline', error: 'Sinxron xətası' };
const SYNC_ORDER = ['error', 'busy', 'offline', 'ok', 'off'];

function renderSyncPill() {
  const btn = $('#btn-sync');
  const parts = [];
  // Notes that could not be saved on this device outrank everything: never "Sinxron ✓" then.
  if (storeError) parts.push({ name: 'Bu cihaz', kind: 'error', detail: storeError });
  if (cloudState) parts.push({ name: 'Hesab', ...cloudState });
  const kind = parts.map(p => p.kind).sort((a, b) => SYNC_ORDER.indexOf(a) - SYNC_ORDER.indexOf(b))[0] || 'off';
  const last = parts.find(p => p.kind === 'ok')?.last;
  btn.textContent = kind === 'ok' ? `Sinxron ✓ ${last ? hhmm(last) : ''}`.trim() : SYNC_TEXT[kind];
  btn.dataset.state = kind;
  const line = p => `${p.name}: ${p.kind === 'ok' ? '✓ ' + (p.last ? hhmm(p.last) : '') : (p.detail || SYNC_TEXT[p.kind])}`;
  btn.title = parts.length ? parts.map(line).join('\n') + (kind === 'error' ? '\nYenidən cəhd üçün bas' : '') : 'Qeydlər yalnız bu cihazdadır. Hesaba girmək üçün toxun.';
  $('#storage-note').textContent = cloudState
    ? 'Qeydlər onlayn hesabında saxlanılır. Yedək ayrıca bir surət kimi lazım ola bilər.'
    : 'Qeydlər yalnız bu brauzerdə saxlanılır. Hesaba gir və ya vaxtaşırı yedəyi endir.';
}

// Settings dialog
const syncDialog = $('#sync-dialog');
function openSettings() { syncDialog.showModal(); }
// Signed in: sync now. Signed out: sign in (or, when this device could not save, the backup).
$('#btn-sync').addEventListener('click', () => {
  if (cloudState) runCloud();
  else if (storeError) openSettings();
  else openAccount();
});
$('#btn-settings').addEventListener('click', openSettings);
$('#btn-sync-close').addEventListener('click', () => syncDialog.close());
