// 💬 Review panel: time-coded comments with drawings on the frame, replies, resolve, and a server-free review
// round trip (.fluxreview file). Comments also show as pins on the timeline ruler and drawings over the viewer.
import { h, fmtTC, downloadBlob } from '../core/util.js';
import { store } from '../core/store.js';
import { toast, modal } from './common.js';
import { ensureComments, sortedComments, newComment, newReply, mergeComments, reviewPackage, parseReview, commentsCSV, commentsToMarkers, commentAt, COMMENT_COLORS, REVIEW_EXT } from '../core/review.js';

const AUTHOR_KEY = 'fc-review-author';
export const reviewAuthor = () => localStorage.getItem(AUTHOR_KEY) || 'Me';
const stop = (el) => { el.addEventListener('keydown', (e) => e.stopPropagation()); return el; };

/** Drawing in progress for the next comment (strokes in 0..1 frame coords), shared with the viewer tool. */
export const draft = { strokes: [], color: COMMENT_COLORS[0], width: 4 };

export function initReviewPanel(el) {
  let filter = 'open';
  const authorIn = stop(h('input', { type: 'text', value: reviewAuthor(), placeholder: 'Your name', style: { flex: 1 }, onchange: (e) => localStorage.setItem(AUTHOR_KEY, e.target.value.trim() || 'Me') }));
  const textIn = stop(h('textarea', { rows: 3, placeholder: 'Comment at the playhead… (Ctrl+Enter to post)', style: { width: '100%', resize: 'vertical' } }));
  textIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); post(); } });
  const tcEl = h('b');
  const rangeCb = h('input', { type: 'checkbox', title: 'Comment covers the In → Out range' });
  const drawBtn = h('button.btn.small', { title: 'Draw on the frame in the viewer (D)', onclick: () => toggleDraw() }, '✏️ Draw');
  const swatches = h('div.row', { style: { gap: '3px' } }, COMMENT_COLORS.map((c) => h('button.ibtn', { title: 'Pen colour', style: { background: c, width: '16px', height: '16px', borderRadius: '50%', padding: 0, border: '2px solid transparent' }, onclick: (e) => { draft.color = c; for (const b of swatches.children) b.style.borderColor = 'transparent'; e.currentTarget.style.borderColor = '#fff'; } })));
  const clearDraw = h('button.btn.small', { title: 'Clear the drawing', onclick: () => { draft.strokes = []; store.setUI({ reviewDraft: Date.now() }); } }, '⌫');
  const list = h('div.review-list', { style: { flex: 1, overflow: 'auto', minHeight: '80px' } });
  const tabs = h('div.row', { style: { gap: '4px', margin: '6px 0' } });
  const fileIn = h('input', { type: 'file', accept: `.${REVIEW_EXT},application/json`, style: { display: 'none' }, onchange: async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) await importReview(f); } });

  function toggleDraw(on = store.ui.viewerTool !== 'draw') { store.setUI({ viewerTool: on ? 'draw' : null }); }
  function post() {
    const text = textIn.value.trim();
    if (!text && !draft.strokes.length) { toast('Write a comment or draw on the frame first'); textIn.focus(); return; }
    const p = store.project, t = rangeCb.checked && p.inPoint != null ? p.inPoint : store.ui.time;
    const tEnd = rangeCb.checked && p.outPoint != null && p.outPoint > t ? p.outPoint : null;
    const c = newComment({ t, tEnd, author: reviewAuthor(), text, drawing: draft.strokes.length ? structuredClone(draft.strokes) : null });
    store.commit('Add comment', (pp) => ensureComments(pp).push(c));
    textIn.value = ''; draft.strokes = []; if (store.ui.viewerTool === 'draw') toggleDraw(false);
    store.setUI({ reviewSel: c.id, reviewDraft: Date.now() });
  }
  const upd = (id, label, fn) => store.commit(label, (p) => { const c = (p.comments || []).find((x) => x.id === id); if (c) { fn(c, p); c.updated = Date.now(); } });
  function del(id) {
    store.commit('Delete comment', (p) => { p.comments = (p.comments || []).filter((x) => x.id !== id); (p.deletedComments ||= []).push(id); p.markers = p.markers.filter((m) => m.commentId !== id); });
  }
  async function importReview(f) {
    try {
      const j = parseReview(await f.text());
      let r;
      store.commit('Import review', (p) => { r = mergeComments(p, j.comments, { deleted: j.deleted }); });
      const other = j.project?.id && j.project.id !== store.project.id;
      toast(`Review from ${j.from || 'reviewer'}: ${r.added} new comment${r.added === 1 ? '' : 's'}, ${r.replies} repl${r.replies === 1 ? 'y' : 'ies'}${r.updated ? `, ${r.updated} updated` : ''}${other ? ' (made on the exported video)' : ''}`, 'ok', 6000);
      filter = 'open'; render();
    } catch (e) { toast(e.message, 'err'); }
  }
  function exportReview() {
    const p = store.project, j = reviewPackage(p, { author: reviewAuthor() });
    downloadBlob(new Blob([JSON.stringify(j, null, 1)], { type: 'application/json' }), `${(p.name || 'review').replace(/[^\w\- ]+/g, '').trim() || 'review'}.${REVIEW_EXT}`);
    toast('Review file saved. Send it with the exported video: the reviewer opens the video in FluxCut, comments here, and sends the file back', 'ok', 8000);
  }

  function card(c) {
    const p = store.project, fps = p.settings.fps, sel = store.ui.reviewSel === c.id;
    const replyIn = stop(h('input', { type: 'text', placeholder: 'Reply…', style: { flex: 1 } }));
    const sendReply = () => { const t = replyIn.value.trim(); if (!t) return; upd(c.id, 'Reply', (cc) => cc.replies.push(newReply({ author: reviewAuthor(), text: t }))); };
    replyIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendReply(); });
    const jump = () => { store.setTime(c.t); store.setUI({ reviewSel: c.id }); };
    return h('div.review-card' + (sel ? '.on' : '') + (c.resolved ? '.done' : ''), { style: { padding: '6px 8px', margin: '0 0 6px', borderRadius: '6px', background: sel ? 'rgba(139,124,246,0.18)' : 'rgba(255,255,255,0.04)', opacity: c.resolved ? 0.6 : 1, cursor: 'pointer' }, onclick: (e) => { if (!e.target.closest('button,input')) jump(); } },
      h('div.row', { style: { gap: '6px' } },
        h('span.small', { style: { color: '#38bdf8', fontFamily: '"Roboto Mono", monospace' } }, fmtTC(c.t, fps).slice(0, 8) + (c.tEnd != null ? ` → ${fmtTC(c.tEnd, fps).slice(0, 8)}` : '')),
        h('b.small.grow', c.author), c.drawing ? h('span.small', { title: 'Has a drawing on the frame' }, '✏️') : null,
        h('button.ibtn', { title: c.resolved ? 'Reopen' : 'Resolve', onclick: () => upd(c.id, c.resolved ? 'Reopen comment' : 'Resolve comment', (cc) => (cc.resolved = !cc.resolved)) }, c.resolved ? '↺' : '✓'),
        h('button.ibtn', { title: 'Delete comment', onclick: () => del(c.id) }, '🗑')),
      c.text ? h('div', { style: { whiteSpace: 'pre-wrap', margin: '3px 0', textDecoration: c.resolved ? 'line-through' : 'none' } }, c.text) : null,
      c.replies.map((r) => h('div.small', { style: { borderLeft: '2px solid rgba(255,255,255,0.15)', paddingLeft: '6px', margin: '2px 0 2px 6px' } }, h('b', r.author + ': '), r.text)),
      sel ? h('div.row', { style: { gap: '4px', marginTop: '4px' } }, replyIn, h('button.btn.small', { onclick: sendReply }, 'Reply')) : null);
  }
  function render() {
    const p = store.project, all = sortedComments(p), open = all.filter((c) => !c.resolved);
    const shown = filter === 'open' ? open : filter === 'done' ? all.filter((c) => c.resolved) : all;
    tabs.replaceChildren(...[['open', `Open (${open.length})`], ['done', `Resolved (${all.length - open.length})`], ['all', 'All']].map(([k, l]) => h('button.btn.small' + (filter === k ? '.primary' : ''), { onclick: () => { filter = k; render(); } }, l)));
    list.replaceChildren(...(shown.length ? shown.map(card) : [h('div.muted.small', { style: { padding: '16px 4px', textAlign: 'center' } }, all.length ? 'Nothing here.' : 'No comments yet. Park the playhead on a frame, write a note (and draw on the frame if it helps), then Post. Pins show on the timeline ruler.')]));
    drawBtn.classList.toggle('on', store.ui.viewerTool === 'draw');
    drawBtn.textContent = store.ui.viewerTool === 'draw' ? '✏️ Drawing… (click to stop)' : draft.strokes.length ? `✏️ Draw (${draft.strokes.length})` : '✏️ Draw';
  }
  const setTC = () => { tcEl.textContent = fmtTC(store.ui.time, store.project.settings.fps).slice(0, 8); };

  el.append(
    h('div', { style: { padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px', height: '100%', boxSizing: 'border-box' } },
      h('div.row', { style: { gap: '6px' } }, h('span.small.muted', 'Name'), authorIn),
      h('div.small.muted', 'New comment at ', tcEl),
      textIn,
      h('div.row.wrap', { style: { gap: '6px' } }, drawBtn, swatches, clearDraw),
      h('div.row', { style: { gap: '6px' } }, h('label.small.row', { style: { gap: '4px' } }, rangeCb, 'In → Out range'), h('span.grow'), h('button.btn.primary.small', { onclick: post }, 'Post')),
      tabs, list,
      h('div.row.wrap', { style: { gap: '4px', borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '6px' } },
        h('button.btn.small', { title: `Save the comments as a .${REVIEW_EXT} file to send with the exported video`, onclick: exportReview }, '📤 Send for review'),
        h('button.btn.small', { title: 'Merge comments from a reviewer’s file', onclick: () => fileIn.click() }, '📥 Import review'),
        h('button.btn.small', { title: 'Spreadsheet of all comments', onclick: () => { downloadBlob(new Blob([commentsCSV(store.project)], { type: 'text/csv' }), `${store.project.name || 'comments'} comments.csv`); } }, 'CSV'),
        h('button.btn.small', { title: 'Add a timeline marker for every open comment', onclick: () => { let n = 0; store.commit('Comments to markers', (p) => (n = commentsToMarkers(p))); toast(n ? `${n} marker${n === 1 ? '' : 's'} added` : 'Every open comment already has a marker', 'ok'); } }, '→ Markers'),
        h('button.btn.small', { title: 'How a review works', onclick: () => modal('How a review works', h('div', { style: { lineHeight: 1.5 } },
          h('p', '1. Export the video (File › Export) and click 📤 Send for review. Send both files to the reviewer.'),
          h('p', '2. The reviewer opens FluxCut, imports the video, comments in this 💬 Review tab (drawing on the frame if they like) and clicks 📤 Send for review to save their file.'),
          h('p', '3. You click 📥 Import review: their comments and replies are merged into yours, no duplicates. Nothing is uploaded anywhere.'))) }, '?')),
      fileIn));

  store.on('project', (e) => { if (!e || e.reset || e.final || !store.inGesture) render(); });
  store.on('history', render);
  store.on('ui', (u) => { if (u && ('viewerTool' in u || 'reviewSel' in u || 'reviewDraft' in u)) render(); });
  store.on('time', setTC);
  setTC(); render();
}

/** Strokes to paint over the viewer at time t: the draft, and drawings of comments at this frame or selected. */
export function reviewStrokes(t) {
  const p = store.project, out = [];
  if (draft.strokes.length) out.push(...draft.strokes);
  for (const c of p.comments || []) if (c.drawing && (store.ui.reviewSel === c.id ? commentAt(c, t, p.settings.fps) || Math.abs(t - c.t) < 1 : commentAt(c, t, p.settings.fps))) out.push(...c.drawing);
  return out;
}
