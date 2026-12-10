// @ts-check
// Review & comments: time-coded notes (with an optional drawing on the frame), replies and resolve.
// They live in project.comments (saved with the project, covered by undo). A review round trip needs no
// server: the editor exports the video + a small .fluxreview file; the reviewer opens the video in FluxCut,
// comments, and exports a .fluxreview back; Import review merges it (no duplicates, replies kept).
import { uid } from './util.js';

export const REVIEW_EXT = 'fluxreview';
export const COMMENT_COLORS = ['#f43f5e', '#f59e0b', '#22c55e', '#38bdf8', '#a78bfa', '#ffffff'];

export function ensureComments(p) { if (!Array.isArray(p.comments)) p.comments = []; return p.comments; }
export const sortedComments = (p) => [...(p.comments || [])].sort((a, b) => a.t - b.t || a.created - b.created);

/** New comment. drawing: [{ color, width, pts: [[x, y], …] }] with x, y as 0..1 of the frame. */
export function newComment({ t = 0, tEnd = null, author = 'Me', text = '', drawing = null, now = Date.now() } = {}) {
  return { id: uid('cmt'), t, tEnd, author, text, drawing: drawing?.length ? drawing : null, resolved: false, replies: [], created: now, updated: now };
}
export function newReply({ author = 'Me', text = '', now = Date.now() } = {}) { return { id: uid('rpl'), author, text, created: now }; }

/** Is the comment "at" time t (within half a frame, or inside its range)? */
export function commentAt(c, t, fps = 30) {
  const half = 0.5 / fps;
  return c.tEnd != null && c.tEnd > c.t ? t >= c.t - half && t <= c.tEnd + half : Math.abs(t - c.t) <= half;
}

/** Merge comments from a review (or another copy of the project) into `p`. Same id: the newer edit wins and
 *  replies are combined; deleted ids stay deleted. → { added, updated, replies } */
export function mergeComments(p, incoming, { deleted = [] } = {}) {
  const list = ensureComments(p), byId = new Map(list.map((c) => [c.id, c])), gone = new Set([...(p.deletedComments || []), ...deleted]);
  let added = 0, updated = 0, replies = 0;
  for (const raw of incoming || []) {
    if (!raw || typeof raw.id !== 'string' || !Number.isFinite(raw.t) || gone.has(raw.id)) continue;
    const c = clean(raw), have = byId.get(c.id);
    if (!have) { list.push(c); byId.set(c.id, c); added++; replies += c.replies.length; continue; }
    const ids = new Set(have.replies.map((r) => r.id));
    for (const r of c.replies) if (!ids.has(r.id)) { have.replies.push(r); ids.add(r.id); replies++; }
    have.replies.sort((a, b) => a.created - b.created);
    if ((c.updated || 0) > (have.updated || 0)) { Object.assign(have, { ...c, replies: have.replies }); updated++; }
  }
  return { added, updated, replies };
}
/** Only known fields, right types (a review file comes from someone else). */
function clean(c) {
  const s = (v, n = 4000) => String(v ?? '').slice(0, n), num = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
  const drawing = Array.isArray(c.drawing) ? c.drawing.slice(0, 200).map((st) => ({
    color: /^#[0-9a-f]{3,8}$/i.test(st?.color) ? st.color : '#f43f5e', width: Math.min(40, Math.max(1, num(st?.width, 4))),
    pts: (Array.isArray(st?.pts) ? st.pts : []).slice(0, 4000).filter((q) => Array.isArray(q) && Number.isFinite(+q[0]) && Number.isFinite(+q[1])).map((q) => [+q[0], +q[1]]),
  })).filter((st) => st.pts.length) : null;
  return {
    id: s(c.id, 64), t: Math.max(0, num(c.t)), tEnd: c.tEnd == null ? null : Math.max(0, num(c.tEnd)), author: s(c.author, 80) || 'Reviewer', text: s(c.text),
    drawing: drawing?.length ? drawing : null, resolved: !!c.resolved, created: num(c.created), updated: num(c.updated, num(c.created)),
    replies: (Array.isArray(c.replies) ? c.replies : []).filter((r) => r && typeof r.id === 'string').map((r) => ({ id: s(r.id, 64), author: s(r.author, 80) || 'Reviewer', text: s(r.text), created: num(r.created) })),
  };
}

/** The .fluxreview file: what a reviewer needs to comment on the exported video. */
export function reviewPackage(p, { author = '' } = {}) {
  return { fluxreview: 1, project: { id: p.id, name: p.name, fps: p.settings?.fps || 30, width: p.settings?.width, height: p.settings?.height }, from: author, exported: Date.now(), comments: p.comments || [], deleted: p.deletedComments || [] };
}
/** Parse a .fluxreview (throws a friendly error). */
export function parseReview(text) {
  let j; try { j = JSON.parse(text); } catch { throw new Error('This is not a review file'); }
  if (!j || j.fluxreview !== 1 || !Array.isArray(j.comments)) throw new Error('This is not a FluxCut review file');
  return j;
}

const tc = (t, fps) => { const f = Math.round(t * fps), fr = Math.round(fps); const ss = Math.floor(f / fr); return `${String(Math.floor(ss / 3600)).padStart(2, '0')}:${String(Math.floor(ss / 60) % 60).padStart(2, '0')}:${String(ss % 60).padStart(2, '0')}:${String(f % fr).padStart(2, '0')}`; };
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s; };
/** CSV for spreadsheets: one row per comment, replies joined. */
export function commentsCSV(p) {
  const fps = p.settings?.fps || 30;
  const rows = [['Timecode', 'End', 'Author', 'Comment', 'Status', 'Replies', 'Drawing']];
  for (const c of sortedComments(p)) rows.push([tc(c.t, fps), c.tEnd != null ? tc(c.tEnd, fps) : '', c.author, c.text, c.resolved ? 'Resolved' : 'Open', c.replies.map((r) => `${r.author}: ${r.text}`).join(' | '), c.drawing ? 'yes' : '']);
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
/** Timeline markers for open comments (skips times that already have a comment marker). */
export function commentsToMarkers(p, { includeResolved = false } = {}) {
  const have = new Set(p.markers.filter((m) => m.commentId).map((m) => m.commentId)); let n = 0;
  for (const c of sortedComments(p)) {
    if ((c.resolved && !includeResolved) || have.has(c.id)) continue;
    p.markers.push({ id: uid('mk'), time: c.t, type: 'marker', label: `${c.author}: ${c.text}`.slice(0, 80), color: '#38bdf8', commentId: c.id }); n++;
  }
  p.markers.sort((a, b) => a.time - b.time);
  return n;
}
