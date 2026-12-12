// Keyboard shortcuts: one action registry, four keymaps (FluxCut, Premiere Pro, DaVinci Resolve, Final Cut Pro)
// and per-user rebinding saved in this browser. Combos are written "Ctrl+Shift+K" (Ctrl = Cmd on a Mac).
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { modal, selectEl, toast } from './common.js';

/** [id, label, group, FluxCut default keys] */
const A = [
  ['play', 'Play / pause', 'Playback', ['Space']], ['shuttleBack', 'Shuttle reverse (repeat = faster)', 'Playback', ['J']], ['shuttleStop', 'Stop shuttle', 'Playback', ['K']], ['shuttleFwd', 'Shuttle forward (repeat = faster)', 'Playback', ['L']],
  ['stepBack', 'Back 1 frame', 'Playback', ['ArrowLeft']], ['stepFwd', 'Forward 1 frame', 'Playback', ['ArrowRight']], ['stepBack10', 'Back 10 frames', 'Playback', ['Shift+ArrowLeft']], ['stepFwd10', 'Forward 10 frames', 'Playback', ['Shift+ArrowRight']],
  ['prevEdit', 'Previous edit point', 'Playback', ['ArrowUp']], ['nextEdit', 'Next edit point', 'Playback', ['ArrowDown']], ['home', 'Go to start', 'Playback', ['Home']], ['end', 'Go to end', 'Playback', ['End']],
  ['audioScrub', 'Audio scrubbing on / off', 'Playback', ['Shift+S']],
  ['toolSelect', 'Selection tool', 'Tools', ['V']], ['toolRazor', 'Razor / blade tool', 'Tools', ['C']], ['toolRipple', 'Ripple trim tool', 'Tools', ['B']], ['toolRoll', 'Roll edit tool', 'Tools', ['N']],
  ['toolSlip', 'Slip tool', 'Tools', ['Y']], ['toolSlide', 'Slide tool', 'Tools', ['U']], ['toolHand', 'Hand tool', 'Tools', ['H']], ['snapping', 'Snapping on / off', 'Tools', ['S']], ['pen', 'Pen mask tool', 'Tools', ['P']],
  ['split', 'Split at playhead', 'Edit', ['Ctrl+K', 'Ctrl+B']], ['splitAll', 'Split all tracks', 'Edit', ['Ctrl+Shift+K', 'Ctrl+Shift+B']], ['delete', 'Delete (leave gap)', 'Edit', ['Delete', 'Backspace']], ['rippleDelete', 'Ripple delete', 'Edit', ['Shift+Delete', 'Shift+Backspace']],
  ['undo', 'Undo', 'Edit', ['Ctrl+Z']], ['redo', 'Redo', 'Edit', ['Ctrl+Shift+Z', 'Ctrl+Y']], ['copy', 'Copy', 'Edit', ['Ctrl+C']], ['cut', 'Cut', 'Edit', ['Ctrl+X']], ['paste', 'Paste', 'Edit', ['Ctrl+V']], ['pasteAttr', 'Paste attributes', 'Edit', ['Ctrl+Alt+V']],
  ['duplicate', 'Duplicate', 'Edit', ['Ctrl+D']], ['selectAll', 'Select all', 'Edit', ['Ctrl+A']], ['escape', 'Deselect / leave compound clip', 'Edit', ['Escape']], ['nudgeLeft', 'Nudge left 1 frame', 'Edit', ['Alt+ArrowLeft']], ['nudgeRight', 'Nudge right 1 frame', 'Edit', ['Alt+ArrowRight']],
  ['detach', 'Detach audio', 'Clip', ['Ctrl+Shift+D']], ['link', 'Link / unlink', 'Clip', ['Ctrl+L']], ['group', 'Group', 'Clip', ['Ctrl+G']], ['ungroup', 'Ungroup', 'Clip', ['Ctrl+Shift+G']], ['nest', 'Nest into compound clip', 'Clip', ['Alt+C']],
  ['matchFrame', 'Match frame (open source)', 'Clip', ['Shift+F']], ['freeze', 'Freeze frame', 'Clip', ['F']], ['addText', 'Add text', 'Clip', ['T']], ['parent', 'Parent to… / unparent', 'Clip', ['Ctrl+Shift+P']],
  ['insert', 'Insert from source monitor', 'Source', [',']], ['overwrite', 'Overwrite from source monitor', 'Source', ['.']], ['replace', 'Replace with source', 'Source', []], ['append', 'Append source to end', 'Source', []],
  ['sourceMonitor', 'Source monitor', 'Source', ['Shift+2']],
  ['marker', 'Add marker', 'Markers', ['M']], ['markIn', 'Mark In', 'Markers', ['I']], ['markOut', 'Mark Out', 'Markers', ['O']], ['markers', 'Marker list', 'Markers', ['Shift+M']],
  ['cam1', 'Multicam: camera 1', 'Multicam', ['1']], ['cam2', 'Multicam: camera 2', 'Multicam', ['2']], ['cam3', 'Multicam: camera 3', 'Multicam', ['3']], ['cam4', 'Multicam: camera 4', 'Multicam', ['4']],
  ['cam5', 'Multicam: camera 5', 'Multicam', ['5']], ['cam6', 'Multicam: camera 6', 'Multicam', ['6']], ['cam7', 'Multicam: camera 7', 'Multicam', ['7']], ['cam8', 'Multicam: camera 8', 'Multicam', ['8']], ['cam9', 'Multicam: camera 9', 'Multicam', ['9']],
  ['zoomIn', 'Zoom timeline in', 'View', ['=', '+']], ['zoomOut', 'Zoom timeline out', 'View', ['-']], ['zoomFit', 'Zoom to fit', 'View', ['\\']], ['safeZones', 'Safe zones', 'View', ["'"]], ['compare', 'Before / after compare', 'View', ['Shift+C']], ['nextTake', 'Audition: next take', 'Edit', ['Shift+Y']], ['help', 'Keyboard shortcuts', 'View', ['?']],
  ['save', 'Save', 'File', ['Ctrl+S']], ['open', 'Open project', 'File', ['Ctrl+O']], ['export', 'Export', 'File', ['Ctrl+E']], ['import', 'Import media', 'File', ['Ctrl+I']], ['newProject', 'New project', 'File', ['Ctrl+Alt+N']],
  ['askAI', 'Ask AI', 'AI', ['Ctrl+J', '/']],
  ['trimStart', 'Ripple trim start to playhead', 'Edit', ['Q', '{']], ['trimEnd', 'Ripple trim end to playhead', 'Edit', ['W', '}']],
  ['selectForward', 'Select all clips after the playhead', 'Edit', ['Alt+Shift+ArrowRight']], ['selectBackward', 'Select all clips before the playhead', 'Edit', ['Alt+Shift+ArrowLeft']],
  ['punchIn', 'Punch in / out (zoom 115 %)', 'Clip', ['Alt+Z']],
];
export const ACTIONS = A.map(([id, label, group, keys]) => ({ id, label, group, keys }));
const DEFAULT = Object.fromEntries(ACTIONS.map((a) => [a.id, a.keys]));

/** Differences from the FluxCut defaults (Ctrl = Cmd on macOS). */
export const PRESETS = {
  fluxcut: { name: 'FluxCut (default)', map: {} },
  premiere: { name: 'Adobe Premiere Pro', map: {
    matchFrame: ['F'], freeze: ['Shift+E'], export: ['Ctrl+M'], nest: ['Alt+C'], addText: ['T'], replace: [], pen: ['P'],
    trimStart: ['Q'], trimEnd: ['W'], selectForward: ['Alt+Shift+ArrowRight'],
  } },
  resolve: { name: 'DaVinci Resolve', map: {
    trimStart: ['{'], trimEnd: ['}'], selectForward: ['Alt+Y'], selectBackward: ['Ctrl+Alt+Y'],
    toolSelect: ['A'], toolRazor: ['B'], toolRipple: ['T'], toolRoll: [], toolSlip: ['S'], toolSlide: ['Shift+S'], toolHand: ['H'], snapping: ['N'], audioScrub: ['Shift+Alt+S'],
    split: ['Ctrl+B', 'Ctrl+\\'], splitAll: ['Ctrl+Shift+B'], rippleDelete: ['Shift+Delete', 'Shift+Backspace', 'Ctrl+Backspace'], matchFrame: ['F'], freeze: ['Shift+R'],
    insert: ['F9'], overwrite: ['F10'], replace: ['F11'], append: ['Shift+F12'], zoomIn: ['Ctrl+='], zoomOut: ['Ctrl+-'], zoomFit: ['Shift+Z'], link: ['Ctrl+Alt+L'], addText: [], pen: ['Alt+P'],
  } },
  fcp: { name: 'Apple Final Cut Pro', map: {
    trimStart: ['Alt+['], trimEnd: ['Alt+]'],
    toolSelect: ['A'], toolRazor: ['B'], toolRipple: ['T'], toolRoll: [], toolSlip: [], toolSlide: [], toolHand: ['H'], snapping: ['N'], audioScrub: ['Shift+S'],
    split: ['Ctrl+B'], splitAll: ['Ctrl+Shift+B'], delete: ['Shift+Delete', 'Shift+Backspace'], rippleDelete: ['Delete', 'Backspace'], insert: ['W'], overwrite: ['D'], append: ['E'], replace: ['Shift+R'],
    matchFrame: ['Shift+F'], freeze: ['Alt+F'], nest: ['Alt+G'], detach: ['Ctrl+Shift+S'], addText: ['Ctrl+T'], zoomIn: ['Ctrl+='], zoomOut: ['Ctrl+-'], zoomFit: ['Shift+Z'], pen: ['P'],
  } },
};

const KEY = 'fluxcut.keymap';
let state = load();
function load() { try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && PRESETS[s.preset]) return { preset: s.preset, custom: s.custom || {} }; } catch {} return { preset: 'fluxcut', custom: {} }; }
function persist() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} rebuildIndex(); }
export const currentPreset = () => state.preset;
export function keysOf(id) { return state.custom[id] ?? PRESETS[state.preset].map[id] ?? DEFAULT[id] ?? []; }
/** Display text for menus: "Ctrl+K" (the first binding). */
export const keyOf = (id) => pretty(keysOf(id)[0] || '');
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
export function pretty(combo) {
  if (!combo) return '';
  return combo.replace(/Arrow(Left|Right|Up|Down)/, (m, d) => ({ Left: '←', Right: '→', Up: '↑', Down: '↓' })[d]).replace(/^Space$/, 'Space').replace(/Ctrl\+/g, isMac ? '⌘' : 'Ctrl+').replace(/Alt\+/g, isMac ? '⌥' : 'Alt+').replace(/Shift\+/g, isMac ? '⇧' : 'Shift+');
}

/** Normalised combo of a keydown event: modifiers Ctrl, Alt, Shift (fixed order) + key. */
export function comboOf(e) {
  let k = e.key;
  if (k === 'Control' || k === 'Shift' || k === 'Alt' || k === 'Meta') return '';
  let shiftable = true;
  if (/^Digit\d$/.test(e.code)) k = e.code.slice(5);
  else if (/^Numpad\d$/.test(e.code)) k = e.code.slice(6);
  else if (/^Key[A-Z]$/.test(e.code) && (e.altKey || !/^[a-z]$/i.test(k))) k = e.code.slice(3); // Option+letter on a Mac types a symbol
  else if (k === ' ') k = 'Space';
  else if (k.length === 1) { if (/[a-z]/i.test(k)) k = k.toUpperCase(); else shiftable = false; } // "?" "+" already include Shift
  const m = [];
  if (e.ctrlKey || e.metaKey) m.push('Ctrl');
  if (e.altKey) m.push('Alt');
  if (e.shiftKey && shiftable) m.push('Shift');
  return [...m, k].join('+');
}

let index = new Map();
function rebuildIndex() { index = new Map(); for (const a of ACTIONS) for (const k of keysOf(a.id)) if (k && !index.has(k)) index.set(k, a.id); }
rebuildIndex();
export const actionFor = (combo) => index.get(combo) || null;

let handlers = {};
/** handlers: { actionId: () => void | false } — return false to let the browser handle the key. */
export function initShortcuts(h0, { blocked = () => false } = {}) {
  handlers = h0;
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    if (document.querySelector('.modal-bg') || blocked(e)) return;
    const combo = comboOf(e); if (!combo) return;
    const id = actionFor(combo); if (!id || !handlers[id]) return;
    if (handlers[id](e) === false) return;
    e.preventDefault();
  });
}
export const runAction = (id) => handlers[id]?.();

/** Shortcut editor: pick a keymap, click a key to rebind, conflicts are flagged. */
export function shortcutsDialog() {
  const list = h('div.sc-list');
  let listening = null;
  const render = () => {
    list.innerHTML = '';
    const counts = new Map(); for (const a of ACTIONS) for (const k of keysOf(a.id)) counts.set(k, (counts.get(k) || 0) + 1);
    let group = '';
    for (const a of ACTIONS) {
      if (a.group !== group) { group = a.group; list.appendChild(h('div.sc-group', group)); }
      const keys = keysOf(a.id);
      const slot = (k, i) => h('button.sc-key' + (listening?.id === a.id && listening.i === i ? '.listen' : '') + (k && counts.get(k) > 1 ? '.dupe' : ''), {
        title: k && counts.get(k) > 1 ? 'Also used by another action' : 'Click, then press the new key (Esc cancels, Backspace clears)',
        onclick: () => { listening = { id: a.id, i }; render(); },
      }, listening?.id === a.id && listening.i === i ? 'press a key…' : pretty(k) || '—');
      list.appendChild(h('div.sc-row', h('span', a.label), ...keys.map(slot), keys.length < 3 ? slot('', keys.length) : null,
        state.custom[a.id] ? h('button.ibtn', { title: 'Back to the keymap default', onclick: () => { delete state.custom[a.id]; persist(); render(); } }, '↺') : null));
    }
  };
  const onKey = (e) => {
    if (!listening) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape') { listening = null; render(); return; }
    const keys = [...keysOf(listening.id)];
    if (e.key === 'Backspace' && !e.shiftKey && !e.ctrlKey && !e.altKey) keys.splice(listening.i, 1);
    else { const c = comboOf(e); if (!c) return; keys[listening.i] = c; }
    state.custom[listening.id] = keys.filter(Boolean); listening = null; persist(); render();
  };
  const preset = selectEl(Object.fromEntries(Object.entries(PRESETS).map(([k, v]) => [k, v.name])), state.preset, (v) => {
    state.preset = v; persist(); render(); toast(`${PRESETS[v].name} keys${Object.keys(state.custom).length ? ' (your own changes kept)' : ''}`, 'ok');
  });
  render();
  addEventListener('keydown', onKey, true);
  return modal('Keyboard shortcuts', h('div',
    h('div.row', { style: { gap: '8px', marginBottom: '8px' } }, h('span', 'Keymap'), preset, h('span.grow'),
      h('button.btn.small', { onclick: () => { state.custom = {}; persist(); render(); toast('Your changes cleared'); } }, 'Reset my changes')),
    list,
    h('div.small.faint', { style: { marginTop: '6px' } }, `Ctrl means ${isMac ? '⌘ Cmd' : 'Ctrl'}. Also: Ctrl+wheel zooms the timeline, Alt+drag duplicates a clip, Ctrl+click the volume line adds a keyframe.`)),
  [{ label: 'Done' }], { width: '640px' }).finally?.(() => removeEventListener('keydown', onKey, true));
}
