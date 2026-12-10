// @ts-check
// Type fixture (never shipped): `npm run typecheck` fails if the factories or a saved project drift from types/fluxcut.d.ts.
import { newProject, newClip, newTrack, newEffect } from '../js/core/model.js';
import { newComment } from '../js/core/review.js';

/** @type {import('./fluxcut').Project} */
const p = newProject('Fixture');
/** @type {import('./fluxcut').Clip} */
const c = newClip('video', { trackId: p.tracks[2].id, start: 1, duration: 4 });
c.effects.push(newEffect('glowFx'));
c.props.scaleX.k.push({ t: 0, v: 100, ease: 'bezier', bz: [0.42, 0, 0.58, 1] });
c.props.opacity.expr = 'value * (0.5 + audio)';
c.label = 'green';
c.grade = { nodes: [{ id: 'n1', kind: 'corrector', enabled: true, params: { lift: [0, 0, 0, 0], offset: [0, 0, 0, 0] } }], edges: [['in', 'n1']], out: 'n1' };
p.clips[c.id] = c;
p.tracks.push(newTrack('audio', 'A3'));
p.comments = [newComment({ t: 2, text: 'logo too small', author: 'Me' })];
/** @type {import('./fluxcut').CompoundEntry} */
const vertical = { id: 'tl_v', name: 'Vertical cut', timeline: true, tracks: [newTrack('video', 'V1')], clips: {}, duration: 0, markers: [], width: 1080, height: 1920, aspect: '9:16' };
p.compounds = { [vertical.id]: vertical, tl_main: { id: 'tl_main', name: 'Main', timeline: true, tracks: null, clips: null, duration: 0 } };
p.timelines = [{ id: 'tl_main', name: 'Main' }, { id: vertical.id, name: vertical.name }];
p.activeTimeline = 'tl_main';
export default p;
