// 🎬 Director panel: one-click "make my video" — analyze a recording, let the built-in rules,
// a local GPU model or Claude (your own API key) plan the edit, then build it as a new project
// with title, hook, description, tags, chapters, thumbnail and Shorts picks.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import * as storage from '../core/storage.js';
import * as DIR from '../ai/director.js';
import { buildShort, fmtT } from '../ai/highlights.js';
import { openThumbnailMaker } from './thumbnail.js';
import { section, toast, selectEl, checkbox } from './common.js';
import { offlineOnly } from '../ai/offline.js';

let logEl, bar, busy = false, planBox, publishBox, ctx = null, plan = null;
const log = (m) => { logEl.textContent += (logEl.textContent ? '\n' : '') + m; logEl.scrollTop = 1e9; };
const stop = (el) => { el.addEventListener('keydown', (e) => e.stopPropagation()); return el; };
const copyBtn = (label, get) => h('button.btn.small', { onclick: async () => { await navigator.clipboard.writeText(get()).catch(() => {}); toast(`${label} copied`, 'ok'); } }, '📋 ' + label);

export function initDirectorPanel(el) {
  const O = { provider: 'rules', style: 'youtube', target: DIR.STYLES.youtube.target, brief: '', useTranscript: true, model: DIR.claudeKey.model() };
  logEl = h('div.log'); bar = h('i'); planBox = h('div'); publishBox = h('div');
  const src = h('select'); stop(src);
  const fill = () => { const vs = Object.values(store.project.assets).filter((a) => a.kind === 'video' && !a.internal); const cur = src.value; src.innerHTML = ''; if (!vs.length) src.appendChild(h('option', { value: '' }, '— import a recording —')); for (const a of vs) src.appendChild(h('option', { value: a.id, selected: a.id === cur }, `${a.name} (${fmtT(a.duration || 0)})`)); };
  const target = stop(h('input', { type: 'number', min: 10, step: 5, value: O.target, style: { width: '70px' }, onchange: (e) => (O.target = +e.target.value || O.target) }));
  const style = selectEl(Object.fromEntries(Object.entries(DIR.STYLES).map(([k, v]) => [k, v.label])), O.style, (v) => { O.style = v; O.target = DIR.STYLES[v].target; target.value = O.target; });
  const brief = stop(h('textarea', { rows: 2, placeholder: 'Optional brief, e.g. "Beginner-friendly Blender donut tutorial, keep it under 8 minutes, upbeat"', oninput: (e) => (O.brief = e.target.value) }));

  // provider settings
  const keyIn = stop(h('input', { type: 'password', placeholder: 'sk-ant-…', value: DIR.claudeKey.get() ? '••••••••••••' : '', autocomplete: 'off', style: { flex: 1 } }));
  const keyState = h('span.small.muted', DIR.claudeKey.get() ? 'key saved in this browser' : 'no key');
  const offNote = h('div.small.warn' + (offlineOnly() ? '' : '.hidden'), '🔒 Offline-only mode is on, so Claude is blocked and nothing leaves this device. Built-in rules and Local AI still work. To use your own Claude key, turn it off in ✨ AI › Built-in AI.');
  document.addEventListener('fc:offline', (e) => offNote.classList.toggle('hidden', !e.detail));
  const netNote = h('div.small.warn' + (navigator.onLine ? '.hidden' : ''), '✈ You are offline, so Claude cannot be reached. Plans use the built-in rules until the internet is back, then Claude is used again.');
  document.addEventListener('fc:connection', (e) => netNote.classList.toggle('hidden', e.detail.online));
  const claudeBox = h('div.claude-box.hidden', offNote, netNote,
    h('div.row', keyIn, h('button.btn.small', { onclick: () => { const v = keyIn.value.trim(); if (!v || v.startsWith('•')) return; DIR.claudeKey.set(v); keyIn.value = '••••••••••••'; keyState.textContent = 'key saved in this browser'; toast('API key saved locally', 'ok'); } }, 'Save'),
      h('button.btn.small', { onclick: () => { DIR.claudeKey.set(''); keyIn.value = ''; keyState.textContent = 'no key'; toast('API key removed'); } }, 'Forget')),
    h('div.row', selectEl(DIR.CLAUDE_MODELS, O.model, (v) => { O.model = v; DIR.claudeKey.setModel(v); }), keyState),
    h('div.small.warn', '⚠ Your key is stored only in this browser (localStorage) and sent straight to api.anthropic.com — anyone with access to this browser profile could read it. Usage is billed to your Anthropic account. Only text is sent (timestamps, highlight tags, transcript) — never your video or audio.'));
  const localBox = h('div.small.muted.hidden', `Runs ${DIR.LOCAL_MODEL} on your GPU via WebGPU. First use downloads ≈2 GB (cached afterwards). Nothing leaves your computer.`);
  const prov = selectEl({ rules: '⚙ Built-in rules (offline, instant)', local: '💻 Local AI on your GPU (WebGPU)', claude: '✳ Claude (optional, your own API key)' }, O.provider, (v) => { O.provider = v; claudeBox.classList.toggle('hidden', v !== 'claude'); localBox.classList.toggle('hidden', v !== 'local'); });

  const go = h('button.btn.ai', { style: { width: '100%', marginTop: '6px', padding: '8px' }, onclick: async () => {
    if (busy) return; const id = src.value; if (!id) { toast('Import a recording first'); return; }
    busy = true; logEl.textContent = ''; bar.style.width = '2%';
    try {
      ctx = await DIR.gatherContext(id, { useTranscript: O.useTranscript, log, onProgress: (f, m) => { bar.style.width = Math.round(f * 70) + '%'; if (m) bar.title = m; } });
      log(`${ctx.highlights.length} highlight(s), ${ctx.speech.length} speech region(s), ${ctx.sentences.length} sentence(s), ${ctx.chapters.length} topic(s)`);
      plan = await DIR.makePlan(ctx, { ...O, log, onProgress: (f, m) => { bar.style.width = Math.round(70 + f * 25) + '%'; if (m) log(m); } });
      bar.style.width = '100%'; log('✓ Plan ready'); renderPlan();
    } catch (e) { console.error(e); log('✗ ' + e.message); toast(e.message, 'err', 7000); }
    finally { busy = false; setTimeout(() => (bar.style.width = '0'), 1200); }
  } }, '🎬 Plan my edit');

  el.appendChild(h('div.tab-body',
    h('div.ai-hero', h('h3', '🎬 Smart Director'), h('div.small.muted', 'Turns a raw recording into a finished, editable video: picks what to keep, orders it, and writes the title, hook, description, tags and chapters.'),
      h('div.field', h('label', 'Recording'), src), h('div.field', h('label', 'Make a'), style), h('div.field', h('label', 'Target (s)'), target),
      brief, checkbox('Use speech transcript (better cuts & chapters; slower)', O.useTranscript, (v) => (O.useTranscript = v)),
      h('div.field', { style: { marginTop: '6px' } }, h('label', 'Brain'), prov), claudeBox, localBox, go, h('div.progress', bar), logEl),
    section('Plan', planBox, { key: 'dir-plan' }),
    section('Publish kit', publishBox, { key: 'dir-publish' })));
  store.on('project', (e) => { if (e?.reset || e?.final) { fill(); renderPublish(); } });
  fill(); renderPlan(); renderPublish();
}

function renderPlan() {
  planBox.innerHTML = '';
  if (!plan) { planBox.appendChild(h('div.small.faint', 'No plan yet.')); return; }
  const tot = plan.segments.reduce((s, x) => s + x.end - x.start, 0);
  planBox.append(
    h('div.plan-title', plan.title), plan.hook ? h('div.small', '🪝 ', h('i', plan.hook)) : null,
    h('div.small.muted', `${plan.segments.length} segment(s) · ${fmtT(tot)} of ${fmtT(ctx.duration)} · ${plan.chapters.length} chapter(s) · via ${plan.provider}`),
    h('div.plan-segs', plan.segments.slice(0, 80).map((s) => h('div.plan-seg' + (s.emphasis ? '.em' : ''), { title: s.label || '' }, `${fmtT(s.start)}–${fmtT(s.end)}`, s.label ? h('span.small.muted', ' ' + s.label) : null))),
    h('div.row', h('button.btn.primary', { style: { flex: 1 }, onclick: build }, '🏗 Build as new project'), h('button.btn.small', { onclick: () => { plan = null; renderPlan(); } }, 'Discard')));
}
async function build() {
  try {
    const p = await DIR.buildPlan(plan, ctx); p.publish.shortsSource = ctx.asset.id;
    await storage.saveProject(p); toast('Edit built — opening the new project…', 'ok');
    document.dispatchEvent(new CustomEvent('fc:openproject', { detail: p }));
  } catch (e) { console.error(e); toast(e.message, 'err', 6000); }
}
function renderPublish() {
  if (!publishBox) return; publishBox.innerHTML = ''; const P = store.project.publish;
  if (!P) { publishBox.appendChild(h('div.small.faint', 'Build a plan to get a title, description, tags, chapters and Shorts ideas. You can also make a thumbnail for any project:'), h('button.btn.small', { onclick: () => openThumbnailMaker() }, '🖼 Thumbnail maker')); return; }
  const ta = stop(h('textarea', { rows: 6, value: P.description })); ta.value = P.description;
  ta.addEventListener('change', () => store.commit('Edit description', (p) => (p.publish.description = ta.value)));
  const ti = stop(h('input', { type: 'text', value: P.title, style: { flex: 1 }, onchange: (e) => store.commit('Edit title', (p) => (p.publish.title = e.target.value)) }));
  publishBox.append(
    h('div.row', ti, copyBtn('Title', () => store.project.publish.title)),
    ta, h('div.row', copyBtn('Description', () => store.project.publish.description), copyBtn('Tags', () => (store.project.publish.tags || []).join(', '))),
    h('div.small.muted', 'Tags: ' + (P.tags || []).join(', ')),
    h('div.row', h('button.btn.small', { onclick: () => openThumbnailMaker({ t: P.thumbnailTime || 0, title: P.title }) }, `🖼 Thumbnail (best frame ${fmtT(P.thumbnailTime || 0)})`)),
    P.shorts?.length ? h('div', h('div.small.muted', { style: { marginTop: '6px' } }, 'Shorts ideas'), P.shorts.map((s) => h('div.row.short-row', h('span.small.grow', `📱 ${fmtT(s.start)}–${fmtT(s.end)} · ${s.hook}`), h('button.btn.small', { onclick: () => makeShort(s) }, 'Make')))) : null);
}
async function makeShort(s) {
  const P = store.project.publish; const aid = P.shortsSource; const src = store.project;
  if (!aid || !src.assets[aid]) { toast('Source recording not found in this project'); return; }
  try {
    const p = await buildShort(src, aid, { start: s.start, end: s.end, peak: (s.start + s.end) / 2, title: s.hook, score: 1 }, { layout: src.assets[aid].facecam ? 'stacked' : 'gameplay', facecam: src.assets[aid].facecam || null, hook: s.hook, slowmo: false });
    await storage.saveProject(p); toast('Short created — opening…', 'ok'); document.dispatchEvent(new CustomEvent('fc:openproject', { detail: p }));
  } catch (e) { toast(e.message, 'err'); }
}
