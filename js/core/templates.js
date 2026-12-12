// Video templates (v2.2, Canva-style): ready-made edits made of scenes. Each scene is a background on the main
// track, a frames layout (core/frames.js) and titles, with entrance animations and a dissolve between scenes.
// Text sizes and places are fractions of the frame, so a template fits any frame size. Applying one adds ordinary
// clips (one undo step): empty frames to drop media on, titles to retype.
import { store } from './store.js';
import { newClip, newTrack, newEffect, projectDuration } from './model.js';
import { ASPECTS } from './defs.js';
import { layoutBoxes, makeFrameClip, LAYOUTS } from './frames.js';
import { mainTrack } from './connect.js';

// t(content, y, size, extra): text at y (fraction of height from the centre), size (fraction of height)
const t = (content, y, size, o = {}) => ({ content, y, size, ...o });
const TITLE = { font: 'Bebas Neue', weight: 400, color: '#ffffff', shadow: 18, shadowColor: '#00000088', letterSpacing: 4, animIn: 'rise', animOut: 'fade' };
const SERIF = { font: 'Playfair Display', weight: 800, color: '#1f1b16', animIn: 'fade', animOut: 'fade' };
const SANS = { font: 'Poppins', weight: 600, color: '#1f1b16', animIn: 'slideUp', animOut: 'fade' };
const FUN = { font: 'Luckiest Guy', weight: 400, color: '#ffffff', stroke: '#e11d74', strokeWidth: 8, animIn: 'pop', animOut: 'fade' };

export const TEMPLATES = [
  { key: 'travel', name: 'Travel vlog', aspect: '16:9', scenes: [
    { duration: 4, layout: 'full', frameAnim: 'zoomOut', combo: 'kenBurnsIn', texts: [t('SUMMER ESCAPE', -0.04, 0.2, TITLE), t('a week by the sea', 0.12, 0.055, { ...TITLE, font: 'Poppins', weight: 500, letterSpacing: 2 })] },
    { duration: 4, layout: 'cols3', bg: '#f4f1ea', frameAnim: 'slideUp', texts: [] },
    { duration: 4, layout: 'big2', bg: '#f4f1ea', frameAnim: 'zoomIn', texts: [t('DAY ONE', 0.36, 0.09, { ...TITLE, color: '#ffffff' })] },
    { duration: 3, bg: '#101014', texts: [t('Thanks for watching', -0.05, 0.1, { ...SERIF, color: '#ffffff' }), t('SUBSCRIBE FOR MORE', 0.1, 0.045, { ...SANS, color: '#ffd400', letterSpacing: 3 })] },
  ] },
  { key: 'collage', name: 'Photo collage', aspect: '16:9', scenes: [
    { duration: 5, layout: 'grid4', bg: '#ffffff', frameAnim: 'pop', texts: [t('OUR MEMORIES', 0, 0.09, { ...SANS, color: '#1f1b16', bg: '#ffffff', bgOpacity: 92, weight: 700, letterSpacing: 4 })] },
    { duration: 5, layout: 'polaroids', bg: '#efe7dc', frameAnim: 'drop', texts: [t('2026', 0.4, 0.08, { ...SERIF })] },
  ] },
  { key: 'story', name: 'Story · 3 photos', aspect: '9:16', scenes: [
    { duration: 3, layout: 'full', frameAnim: 'zoomOut', texts: [t('NEW DROP', -0.36, 0.075, TITLE), t('this week only', -0.3, 0.03, { ...TITLE, font: 'Poppins', weight: 500, letterSpacing: 1 })] },
    { duration: 3, layout: 'stack2', bg: '#ffffff', frameAnim: 'slideLeft', texts: [] },
    { duration: 3, layout: 'full', shape: 'arch', size: [0.78, 0.55], bg: '#f2e8dc', frameAnim: 'rise', texts: [t('Swipe up', 0.38, 0.04, { ...SANS, color: '#7c4a2d' })] },
  ] },
  { key: 'beforeafter', name: 'Before & after', aspect: '16:9', scenes: [
    { duration: 5, layout: 'split2', bg: '#111111', frameAnim: 'fade', texts: [t('BEFORE', 0.4, 0.06, { ...TITLE, x: -0.25 }), t('AFTER', 0.4, 0.06, { ...TITLE, x: 0.25 })] },
  ] },
  { key: 'promo', name: 'Product promo', aspect: '1:1', scenes: [
    { duration: 3, layout: 'full', shape: 'circle', size: [0.62, 0.62], bg: '#ffe8d6', frameAnim: 'pop', combo: 'float3d', texts: [t('NEW', -0.4, 0.08, { ...SANS, color: '#e11d48', weight: 800, letterSpacing: 6 }), t('Your product name', 0.4, 0.07, { ...SERIF })] },
    { duration: 3, layout: 'big2', bg: '#ffe8d6', frameAnim: 'slideUp', texts: [] },
    { duration: 3, bg: '#e11d48', texts: [t('SHOP NOW', -0.03, 0.14, { ...TITLE, shadow: 0 }), t('link in bio', 0.12, 0.045, { ...SANS, color: '#ffffff' })] },
  ] },
  { key: 'birthday', name: 'Birthday card', aspect: '16:9', scenes: [
    { duration: 5, layout: 'full', shape: 'heart', size: [0.42, 0.62], bg: '#ffe3ef', frameAnim: 'pop', combo: 'heartbeat', texts: [t('Happy Birthday!', -0.38, 0.11, FUN), t('love, from all of us', 0.42, 0.045, { ...SANS, color: '#be185d' })] },
  ] },
];

/** Plan of a scene in project px (pure, tested): background, frame boxes, text clips. */
export function sceneBoxes(scene, W, H) {
  const boxes = scene.layout ? layoutBoxes(scene.layout, W, H) : [];
  if (scene.size && boxes.length === 1) { boxes[0].w = Math.round(scene.size[0] * Math.min(W, H)); boxes[0].h = Math.round(scene.size[1] * H); }
  if (scene.shape) for (const b of boxes) b.shape = scene.shape;
  const texts = (scene.texts || []).map((x) => ({ ...x, px: Math.round((x.x || 0) * W), py: Math.round(x.y * H), sizePx: Math.round(x.size * H) }));
  return { boxes, texts };
}

/**
 * Add a template's scenes after the end of the timeline (sets the frame size first if the project is empty).
 * assetIds fill the frames in order. Returns { scenes, frames, empty, ids }.
 */
export function applyTemplate(key, { assetIds = [] } = {}) {
  const T = TEMPLATES.find((x) => x.key === key); if (!T) throw new Error('Unknown template');
  const out = { scenes: T.scenes.length, frames: 0, empty: 0, ids: [] };
  store.commit(`Template: ${T.name}`, (p) => {
    if (!Object.keys(p.clips).length && ASPECTS[T.aspect]) { const [w, hh] = ASPECTS[T.aspect]; p.settings.aspect = T.aspect; p.settings.width = w; p.settings.height = hh; }
    const W = p.settings.width, H = p.settings.height;
    let main = mainTrack(p); if (!main) { main = newTrack('video', 'V1'); p.tracks.unshift(main); }
    let at = projectDuration(p);
    const levels = []; // tracks above the main one, made as needed and reused by every scene
    const level = (i) => { while (levels.length <= i) { const tr = newTrack('video', `V${p.tracks.filter((x) => x.kind === 'video').length + 1}`); p.tracks.splice(0, 0, tr); levels.push(tr); } return levels[i]; };
    let ai = 0;
    T.scenes.forEach((S, si) => {
      const { boxes, texts } = sceneBoxes(S, W, H), d = S.duration;
      const fullFrame = boxes.length === 1 && !S.shape && !S.size;
      // main track: the background, or (for a full-frame scene) the picture itself
      let baseId;
      if (fullFrame) {
        const a = assetIds[ai] ? p.assets[assetIds[ai]] : null; if (a) ai++;
        const c = makeFrameClip(p, { trackId: main.id, start: at, duration: d, box: boxes[0], shape: 'rect', asset: a, name: `Scene ${si + 1}` });
        decorate(c, S); p.clips[c.id] = c; baseId = c.id; out.frames++; if (!a) out.empty++;
      } else {
        const bg = newClip('solid', { trackId: main.id, start: at, duration: d, name: `Scene ${si + 1}`, color: S.bg || '#f4f1ea' }); bg.solid = { color: S.bg || '#f4f1ea' };
        p.clips[bg.id] = bg; baseId = bg.id;
        boxes.forEach((b, bi) => {
          const a = assetIds[ai] ? p.assets[assetIds[ai]] : null; if (a) ai++;
          const c = makeFrameClip(p, { trackId: level(bi).id, start: at, duration: d, box: b, shape: b.shape, asset: a, name: `Scene ${si + 1} · frame ${bi + 1}` });
          decorate(c, S, bi); p.clips[c.id] = c; out.ids.push(c.id); out.frames++; if (!a) out.empty++;
        });
      }
      if (si > 0) p.clips[baseId].transitionIn = { type: 'dissolve', duration: 0.5 };
      out.ids.push(baseId);
      texts.forEach((x, ti) => {
        const { content, px, py, sizePx, x: _x, y: _y, size: _s, ...style } = x;
        const c = newClip('text', { trackId: level(boxes.length + ti).id, start: at + 0.2, duration: d - 0.2, name: content.split('\n')[0], text: { ...style, content, size: sizePx } });
        c.props.x.v = px; c.props.y.v = py; p.clips[c.id] = c; out.ids.push(c.id);
      });
      at += d;
    });
  });
  return out;
}
/** Entrance animation (staggered per frame) and an optional loop. */
function decorate(c, S, i = 0) {
  if (S.frameAnim) { const fx = newEffect('animIn'); fx.data.style = S.frameAnim; if (fx.params.dur) fx.params.dur.v = 0.6 + i * 0.12; c.effects.push(fx); }
  if (S.combo) { const fx = newEffect('combo'); fx.data.style = S.combo; c.effects.push(fx); }
}
export { LAYOUTS };
