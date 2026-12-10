// FluxCut Studio entry point.
import { initApp } from './ui/app.js';
import { loadLang, missing } from './core/i18n.js';
/** For translators: phrases seen on screen that the current language doesn't have yet. */
globalThis.fcMissingStrings = () => [...missing].sort();
import { startDomTranslation } from './ui/i18nDom.js';

async function boot() {
  await loadLang().catch(() => 'en');
  try { initApp(); startDomTranslation(); }
  catch (e) {
    console.error(e);
    document.body.innerHTML = `<div style="padding:40px;font:14px Inter,sans-serif;color:#eee">
      <h2>FluxCut Studio failed to start</h2><pre style="white-space:pre-wrap;color:#f88">${String(e.stack || e)}</pre>
      <p>Use a recent Chromium-based browser (Chrome, Edge, Arc, Brave) for full support.</p></div>`;
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
