// @ts-check
// Pure decisions for the WebGPU renderer (no GPU calls, tested in Node):
// which clips / effects / transitions run on the GPU, blend-mode codes, and the matrix that places a clip.
import { EFFECT_DEFS } from '../../core/defs.js';
import { gradeOnGpu } from '../grade.js';
import { has3D } from '../../core/space3d.js';

/** Effects with a WGSL version (engine/gpu/wgsl.js). Any other effect sends its clip down the Canvas path. */
export const GPU_FX = new Set(['color', 'cst', 'wheels', 'hsl', 'lut', 'chromaKey', 'curves', 'qualifier', 'cornerPin', 'sharpen', 'enhance',
  'vignette', 'grain', 'glitch', 'spotlight', 'magnifier', 'chromaticFx', 'lensDistortFx', 'radialBlurFx', 'gaussianBlur']);
/** Transitions with a WGSL version. Others are mixed on the Canvas path and uploaded. */
export const GPU_TRANSITIONS = new Set(['dissolve', 'dipBlack', 'dipWhite', 'flash', 'wipeLeft', 'wipeRight', 'wipeUp', 'wipeDown', 'circle',
  'slideLeft', 'slideRight', 'slideUp', 'slideDown', 'pushLeft', 'pushRight', 'pushUp', 'pushDown', 'zoomIn', 'zoomOut', 'spin', 'diamond', 'clockWipe', 'lumaWipe']);

/** Blend mode → shader code. 0 = normal (hardware blending), 99 = add. */
export const BLEND_CODE = { normal: 0, multiply: 1, screen: 2, overlay: 3, darken: 4, lighten: 5, colorDodge: 6, colorBurn: 7, hardLight: 8, softLight: 9,
  difference: 10, exclusion: 11, hue: 12, saturation: 13, color: 14, luminosity: 15, add: 99 };
export const blendCode = (b) => BLEND_CODE[b] ?? 0;

/**
 * How a clip is drawn on the GPU path:
 *  'gpu'  – source uploaded, its effect stack run in WGSL, placed by the compositor
 *  'cpu'  – drawn by the Canvas renderer into a transparent frame-sized layer, then uploaded (masks, track
 *           mattes, motion blur, unported effects, adjustment layers with unported effects…)
 *  'skip' – disabled / nothing to draw
 * @param {import('../../../types/fluxcut').Clip} clip
 */
export function clipRoute(clip) {
  if (clip.enabled === false) return 'skip';
  if (clip.type === 'adjustment') return clip.effects.every((f) => !f.enabled || EFFECT_DEFS[f.type]?.motion || GPU_FX.has(f.type)) ? 'gpu' : 'cpu';
  if (clip.type === 'compound' || clip.type === 'multicam') return 'cpu'; // nested timelines render through the Canvas path
  if (clip.motionBlur?.on || clip.masks?.length || clip.mask) return 'cpu';
  if (has3D(clip) || clip.frame) return 'cpu'; // frames are clipped to their shape by the Canvas renderer // perspective mesh (core/space3d.js) is drawn by the Canvas renderer
  if (clip.grade && !gradeOnGpu(clip.grade)) return 'cpu';
  for (const f of clip.effects) {
    if (!f.enabled) continue;
    if (f.type === 'trackMatte') return 'cpu';
    if (EFFECT_DEFS[f.type]?.motion) { if (f.type === 'animIn' || f.type === 'animOut' || f.type === 'combo') { if (!PURE_MOTION.has(f.data?.style || 'fade')) return 'cpu'; } continue; }
    if (!GPU_FX.has(f.type)) return 'cpu';
  }
  return 'gpu';
}
// clip animations that only move / scale / fade (others flash, glitch, wipe or blur the pixels)
const PURE_MOTION = new Set(['fade', 'zoomIn', 'zoomOut', 'slideLeft', 'slideRight', 'slideUp', 'slideDown', 'spin', 'bounce', 'pop', 'swing', 'rise', 'drop',
  'twist', 'shakeIn', 'jelly', 'rollLeft', 'rollRight', 'zoomSpin', 'elastic', 'squash', 'stretchIn', 'skate', 'slideBounce', 'tilt', 'fallIn', 'grow',
  'swingDoor', 'tumble', 'cubeTurn', 'foldIn', 'earthquake', 'wobbleIn', 'flipX', 'flipY', 'turn3d',
  'pendulum', 'swingDrop', 'zoomBeat', 'pushIn', 'smaller', 'spinFall', 'fallRight', 'rock', 'jellyLoop', 'stretch', 'flipLoop', 'heartbeat', 'camPan', 'camOrbit',
  'shakeLoop', 'floatSpin', 'spinLoop', 'breathe', 'hover', 'wave', 'wobble', 'tiltLoop', 'popLoop', 'zigzag', 'figure8', 'swingWide', 'dutch', 'kenBurnsIn',
  'kenBurnsOut', 'panLeft', 'panRight', 'panUp', 'zoomInSlow', 'zoomOutSlow', 'earthquakeLoop', 'dropBounce', 'riseAway', 'shrinkAway']);

/** Renderer preference: 'auto' | 'webgpu' | 'compatible' (localStorage fc-renderer). */
export function useGpu(pref, ready) { return pref !== 'compatible' && ready; }

/**
 * 3×3 matrix (column-major, padded to 3 vec4 for WGSL) taking clip-local px to clip space (-1..1, y up)
 * for an output of outW×outH px. m = clipMatrix (project px, origin at frame centre), scale = output px per project px.
 * (cx, cy) = where the project's centre lands, in output px (default: the middle of the output).
 * @param {number[]} m [a,b,c,d,e,f] @param {number} scale @param {number} outW @param {number} outH @param {number} [cx] @param {number} [cy]
 */
export function ndcMatrix(m, scale, outW, outH, cx = outW / 2, cy = outH / 2) {
  // project px → output px: m(p)*scale + (cx, cy); output px → NDC: x/outW*2-1, 1-y/outH*2
  const sx = (2 * scale) / outW, sy = (-2 * scale) / outH;
  const [a, b, c, d, e, f] = m;
  return new Float32Array([a * sx, b * sy, 0, 0, c * sx, d * sy, 0, 0, e * sx + (2 * cx) / outW - 1, f * sy + 1 - (2 * cy) / outH, 1, 0]);
}
/** Apply ndcMatrix (as built above) to a point — used by tests. */
export const applyNdc = (M, x, y) => [M[0] * x + M[4] * y + M[8], M[1] * x + M[5] * y + M[9]];

/** Separable blend functions B(cb, cs), mirrored in WGSL — used by the parity tests. */
export function blendChannel(code, cb, cs) {
  switch (code) {
    case 1: return cb * cs;
    case 2: return cb + cs - cb * cs;
    case 3: return blendChannel(8, cs, cb);
    case 4: return Math.min(cb, cs);
    case 5: return Math.max(cb, cs);
    case 6: return cb === 0 ? 0 : cs >= 1 ? 1 : Math.min(1, cb / (1 - cs));
    case 7: return cb >= 1 ? 1 : cs <= 0 ? 0 : 1 - Math.min(1, (1 - cb) / cs);
    case 8: return cs <= 0.5 ? cb * 2 * cs : blendChannel(2, cb, 2 * cs - 1);
    case 9: { if (cs <= 0.5) return cb - (1 - 2 * cs) * cb * (1 - cb); const d = cb <= 0.25 ? ((16 * cb - 12) * cb + 4) * cb : Math.sqrt(cb); return cb + (2 * cs - 1) * (d - cb); }
    case 10: return Math.abs(cb - cs);
    case 11: return cb + cs - 2 * cb * cs;
    default: return cs;
  }
}
/** W3C compositing of one premultiplied pixel: src (unpremultiplied rgb + alpha) over backdrop (premultiplied). */
export function compositePixel(code, src, as, dst) {
  const ab = dst[3], Cb = ab > 0 ? [dst[0] / ab, dst[1] / ab, dst[2] / ab] : [0, 0, 0];
  if (code === 99) return [0, 1, 2].map((i) => Math.min(1, src[i] * as + dst[i])).concat(Math.min(1, as + ab));
  const out = [0, 1, 2].map((i) => src[i] * as * (1 - ab) + dst[i] * (1 - as) + as * ab * blendChannel(code, Cb[i], src[i]));
  return out.concat(as + ab * (1 - as));
}
