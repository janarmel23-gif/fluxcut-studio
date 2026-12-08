// Stickers: a big emoji sticker library in groups (like CapCut's Stickers tab), each one added as a
// moving sticker: pick how it moves (bounce, heartbeat, swing, spin…) and click a sticker.
import { h } from '../core/util.js';
import { store } from '../core/store.js';
import * as ops from '../core/ops.js';
import { modal, toast } from './common.js';

export const STICKER_GROUPS = [
  ['🔥 Trending', '🔥 ✨ 💯 😍 🥰 😂 🤣 😎 🥳 🤩 😱 🙏 👏 🙌 💪 👀 💥 ⭐ 🌟 💫 ❤️ 💖 👍 ✅'],
  ['🎄 Christmas', '🎄 🎅 🤶 🦌 ⛄ ☃️ ❄️ 🎁 🔔 🕯️ 🌟 🍪 🥛 🧦 🛷 🎀 🍬 🧑‍🎄 ⭐ 🏠 🌨️ 🎶 ✝️ 🙏'],
  ['🎆 New Year', '🎆 🎇 🥂 🍾 🎉 🎊 🕛 ⏰ 📅 ✨ 🌙 💃 🕺 🎶 🧧 🏮 🐉 🍀 🎯 🚀 🌅 💫 🎈 🪅'],
  ['❤️ Love', '❤️ 🧡 💛 💚 💙 💜 🤍 🖤 💖 💗 💓 💞 💕 💘 💝 💌 😘 😍 🥰 💑 💏 🌹 💍 🫶'],
  ['🎉 Celebrate', '🎉 🎊 🥳 🎈 🎂 🍰 🧁 🎁 🎀 🏆 🥇 🎖️ 👑 🎓 💐 🪩 🎤 🎵 🎶 🥂 🍾 ✨ 🌟 🙌'],
  ['😀 Reactions', '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😌 😍 😘 😜 🤪 🤗 🤭 🤔 🤫 😐 😏 😴 😪 😮 😲 😳 🥺 😢 😭 😤 😡 🤯 🥶 🥵 😱 🤡 💀 👻'],
  ['👍 Hands', '👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🖐️ 👋 👏 🙌 🙏 💪 🫶 🤝 ✍️ 🫰'],
  ['🐶 Animals', '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🦄 🐝 🦋 🐢 🐬 🐳 🦀 🐙'],
  ['🍔 Food', '🍔 🍟 🍕 🌭 🍿 🍩 🍪 🎂 🍰 🍦 🍫 🍬 🍭 🍓 🍉 🍍 🥭 🍌 🍜 🍣 🍗 🍖 🥤 ☕ 🧋 🍹'],
  ['✈️ Travel', '✈️ 🚗 🚌 🚢 ⛵ 🚲 🛵 🗺️ 🧳 📸 🏖️ 🏝️ 🌋 ⛰️ 🏔️ 🏕️ 🗽 🗼 🏰 🎡 🎢 ⛱️ 🌴 🌊 🧭 📍'],
  ['🌈 Nature & weather', '☀️ 🌤️ ⛅ 🌥️ 🌧️ ⛈️ 🌩️ 🌈 ☔ ⚡ ❄️ 🌪️ 🌙 ⭐ 🌸 🌺 🌻 🌷 🌹 🍀 🍁 🍂 🌵 🌴 🌲 🌊'],
  ['➡️ Arrows & signs', '➡️ ⬅️ ⬆️ ⬇️ ↗️ ↘️ ↙️ ↖️ 🔄 🔁 ✅ ❌ ❗ ❓ ⚠️ 🚫 ⛔ 💬 💭 🗯️ 📢 🔊 🆕 🆒 🆗 🔝 🆘 💲 #️⃣ 🔴 🟢 🔵'],
  ['🎮 Fun & objects', '🎮 🕹️ 🎲 🧩 🎯 🎳 ⚽ 🏀 🏐 🎾 🏓 🎸 🎹 🥁 🎧 📱 💻 📷 🎥 💡 🔑 💎 💰 🧸 🪄 🔮'],
];

/** How a sticker moves: [label, effects added to the sticker]. */
export const STICKER_MOTIONS = {
  pop: ['✦ Pop in', [{ type: 'animIn', data: { style: 'pop' } }, { type: 'animOut', data: { style: 'fade' } }]],
  bounce: ['⤒ Bounce', [{ type: 'animIn', data: { style: 'pop' } }, { type: 'combo', data: { style: 'bounce' } }]],
  heartbeat: ['💓 Heartbeat', [{ type: 'animIn', data: { style: 'pop' } }, { type: 'combo', data: { style: 'heartbeat' } }]],
  swing: ['↻ Swing', [{ type: 'animIn', data: { style: 'pop' } }, { type: 'combo', data: { style: 'pendulum' }, params: { amount: 160 } }]],
  spin: ['⟳ Spin', [{ type: 'animIn', data: { style: 'zoomIn' } }, { type: 'spinFx', params: { speed: 0.35 } }]],
  float: ['〰 Float', [{ type: 'animIn', data: { style: 'rise' } }, { type: 'combo', data: { style: 'floatSpin' } }]],
  jelly: ['🍮 Jelly', [{ type: 'animIn', data: { style: 'jelly' } }, { type: 'combo', data: { style: 'jellyLoop' }, params: { amount: 160 } }]],
  shake: ['📳 Shake', [{ type: 'animIn', data: { style: 'pop' } }, { type: 'combo', data: { style: 'shakeLoop' } }]],
  flip: ['↔ Flip', [{ type: 'animIn', data: { style: 'flipX' } }, { type: 'combo', data: { style: 'flipLoop' } }]],
  still: ['▢ Still', []],
};

let n = 0;
/** Add a sticker at the playhead. Each new one lands at a slightly different spot so they don't stack. */
export function insertSticker(emoji, motion = store.ui.stickerMotion || 'bounce') {
  const p = store.project.settings, k = Math.min(p.width, p.height) / 1080;
  const spots = [[0.28, -0.25], [-0.28, -0.25], [0.3, 0.22], [-0.3, 0.22], [0, -0.3], [0, 0.28]];
  const [sx, sy] = spots[n++ % spots.length];
  ops.addGenerated('shape', {
    name: `Sticker ${emoji}`, duration: 3,
    shape: { kind: 'sticker', emoji, w: Math.round(260 * k), h: Math.round(260 * k) },
    fx: (STICKER_MOTIONS[motion] || STICKER_MOTIONS.still)[1],
    pos: [Math.round(sx * p.width), Math.round(sy * p.height)],
  });
  document.dispatchEvent(new CustomEvent('fc:inspector'));
}

function motionBar(onChange) {
  const cur = () => store.ui.stickerMotion || 'bounce';
  const bar = h('div.row.wrap.stk-motions');
  const draw = () => { bar.replaceChildren(...Object.entries(STICKER_MOTIONS).map(([k, [label]]) => h('button.btn.small' + (k === cur() ? '.on' : ''), { onclick: () => { store.ui.stickerMotion = k; draw(); onChange?.(k); } }, label))); };
  draw();
  return bar;
}

function stickerGrid(list, onPick, big = false) {
  return h('div.stk-grid' + (big ? '.big' : ''), list.split(' ').filter(Boolean).map((e) => h('button.stk', { title: 'Add this sticker', onclick: () => onPick(e) }, e)));
}

export function openStickerPicker() {
  let close = () => {};
  const wrap = h('div.stk-picker');
  const setMotion = (k) => { wrap.dataset.motion = k; };
  const pick = (e) => { close(); insertSticker(e); toast('Sticker added for 3 s: drag it in the viewer to move it, pull its corner to resize', 'ok', 4000); };
  wrap.append(
    h('div.small.muted', 'How it moves (hover a sticker to see it):'), motionBar(setMotion),
    ...STICKER_GROUPS.map(([g, list]) => [h('div.txt-gh', { style: { margin: '10px 0 4px' } }, g), stickerGrid(list, pick, true)]).flat(),
  );
  setMotion(store.ui.stickerMotion || 'bounce');
  modal('😊 Stickers', wrap, [{ label: 'Close' }], { width: 'min(920px, 96vw)', onOpen: (bg, c) => { close = c; } });
}

/** Library section body. */
export function stickerLibrary() {
  const wrap = h('div.stk-picker');
  wrap.dataset.motion = store.ui.stickerMotion || 'bounce';
  wrap.append(
    h('button.btn.primary.txt-open', { onclick: openStickerPicker }, '😊 Open all stickers…'),
    h('div.small.faint', { style: { margin: '6px 0' } }, 'Pick how it moves, then click a sticker to add it at the playhead.'),
    motionBar((k) => (wrap.dataset.motion = k)),
    ...STICKER_GROUPS.slice(0, 5).map(([g, list]) => [h('div.txt-gh', { style: { margin: '8px 0 4px' } }, g), stickerGrid(list, (e) => insertSticker(e))]).flat(),
  );
  return wrap;
}
