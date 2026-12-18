// What's new (v2.5): shown once after the app updates to a new release (returning users only: new users get the
// tour), and any time from Help › What's new. "Show me" plays the tour steps about the new tools.
import { h } from '../core/util.js';
import { modal } from './common.js';
import { APP_VERSION, RELEASE_NAME } from '../core/version.js';

const SEEN = 'fc-seen-release';
export const NEWS = [
  ['2.9', '✅ Export check: finds gaps, black and flash frames, wrong loudness, text that is cut off, under the app buttons or too small on a phone, offline files and music past the end, with a Fix for each (Export › Check first; the agent runs it last). 🎙 Hold the mic or F8 to talk to the agent. 🗣 “Remove the ums and long pauses”, “cut everything after she says thank you”, “keep only the parts about the trip”. 🔀 Compare two versions side by side, then keep one or take only its music or titles. 📒 Save a plan as a recipe and run it on a new folder. Checkpoints are now saved in the project file. Fixed: the master limiter made the mix about 1 dB louder than set.'],
  ['2.8', '🗂 The agent’s plan now lists which files it will use and skip, and why (what is in the picture, file names, speech, quality); untick or tick any before you approve. The co-pilot understands more: “make the third clip warmer”, “add a zoom to clip 2”, “change the text on clip 4 to …”, “cut from 0:10 to 0:15”, “remove the beach shot”, “use only the wedding clips”, then “make it shorter” or “undo that”. Agents’ cursors show where each edit happens, Stop works mid-step, and deleting a Storyboard scene ends the music with the picture.'],
  ['2.7', '🧠 AI Agent tab: chat with the editor (“remove the third clip”, “move this clip after the intro”, “shorten the ending by 2 s”), 🔎 analyse every file (black, blurry, duplicate, clipping, silence), approve its plan before it edits, Pause / Stop / Undo, and checkpoints you can restore after a reload. Also: 📱 versions for every platform, Keywords captions, Documentary / Podcast / Corporate / YouTube styles, folders inside folders.'],
  ['2.6', '🤖 AI team: give it a folder of videos, photos and music, and five AI agents (Director, Editor, Colorist, Sound, Titles) edit it while you watch their cursors work. Every step is a real edit; undo it all in one click. File › Auto-edit a folder, or the start screen.'],
  ['2.5', 'Animated charts (📊 Chart), editable motion paths (drag the pink points on the picture, Alt+click to remove), a tidier clip toolbar with More ⋯, and the new tools in Tagalog and Spanish.'],
  ['2.4', 'Faster rendering: exports keep full speed in a background tab, show fps and time left; enhanced photos are processed once.'],
  ['2.3', '🎬 Create an Animation (drag to record a path), ✏ Draw, ✨ Magic Write, 🌐 Translate the whole design, device mockups.'],
  ['2.2', '📐 Frames & grids, smart alignment guides, 🎞 Scenes (storyboard) and 🧩 Templates.'],
  ['2.1', '✨ Magic Enhance for video and photos, ✨ Studio Sound for voices, smooth motion.'],
  ['2.0', 'Real 3D layers, the floating clip toolbar (split, volume, fades, speed, punch-in), trim to playhead (Q / W) and the new look.'],
];

export function openWhatsNew() {
  let close = () => {};
  modal(`✨ What's new in FluxCut ${APP_VERSION} "${RELEASE_NAME}"`, h('div.wn',
    h('ul.wn-list', NEWS.map(([v, txt]) => h('li', h('b', v), h('span', txt)))),
    h('div.small.faint', 'Every tool also answers to ✨ Ask AI (Ctrl+J): type what you want, e.g. "add a bar chart", "enhance the video", "put it in a phone mockup".')),
  [{ label: 'Close' }, { label: 'Show me', primary: true, onClick: () => { import('./tour.js').then((m) => m.startTour(m.NEW_TOOLS_STEP)); } }],
  { width: 'min(620px, 94vw)', onOpen: (_, c) => { close = c; } });
  return () => close();
}
/** After an update (not on a first visit): show What's new once for this release. */
export function maybeShowWhatsNew(returning) {
  let seen = null; try { seen = localStorage.getItem(SEEN); localStorage.setItem(SEEN, APP_VERSION); } catch { return; }
  if (returning && seen !== APP_VERSION) setTimeout(openWhatsNew, 1500);
}
