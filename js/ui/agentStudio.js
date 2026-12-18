// 🤖 AI Team studio (v2.6): pick or drop a folder, then watch five AI agents edit it. Each agent has its own
// cursor that moves to what it is working on (timeline clips, cuts, the picture, the Inspector, buttons) and
// "clicks" as it makes each real edit; a team panel shows who is doing what and why. Pause to take over,
// Fast to skip the show, Stop to keep what is done, or undo the whole edit at the end.
import { h, clamp, sleep } from '../core/util.js';
import { store } from '../core/store.js';
import { kindOf } from '../engine/media.js';
import { modal, toast, selectEl, checkbox } from './common.js';
import { ED_STYLES } from '../ai/editorSkills.js';
import { AGENTS, planFolder, runFolderEdit, titleFromFolder } from '../ai/agentTeam.js';
import { filesFromDrop, filesFromDirectory, filesFromInput } from './dropFiles.js';
import { mainTrack } from '../core/connect.js';
import { trackClips, clipEnd } from '../core/model.js';

let running = null;
export const teamRunning = () => !!running;

// ── 1 · choose the folder ────────────────────────────────────────────
export function openFolderAutoEdit(preset = null) {
  if (running) { toast('The AI team is already working'); return; }
  let close = () => {}, files = preset?.files || [], folderName = preset?.name || '';
  const st = { style: 'auto', aspect: 'auto', dur: 'auto', enhance: false, captions: false, speed: 'watch' };
  const summary = h('div.af-sum'), start = h('button.btn.primary', { disabled: true, onclick: () => { close(); startTeam(files, folderName, st); } }, '🤖 Start the AI team');
  const show = () => {
    const kinds = files.map((f) => kindOf(f)), n = (k) => kinds.filter((x) => x === k).length;
    const guess = planFolder(files.map((f, i) => ({ kind: kinds[i], name: f.name, width: 16, height: 9, duration: kinds[i] === 'audio' ? 60 : 5 })), { folderName, style: st.style });
    summary.replaceChildren(files.length
      ? h('div', h('b', `📁 ${folderName || 'Folder'}`), h('div.small', `${n('video')} video${n('video') === 1 ? '' : 's'} · ${n('image')} photo${n('image') === 1 ? '' : 's'} · ${n('audio')} audio`),
        h('div.small.faint', `The team would start with: ${ED_STYLES[guess.style].emoji} ${ED_STYLES[guess.style].name}${guess.title ? ` · title “${guess.title}”` : ''}. It decides the shape and length after reading the files.`))
      : h('div.small.muted', 'No folder yet.'));
    start.disabled = !files.some((f) => ['video', 'image'].includes(kindOf(f)));
  };
  const take = (list, name) => { files = list; folderName = name || folderName || 'Folder'; show(); if (!files.length) toast('No videos, photos or music in that folder'); };
  const pick = async () => {
    try {
      if (window.showDirectoryPicker) { const d = await window.showDirectoryPicker({ id: 'fluxcut-autoedit', mode: 'read' }); take(await filesFromDirectory(d), d.name); return; }
    } catch (e) { if (e?.name === 'AbortError') return; console.warn(e); }
    const inp = h('input', { type: 'file', multiple: true, webkitdirectory: true, style: { display: 'none' } });
    inp.addEventListener('change', () => { const list = filesFromInput(inp.files); take(list, (inp.files[0]?.webkitRelativePath || '').split('/')[0]); inp.remove(); });
    document.body.appendChild(inp); inp.click();
  };
  const drop = h('div.af-drop', { onclick: pick }, h('div', { style: { fontSize: '26px' } }, '📁'), h('b', 'Choose a folder'), h('span.small.muted', '…or drop it here: videos, photos and music (MP3, WAV…), sub-folders too'));
  drop.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.remove('over'); const name = e.dataTransfer.items?.[0]?.webkitGetAsEntry?.()?.name || e.dataTransfer.files?.[0]?.name || 'Folder'; filesFromDrop(e.dataTransfer).then((r) => take(r.files, name)); });
  const styles = { auto: '✨ Let the team decide', ...Object.fromEntries(Object.entries(ED_STYLES).map(([k, s]) => [k, `${s.emoji} ${s.name}`])) };
  const body = h('div.af',
    h('div.small.muted', 'Give the AI team a folder. They import everything, plan the edit, cut it, colour it, add music, sound and titles, all on this device, and you can watch every step. Each step is an ordinary edit you can change or undo.'),
    drop, summary,
    h('div.af-grid',
      h('label', h('span', 'Style'), selectEl(styles, st.style, (v) => { st.style = v; show(); })),
      h('label', h('span', 'Shape'), selectEl({ auto: 'Decide from the shots', '16:9': '16:9 landscape', '9:16': '9:16 vertical', '1:1': '1:1 square' }, st.aspect, (v) => (st.aspect = v))),
      h('label', h('span', 'Length'), selectEl({ auto: 'Decide from the media', 15: '15 s', 30: '30 s', 60: '1 min', 90: '1 min 30 s' }, st.dur, (v) => (st.dur = v))),
      h('label', h('span', 'Show'), selectEl({ watch: '👀 Watch the team work', fast: '⏩ Fast (less animation)' }, st.speed, (v) => (st.speed = v)))),
    h('div.row.wrap', { style: { gap: '12px', marginTop: '6px' } },
      checkbox('✨ Magic Enhance every shot (slower)', st.enhance, (v) => (st.enhance = v)),
      checkbox('💬 Captions from speech', st.captions, (v) => (st.captions = v))),
    h('div.small.faint', { style: { marginTop: '6px' } }, 'It opens a new project for the folder, so your current work stays as it is.'));
  modal('🤖 Auto-edit a folder with the AI team', body, [{ label: 'Cancel' }], { width: 'min(640px, 94vw)', onOpen: (bg, c) => { close = c; bg.querySelector('.mf')?.appendChild(start); } });
  show();
  if (!files.length && !preset) setTimeout(() => drop.focus?.(), 50);
}

// ── 2 · the team at work ─────────────────────────────────────────────
function startTeam(files, folderName, st) {
  const ui = makeStudio(folderName, st);
  running = runFolderEdit({ files, folderName, style: st.style, aspect: st.aspect, dur: st.dur, enhance: st.enhance, captions: st.captions }, ui)
    .then((r) => ui.finish(r)).catch((e) => ui.fail(e)).finally(() => { running = null; });
}

const POS = { x: innerWidth / 2, y: innerHeight / 2 };
function makeStudio(folderName, st) {
  const state = { paused: false, stopped: false, speed: st.speed, steps: 0, mark: null };
  const T = () => (state.speed === 'fast' ? { move: 170, think: 60, wander: 260 } : { move: 720, think: 420, wander: 650 });
  const log = h('div.as-log'), rows = {}, cursors = {};
  const line = (ag, txt) => { const A = AGENTS[ag]; log.prepend(h('div.as-line', h('i', { style: { background: A.color } }), h('b', `${A.emoji} `, A.name), h('span', txt))); while (log.children.length > 40) log.lastChild.remove(); };
  for (const [k, A] of Object.entries(AGENTS)) rows[k] = h('div.as-agent', { 'data-k': k }, h('i.as-dot', { style: { background: A.color } }), h('div', h('b', `${A.emoji} `, A.name), h('div.as-role', A.role)), h('div.as-status', 'waiting'));
  const count = h('span.as-count', '0 steps');
  const pauseB = h('button.btn.small', { onclick: () => { state.paused = !state.paused; pauseB.textContent = state.paused ? '▶ Resume' : '⏸ Pause'; panel.classList.toggle('paused', state.paused); } }, '⏸ Pause');
  const speedB = h('button.btn.small', { onclick: () => { state.speed = state.speed === 'fast' ? 'watch' : 'fast'; speedB.textContent = state.speed === 'fast' ? '👀 Watch' : '⏩ Fast'; } }, st.speed === 'fast' ? '👀 Watch' : '⏩ Fast');
  const stopB = h('button.btn.small', { onclick: () => { state.stopped = true; state.paused = false; } }, '■ Stop');
  const controls = h('div.as-ctl', pauseB, speedB, stopB);
  const panel = h('div.agent-studio', { role: 'region', 'aria-label': 'AI team' },
    h('div.as-hd', h('b', '🤖 AI team'), h('span.as-folder', `📁 ${folderName}`), count),
    h('div.as-agents', Object.values(rows)), log, controls);
  for (const ev of ['pointerdown', 'wheel']) panel.addEventListener(ev, (e) => e.stopPropagation());
  document.body.appendChild(panel);
  const layer = h('div.agent-layer'); document.body.appendChild(layer);

  const cursor = (k) => cursors[k] ||= makeCursor(layer, AGENTS[k]);
  const gate = async () => { while (state.paused && !state.stopped) await sleep(120); if (state.stopped) throw Object.assign(new Error('Stopped'), { stopped: true }); };
  const status = (k, txt, on) => { rows[k].querySelector('.as-status').textContent = txt; rows[k].classList.toggle('busy', !!on); };
  const agent = (k) => ({
    say(txt) { line(k, txt); status(k, txt.length > 60 ? txt.slice(0, 58) + '…' : txt, false); },
    async do(label, fn, { target = 'viewer', why = '' } = {}) {
      await gate();
      const c = cursor(k); status(k, label + '…', true); c.say(label);
      const pts = targetPoints(target);
      await c.moveTo(pts[0], T().move); await c.click();
      let busy = true; const wander = (async () => { let i = 1; while (busy) { await c.moveTo(pts[i % pts.length], T().wander); if (busy && pts.length > 1) await c.click(); i++; await sleep(T().think / 2); } })();
      let res;
      try { res = await fn(); } finally { busy = false; await wander; }
      state.steps++; count.textContent = `${state.steps} step${state.steps === 1 ? '' : 's'}`;
      line(k, typeof res === 'string' && res ? `${label}: ${res}` : label);
      if (why) rows[k].title = why;
      status(k, '✓ ' + label, false); c.say('');
      await sleep(T().think);
      return res;
    },
  });
  const cleanup = () => { layer.remove(); };
  return {
    agent, gate,
    finish({ mark }) {
      state.mark = mark; cleanup(); panel.classList.add('done'); for (const k of Object.keys(AGENTS)) rows[k].classList.remove('busy');
      controls.replaceChildren(
        h('button.btn.small.primary', { onclick: async () => { const { transport } = await import('../engine/playback.js'); transport.seek(0); if (!store.ui.playing) transport.toggle(); } }, '▶ Play the edit'),
        h('button.btn.small', { title: 'Undo every step the team made (the imported media stays)', onclick: () => { while (store.undoStack.length > state.mark) store.undo(); toast('The AI team’s edit was undone. Your media is still in the project', 'ok'); panel.remove(); } }, '↶ Undo the whole edit'),
        h('button.btn.small', { onclick: () => panel.remove() }, 'Close'));
      toast('🤖 The AI team finished the edit. Press Play to watch it', 'ok', 5000);
    },
    fail(e) {
      cleanup();
      if (e?.stopped) { line('director', 'Stopped. Everything done so far stays: change it, or press Ctrl+Z to undo steps.'); }
      else { console.error(e); line('director', `Could not finish: ${e.message || e}`); toast(`AI team: ${e.message || e}`, 'err', 6000); }
      controls.replaceChildren(h('button.btn.small', { onclick: () => panel.remove() }, 'Close'));
    },
  };
}

// ── cursors ──────────────────────────────────────────────────────────
function makeCursor(layer, A) {
  const tag = h('span.ac-tag', { style: { background: A.color } }, `${A.emoji} `, A.name), act = h('span.ac-act');
  const el = h('div.agent-cursor', { html: `<svg width="22" height="24" viewBox="0 0 22 24"><path d="M2 2 L2 19 L7 14.5 L10.5 22 L13.5 20.6 L10 13.2 L17 13 Z" fill="${A.color}" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>` }, tag, act);
  layer.appendChild(el);
  let at = { x: POS.x + (Math.random() - 0.5) * 200, y: POS.y + (Math.random() - 0.5) * 120 };
  el.style.transform = `translate(${at.x}px, ${at.y}px)`;
  return {
    say(txt) { act.textContent = txt; act.classList.toggle('hidden', !txt); },
    moveTo(p, ms) {
      if (!p) return Promise.resolve();
      el.style.transition = `transform ${ms}ms cubic-bezier(.3,.7,.2,1)`; el.style.transform = `translate(${p.x}px, ${p.y}px)`; at = p;
      return sleep(ms);
    },
    async click() { const r = h('i.ac-ripple', { style: { left: at.x + 'px', top: at.y + 'px', borderColor: A.color } }); layer.appendChild(r); el.classList.add('down'); await sleep(140); el.classList.remove('down'); setTimeout(() => r.remove(), 600); },
  };
}

/** Screen points (page px) for what an agent works on. */
function targetPoints(target) {
  const center = (sel, fx = 0.5, fy = 0.5) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width * fx, y: r.top + r.height * fy }; };
  const jitter = (p, d = 40) => p && { x: p.x + (Math.random() - 0.5) * d, y: p.y + (Math.random() - 0.5) * d };
  const p = store.project, main = mainTrack(p), clips = main ? trackClips(p, main.id) : [];
  const tl = (t, trackId = main?.id) => timelinePoint(t, trackId);
  let pts = [];
  switch (target) {
    case 'rail': pts = [center('#projrail', 0.5, 0.12)]; break;
    case 'media': pts = [center('.bin-drop'), center('#left .tab-body:not(.hidden)', 0.5, 0.6)]; break;
    case 'inspector': pts = [center('#right', 0.5, 0.3), center('#right', 0.5, 0.55)]; break;
    case 'addText': pts = [center('#timeline .add-text-btn'), jitter(center('.viewer-stage', 0.5, 0.35))]; break;
    case 'enhance': pts = [center('[data-pop="enhance"]') || center('.viewer-stage'), jitter(center('.viewer-stage'))]; break;
    case 'timelineSweep': case 'timelineClips': pts = clips.slice(0, 12).map((c) => tl(c.start + c.duration / 2)); break;
    case 'timelineCuts': pts = clips.slice(1, 13).map((c) => tl(c.start)); break;
    case 'timelineEnds': pts = [tl(clips[0]?.start || 0), tl(clips.length ? clipEnd(clips[clips.length - 1]) - 0.1 : 0)]; break;
    case 'timelineEnd': pts = [tl(clips.length ? clipEnd(clips[clips.length - 1]) - 0.2 : 0)]; break;
    case 'audioTrack': { const a = Object.values(p.clips).filter((c) => c.type === 'audio').slice(0, 4); pts = a.map((c) => tl(c.start + Math.min(c.duration / 2, 6), c.trackId)); break; }
    default: pts = [jitter(center('.viewer-stage', 0.4, 0.45), 120), jitter(center('.viewer-stage', 0.6, 0.55), 120)];
  }
  pts = pts.filter(Boolean);
  return pts.length ? pts : [center('.viewer-stage') || { x: innerWidth / 2, y: innerHeight / 2 }];
}
let tlMod = null; import('./timeline.js').then((m) => (tlMod = m));
const timelinePoint = (t, trackId) => tlMod?.screenPointAt?.(Math.max(0, t), trackId) || null;


// ── v2.8: cursors for the AI Agent panel (plan steps and chat edits) ──
let soloLayer = null, soloCursors = {}, soloTimer = 0;
/** Show an agent's cursor working on `target` (see targetPoints) while fn runs; returns fn's result. */
export async function withCursor(agentKey, target, label, fn) {
  const A = AGENTS[agentKey] || AGENTS.director;
  clearTimeout(soloTimer);
  if (!soloLayer) { soloLayer = h('div.agent-layer'); document.body.appendChild(soloLayer); soloCursors = {}; }
  const c = soloCursors[agentKey] ||= makeCursor(soloLayer, A);
  c.say(label); const pts = targetPoints(target);
  await c.moveTo(pts[0], 420); await c.click();
  let busy = true;
  const wander = (async () => { let i = 1; while (busy) { await c.moveTo(pts[i % pts.length], 600); if (busy && pts.length > 1) await c.click(); i++; await sleep(180); } })();
  try { return await fn(); }
  finally { busy = false; await wander; c.say(''); soloTimer = setTimeout(() => { soloLayer?.remove(); soloLayer = null; soloCursors = {}; }, 1500); }
}
