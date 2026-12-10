// Interface preferences kept on this device: Simple / Pro mode and light / dark theme.
// (Interface size uses the browser's own zoom — Ctrl + / Ctrl − — which keeps precise mouse editing exact; CSS zoom does not.)
// Simple mode hides pro tools (roll / slip, multicam, buses, scopes, graph editor, interchange…) — nothing is removed,
// Pro shows everything. Elements marked .pro-only are hidden in Simple; .simple-only show only in Simple.
const KEY = { mode: 'fc-mode', theme: 'fc-theme' };
const get = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

/** New users start in Simple; people who already used FluxCut (they have a saved project) keep everything they had. */
export function initPrefs({ returning = false } = {}) {
  if (get(KEY.mode, null) == null) put(KEY.mode, returning ? 'pro' : 'simple');
  apply();
}
export const isSimple = () => get(KEY.mode, 'pro') === 'simple';
export const theme = () => get(KEY.theme, 'dark');
export function setMode(m) { put(KEY.mode, m === 'simple' ? 'simple' : 'pro'); apply(); }
export function setTheme(t) { put(KEY.theme, t === 'light' ? 'light' : 'dark'); apply(); }
export function applyPrefs() { apply(); }
function apply() {
  const de = document.documentElement;
  document.body?.classList.toggle('simple', isSimple());
  de.dataset.theme = theme();
  de.style.zoom = '';
  document.dispatchEvent(new CustomEvent('fc:prefs'));
  dispatchEvent(new Event('resize')); // canvases re-measure
}
