// Design library: thousands of ready-made animated text designs, built from looks (outline, 3D, neon,
// gradient, mosaic…) × color palettes × fonts × animations. Design #n is always the same design, so
// nothing has to be stored; a design becomes a normal text preset the moment it is used.
import { TEXT_PRESETS } from './defs.js';

const PALETTES = [
  { name: 'Sunset', tags: 'orange pink warm', a: '#ff7a18', b: '#ff3d77', c: '#ffe29f', d: '#3a0b2e' },
  { name: 'Ocean', tags: 'blue sea water cool', a: '#00b4d8', b: '#0077b6', c: '#caf0f8', d: '#03045e' },
  { name: 'Candy', tags: 'pink purple sweet', a: '#ff6fb5', b: '#9775fa', c: '#ffd6ec', d: '#3b0a57' },
  { name: 'Lime', tags: 'green fresh', a: '#a3e635', b: '#22c55e', c: '#f0fdf4', d: '#14532d' },
  { name: 'Gold', tags: 'yellow luxury rich wedding', a: '#f5c518', b: '#a8730c', c: '#fff3b0', d: '#3d2600' },
  { name: 'Fire', tags: 'red orange hot', a: '#ffa94d', b: '#e03131', c: '#fff3bf', d: '#3b0d0d' },
  { name: 'Ice', tags: 'blue white cold winter', a: '#a5d8ff', b: '#4dabf7', c: '#ffffff', d: '#0b2545' },
  { name: 'Royal', tags: 'purple blue', a: '#7048e8', b: '#1c3d8f', c: '#e5dbff', d: '#120a3a' },
  { name: 'Forest', tags: 'green nature', a: '#40c057', b: '#2b8a3e', c: '#d3f9d8', d: '#0b2b14' },
  { name: 'Rose', tags: 'pink love valentine', a: '#f783ac', b: '#c2255c', c: '#fff0f6', d: '#4a0d24' },
  { name: 'Neon', tags: 'cyan magenta night party', a: '#22d3ee', b: '#ff4fd8', c: '#e7f5ff', d: '#0a0a1f' },
  { name: 'Mono', tags: 'white black gray classic', a: '#ffffff', b: '#adb5bd', c: '#ffffff', d: '#111111' },
  { name: 'Coral', tags: 'red pink', a: '#ff8787', b: '#fa5252', c: '#fff5f5', d: '#3b0a0a' },
  { name: 'Christmas', tags: 'red green xmas holiday', a: '#e03131', b: '#2b8a3e', c: '#fff5f5', d: '#1a0505' },
  { name: 'Mint', tags: 'green teal', a: '#63e6be', b: '#12b886', c: '#e6fcf5', d: '#063b2c' },
  { name: 'Lava', tags: 'orange yellow', a: '#ff6b00', b: '#ffd43b', c: '#fff9db', d: '#1a0f00' },
  { name: 'Sky', tags: 'blue yellow summer', a: '#74c0fc', b: '#ffd43b', c: '#ffffff', d: '#0b2545' },
  { name: 'Berry', tags: 'purple pink', a: '#be4bdb', b: '#e64980', c: '#f8f0fc', d: '#2b0a3a' },
];
const MOSAIC = ['fiesta', 'tropical', 'sunset', 'ocean'];

export const DESIGN_FAMILIES = { outline: 'Outline & 3D', gradient: 'Gradient & metal', glow: 'Glow & neon', label: 'Labels & boxes', sticker: 'Sticker & comic', shadow: 'Shadow & elegant', mosaic: 'Mosaic tiles' };
const LOOKS = [
  ['Bold outline', 'outline', (p) => ({ color: p.a, stroke: p.d, strokeWidth: 6 })],
  ['White outline', 'outline', (p) => ({ color: p.a, stroke: '#ffffff', strokeWidth: 8, shadow: 12, shadowColor: '#00000055' })],
  ['Double outline', 'outline', (p) => ({ color: '#ffffff', stroke: p.a, strokeWidth: 5, stroke2: p.b, stroke2Width: 7 })],
  ['3D block', 'outline', (p) => ({ color: p.a, stroke: p.d, strokeWidth: 3, extrude: 14, extrudeColor: p.d })],
  ['3D color', 'outline', (p) => ({ color: p.c, stroke: p.b, strokeWidth: 4, extrude: 12, extrudeColor: p.b })],
  ['Retro 3D', 'outline', (p) => ({ color: p.a, stroke: p.b, strokeWidth: 5, extrude: 12, extrudeColor: p.d })],
  ['Gradient', 'gradient', (p) => ({ color: p.a, grad: [p.c, p.a, p.b] })],
  ['Gradient outline', 'gradient', (p) => ({ color: p.a, grad: [p.a, p.b], stroke: p.d, strokeWidth: 4 })],
  ['Metallic', 'gradient', (p) => ({ color: p.a, grad: ['#ffffff', p.a, p.d, p.a], stroke: p.d, strokeWidth: 2, shadow: 14, shadowColor: '#00000077' })],
  ['Candy', 'gradient', (p) => ({ color: p.a, grad: [p.c, p.a, p.b], stroke: '#ffffff', strokeWidth: 6, stroke2: p.b, stroke2Width: 5 })],
  ['Neon', 'glow', (p) => ({ color: p.c, stroke: p.a, strokeWidth: 3, glow: true, glowColor: p.a })],
  ['Neon duo', 'glow', (p) => ({ color: '#ffffff', stroke: p.b, strokeWidth: 3, glow: true, glowColor: p.a })],
  ['Soft glow', 'glow', (p) => ({ color: p.a, glow: true, glowColor: p.b })],
  ['Glow outline', 'glow', (p) => ({ color: '#ffffff', stroke: p.a, strokeWidth: 4, glow: true, glowColor: p.b })],
  ['Label', 'label', (p) => ({ color: '#ffffff', bg: p.a, bgOpacity: 100, size: 110 })],
  ['Dark label', 'label', (p) => ({ color: p.a, bg: p.d, bgOpacity: 88, size: 110 })],
  ['See-through bar', 'label', (p) => ({ color: '#ffffff', bg: p.d, bgOpacity: 55, size: 100 })],
  ['Sticker', 'sticker', (p) => ({ color: p.a, stroke: '#ffffff', strokeWidth: 12, shadow: 16, shadowColor: '#00000066' })],
  ['Comic', 'sticker', (p) => ({ color: p.a, grad: [p.c, p.a, p.b], stroke: p.d, strokeWidth: 5, stroke2: '#ffffff', stroke2Width: 6, extrude: 8, extrudeColor: p.d })],
  ['Drop shadow', 'shadow', (p) => ({ color: '#ffffff', shadow: 26, shadowColor: p.a })],
  ['Minimal spaced', 'shadow', (p) => ({ color: p.a, letterSpacing: 12, size: 130, shadow: 6, shadowColor: '#00000055' })],
  ['Elegant', 'shadow', (p) => ({ color: p.c, shadow: 10, shadowColor: '#00000088', letterSpacing: 4 })],
  ['Mosaic', 'mosaic', (p, i) => ({ fill: 'mosaic', palette: MOSAIC[i % 4], tileSize: 1.1, seed: 1 + (i % 97), color: p.d, stroke: '#ffffff', strokeWidth: 5, shadow: 14, shadowColor: '#00000066', letterSpacing: 4, motion: ['drift', 'shuffle', 'colors', 'none'][i % 4], motionSpeed: 0.8 })],
  ['Mosaic dark edge', 'mosaic', (p, i) => ({ fill: 'mosaic', palette: MOSAIC[(i + 2) % 4], tileSize: 1, seed: 3 + (i % 89), color: p.d, stroke: p.d, strokeWidth: 4, letterSpacing: 4, motion: ['colors', 'drift', 'none', 'shuffle'][i % 4], motionSpeed: 0.7 })],
];
const FONTS = ['Bebas Neue', 'Anton', 'Bangers', 'Luckiest Guy', 'Bungee', 'Titan One', 'Lilita One', 'Fredoka', 'Righteous', 'Chewy', 'Pacifico', 'Lobster', 'Monoton', 'Russo One', 'Black Ops One', 'Bowlby One SC', 'Passion One', 'Paytone One', 'Shrikhand', 'Staatliches', 'Ultra', 'Alfa Slab One', 'Abril Fatface', 'Permanent Marker', 'Kaushan Script', 'Dancing Script', 'Great Vibes', 'Satisfy', 'Caveat Brush', 'Rubik Bubbles', 'Rubik Glitch', 'Rubik Wet Paint', 'Rubik Puddles', 'Rubik Beastly', 'Creepster', 'Nosifer', 'Press Start 2P', 'Orbitron', 'Audiowide', 'Cinzel Decorative', 'Playfair Display', 'Montserrat', 'Poppins', 'Oswald', 'Concert One', 'Carter One', 'Sigmar One', 'Knewave', 'Bungee Shade', 'Fascinate', 'Racing Sans One', 'Rowdies', 'Dela Gothic One', 'Cherry Bomb One', 'Boogaloo', 'Sniglet', 'Londrina Solid', 'Galindo', 'Coiny', 'Kavoon'];
const SCRIPT = new Set(['Pacifico', 'Lobster', 'Kaushan Script', 'Dancing Script', 'Great Vibes', 'Satisfy', 'Caveat Brush', 'Permanent Marker', 'Shrikhand']);
const BOLD = new Set(['Fredoka', 'Montserrat', 'Poppins', 'Oswald', 'Playfair Display', 'Dancing Script', 'Cinzel Decorative', 'Rowdies']);
const ANIMS = [
  ['Pop', 'pop', 'none'], ['Bounce', 'bounce', 'none'], ['Slide up', 'slideUp', 'none'], ['Zoom', 'zoom', 'none'], ['Blur in', 'blur', 'none'], ['Rise', 'rise', 'none'],
  ['Drop', 'drop', 'none'], ['Spin', 'spin', 'none'], ['Elastic', 'elastic', 'none'], ['Swing', 'swing', 'none'], ['Flash', 'flash', 'none'], ['Blur zoom', 'blurZoom', 'none'],
  ['Glitch', 'glitch', 'none'], ['Typewriter', 'typewriter', 'none'], ['Letters pop in', 'none', 'popIn'], ['Letters drop in', 'none', 'dropIn'], ['Letters spin in', 'none', 'spinIn'],
  ['Letters rise in', 'none', 'riseIn'], ['Wave', 'fade', 'wave'], ['Float', 'pop', 'float'], ['Jelly', 'fade', 'jelly'], ['Bouncing letters', 'pop', 'bounce'], ['Swinging letters', 'fade', 'swing'],
  ['Zigzag', 'fade', 'zigzag'], ['Shake', 'pop', 'shake'], ['Flicker', 'fade', 'flicker'], ['Slide left', 'slideLeft', 'none'], ['Slide right', 'slideRight', 'none'],
];
const OUTS = ['fade', 'fade', 'zoom', 'slideDown', 'blur', 'pop'];
const WORDS = ['HELLO', 'AMAZING', 'SUMMER', 'PARTY', 'LOVE', 'WOW', 'EPIC', 'DREAM', 'VIBES', 'HAPPY', 'NIGHT', 'GOAL!', 'YAY', 'SALE', 'COOL', 'FUN', 'TRAVEL', 'BEST DAY', 'FIESTA', 'MAGIC', 'OMG', 'SMILE', 'CHEERS', 'GAME ON', 'FOODIE', 'SWEET', 'RETRO', 'HOLIDAY', 'BOOM', 'NEW', 'WINNER', 'SHINE'];

const ROUNDS = 12;
export const DESIGN_COUNT = LOOKS.length * PALETTES.length * ROUNDS;

/** Everything about design #i (0-based). */
export function designSpec(i) {
  const L = LOOKS.length, P = PALETTES.length;
  const li = i % L, pi = Math.floor(i / L) % P, r = Math.floor(i / (L * P)) % ROUNDS;
  const [lookName, family, look] = LOOKS[li], pal = PALETTES[pi];
  const font = FONTS[(li * 5 + pi * 3 + r * 7) % FONTS.length];
  const anim = ANIMS[(li * 3 + pi * 5 + r * 11) % ANIMS.length];
  const word = WORDS[(li * 7 + pi * 11 + r * 5) % WORDS.length];
  return { i, lookName, family, pal, font, anim, word, look, name: `${lookName} · ${pal.name} · ${anim[0]}` };
}
/** Search words for design #i. */
export function designTags(i) { const s = designSpec(i); return `${s.name} ${s.font} ${s.pal.tags} ${DESIGN_FAMILIES[s.family]} #${i + 1}`.toLowerCase(); }

/** Register design #i as a text preset (if needed) and return its key. */
export function designKey(i) {
  const key = 'd' + i;
  if (TEXT_PRESETS[key]) return key;
  const s = designSpec(i);
  const props = s.look(s.pal, i);
  const text = {
    content: s.word, size: SCRIPT.has(s.font) ? 210 : 200, weight: BOLD.has(s.font) ? 800 : 400, font: s.font,
    letterSpacing: 2, animIn: s.anim[1], animOut: OUTS[i % OUTS.length], letters: s.anim[2], motionSpeed: 1, ...props,
  };
  if (text.letters !== 'none' && !text.motion) text.motion = 'none';
  TEXT_PRESETS[key] = { name: `${s.name} (#${i + 1})`, text, design: i };
  return key;
}
export const isDesignKey = (k) => /^d\d+$/.test(k);
