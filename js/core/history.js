// Patch-based undo history. Each history entry stores only what changed (a forward patch to redo
// and a reverse patch to undo) instead of a full copy of the project, so long editing sessions with
// big projects (thousands of caption words, keyframes, image documents) stay light on memory.
// A patch is a list of ops on disjoint paths: { p: [key, key, ...], v: value } or { p, d: 1 } (delete).

const isObj = (v) => v !== null && typeof v === 'object';
const isView = (v) => ArrayBuffer.isView(v);

/** Deep copy with structured-clone semantics (falls back to JSON for odd values). */
export function clone(v) {
  if (!isObj(v)) return v;
  try { return structuredClone(v); } catch { return JSON.parse(JSON.stringify(v)); }
}

function sameView(a, b) {
  if (a.constructor !== b.constructor || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && !(a[i] !== a[i] && b[i] !== b[i])) return false;
  return true;
}

/** Ops that turn `a` into `b` (fwd) and back (rev). Neither input is modified. */
export function diff(a, b, path = [], fwd = [], rev = []) {
  walk(a, b, path, fwd, rev);
  return { fwd, rev };
}

function walk(a, b, path, fwd, rev) {
  if (Array.isArray(a)) {
    if (a.length !== b.length) { fwd.push({ p: path, v: clone(b) }); rev.push({ p: path, v: clone(a) }); return; }
    for (let i = 0; i < a.length; i++) cmp(a[i], b[i], path.concat(i), fwd, rev);
    return;
  }
  for (const k in a) {
    if (a[k] === undefined || b[k] !== undefined) continue;
    const p = path.concat(k); fwd.push({ p, d: 1 }); rev.push({ p, v: clone(a[k]) });
  }
  for (const k in b) {
    const y = b[k]; if (y === undefined) continue;
    if (a[k] === undefined) { const p = path.concat(k); fwd.push({ p, v: clone(y) }); rev.push({ p, d: 1 }); continue; }
    cmp(a[k], y, path.concat(k), fwd, rev);
  }
}

function cmp(x, y, path, fwd, rev) {
  if (x === y) return;
  const ox = isObj(x), oy = isObj(y);
  if (ox && oy) {
    if (isView(x) || isView(y)) { if (isView(x) && isView(y) && sameView(x, y)) return; }
    else if (Array.isArray(x) === Array.isArray(y) && Object.getPrototypeOf(x) === Object.getPrototypeOf(y)) { walk(x, y, path, fwd, rev); return; }
  } else if (!ox && !oy && x !== x && y !== y) return; // NaN === NaN for our purposes
  fwd.push({ p: path, v: clone(y) }); rev.push({ p: path, v: clone(x) });
}

/** Apply ops to `root` in place. Values are copied, so the patch can be applied again later. */
export function applyPatch(root, ops) {
  for (const o of ops) {
    let t = root; const n = o.p.length;
    for (let i = 0; i < n - 1 && t; i++) t = t[o.p[i]];
    if (!isObj(t)) continue; // parent vanished (changed outside history): skip rather than crash
    const k = o.p[n - 1];
    if (o.d) { if (Array.isArray(t) && typeof k === 'number') t.splice(k, 1); else delete t[k]; }
    else t[k] = clone(o.v);
  }
  return root;
}

/** Rough size of a patch in bytes (for the History panel). */
export function patchBytes(ops) {
  let n = 0;
  for (const o of ops) { n += 16 + o.p.join('.').length; if (!o.d) { try { n += JSON.stringify(o.v)?.length || 4; } catch { n += 64; } } }
  return n;
}
