// File › Import timeline: open an edit made in Premiere, Resolve, Final Cut or any OTIO / EDL tool as a new project.
// Shows what the timeline needs, lets you pick the media files it uses (or skip them: they come in offline and
// can be relinked later from Media), then opens the result as its own project.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import { modal, toast } from './common.js';
import { importFile } from '../engine/media.js';
import { parseTimeline, buildProject, assetLookup, mediaList, TIMELINE_EXT } from '../engine/interchangeImport.js';

const FORMAT = { fcpxml: 'Final Cut / Resolve (FCPXML)', xmeml: 'Premiere XML', otio: 'OpenTimelineIO', edl: 'EDL (CMX 3600)' };
export const isTimelineFile = (f) => TIMELINE_EXT.test(f?.name || '');

async function pickTimeline() {
  const i = h('input', { type: 'file', accept: '.fcpxml,.xml,.otio,.edl', style: { display: 'none' } });
  document.body.appendChild(i);
  const f = await new Promise((r) => { i.onchange = () => r(i.files[0] || null); i.addEventListener('cancel', () => r(null)); i.click(); });
  i.remove(); return f;
}
const pickMedia = () => new Promise((r) => {
  const i = h('input', { type: 'file', multiple: true, accept: 'video/*,audio/*,image/*,.mov,.mxf', style: { display: 'none' } });
  document.body.appendChild(i); i.onchange = () => { r([...i.files]); i.remove(); }; i.addEventListener('cancel', () => { r([]); i.remove(); }); i.click();
});

/** Import a timeline file (asks for one when none is given). */
export async function importTimelineDialog(file = null) {
  file ||= await pickTimeline(); if (!file) return false;
  let parsed;
  try { parsed = parseTimeline(await file.text(), file.name, { fps: store.project.settings.fps }); }
  catch (e) { toast(`Could not read ${file.name}: ${e.message}`, 'err', 7000); return false; }
  const { ir, format } = parsed;
  const clips = ir.tracks.reduce((n, t) => n + t.items.length, 0);
  if (!clips) { toast(`${file.name} has no clips that FluxCut can use`, 'warn', 5000); return false; }
  const added = []; // assets brought in from the PC in this dialog
  const lookup = () => assetLookup([...Object.values(store.project.assets), ...added]);
  const list = h('div.import-media', { style: { maxHeight: '220px', overflow: 'auto', margin: '6px 0', fontSize: '12px' } });
  const status = h('div.small');
  const refresh = () => {
    const look = lookup(), need = mediaList(ir);
    const found = need.filter((m) => look(m.file, m.kind));
    status.textContent = `${clips} clip${clips === 1 ? '' : 's'} on ${ir.tracks.length} track${ir.tracks.length === 1 ? '' : 's'} · ${need.length} media file${need.length === 1 ? '' : 's'}: ${found.length} found, ${need.length - found.length} missing`;
    list.replaceChildren(...need.map((m) => h('div.row', { style: { gap: '6px', padding: '2px 0' } },
      h('span', { style: { width: '18px' } }, look(m.file, m.kind) ? '✅' : '⚠️'),
      h('span', { style: { flex: '1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: m.file }, m.file),
      h('span.faint', m.kind))));
  };
  refresh();
  const body = h('div',
    h('div', h('b', ir.name), h('span.faint', ` · ${FORMAT[format]} · ${Math.round(ir.width)}×${Math.round(ir.height)} · ${(+ir.fps).toFixed(2).replace(/\.00$/, '')} fps`)),
    status, list,
    h('div.small.muted', 'Files are matched by name. Pick the ones marked ⚠️ now, or import without them: they show as offline in Media, and you can relink them any time.'));
  const go = await modal('Import timeline', body, [
    { label: 'Cancel', value: false },
    { label: '📂 Choose media files…', onClick: async () => {
      const files = await pickMedia();
      for (const f of files) {
        try { toast(`Importing ${f.name}…`); const a = await importFile(f, { handle: f._handle || null }); added.push(a); }
        catch (e) { toast(`${f.name}: ${e.message}`, 'err', 5000); }
      }
      refresh(); return false; // keep the dialog open
    } },
    { label: 'Import as new project', primary: true, value: true },
  ], { width: '520px' });
  if (!go) return false;
  const { project, missing, count } = buildProject(ir, lookup());
  const { openImportedProject } = await import('./projects.js');
  await openImportedProject(project);
  toast(`Imported “${project.name}”: ${count} clip${count === 1 ? '' : 's'}${missing.length ? ` · ${missing.length} file${missing.length === 1 ? '' : 's'} offline (relink them in Media)` : ''}`, missing.length ? 'warn' : 'ok', 7000);
  return true;
}
