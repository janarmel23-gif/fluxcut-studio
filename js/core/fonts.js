// Fonts: 450+ Google Fonts in groups, the fonts already on this PC, and on-demand loading so the
// viewer, previews and the export always draw text in the right face. A font loads the first time it
// is used (internet needed once; the offline setup keeps loaded fonts for offline use).
import { store } from './store.js';

/** name* = has a bold weight too. */
const CATALOG = {
  Display: 'Mountains of Christmas*|Berkshire Swash|Anton*|Archivo Black*|Bangers*|Bebas Neue*|Black Ops One*|Bowlby One SC*|Bungee*|Bungee Shade*|Bungee Inline*|Bungee Outline*|Bungee Hairline*|Chango*|Concert One*|Fredoka*|Fugaz One*|Lilita One*|Luckiest Guy*|Monoton*|Oswald*|Passion One*|Paytone One*|Righteous*|Russo One*|Shrikhand*|Squada One*|Staatliches*|Titan One*|Ultra*|Alfa Slab One*|Bevan*|Faster One*|Fascinate*|Fascinate Inline*|Fjalla One*|Holtwood One SC*|Rammetto One*|Rubik Mono One*|Sigmar One*|Teko*|Abril Fatface*|Dela Gothic One*|Cherry Bomb One*|Bagel Fat One*|Gasoek One*|Kablammo*|Climate Crisis*|Lexend Zetta*|Tilt Warp*|Tilt Prism*|Tilt Neon*|Rampart One*|Train One*|Reggae One*|RocknRoll One*|Stick*|Big Shoulders Display*|Six Caps*|League Gothic*|Antonio*|Alumni Sans*|Poller One*|Changa One*|Carter One*|Racing Sans One*|Days One*|Sansita*|Krona One*|Syncopate*|Unbounded*|Bricolage Grotesque*|Rowdies*|Mochiy Pop One*|Potta One*|Yusei Magic*|Hachi Maru Pop*|Kosugi Maru*',
  Fun: 'Rubik Bubbles*|Rubik Glitch*|Rubik Wet Paint*|Rubik Puddles*|Rubik Beastly*|Rubik Moonrocks*|Rubik Vinyl*|Rubik Microbe*|Rubik Dirt*|Rubik Burned*|Rubik Maze*|Rubik Iso*|Rubik Spray Paint*|Chewy*|Bubblegum Sans*|Sniglet*|Boogaloo*|Bowlby One*|Fredericka the Great*|Freckle Face*|Henny Penny*|Irish Grover*|Jolly Lodger*|Knewave*|Lemon*|Margarine*|Mystery Quest*|Pangolin*|Ribeye*|Short Stack*|Skranji*|Slackey*|Spicy Rice*|Sunshiney*|Trade Winds*|Underdog*|Walter Turncoat*|Grandstander*|Cherry Cream Soda*|Coiny*|Cabin Sketch*|Londrina Solid*|Londrina Shadow*|Londrina Sketch*|Londrina Outline*|Modak*|Atma*|Original Surfer*|Emilys Candy*|Galindo*|Love Ya Like A Sister*|Mouse Memoirs*|Sansita Swashed*|Shojumaru*|Baloo 2*|Baloo Bhai 2*|Comfortaa*|Varela Round*|M PLUS Rounded 1c*|Nunito*|Quicksand*|Kavoon*|Lily Script One*|Oleo Script*|Bungee Spice*|Gluten*|Delius*|Comic Neue*|Itim*|Mali*|Gaegu*|Jua*|Do Hyeon*|Black Han Sans*|Gamja Flower*|Yeon Sung*',
  Sans: 'Inter*|Roboto*|Open Sans*|Lato*|Montserrat*|Poppins*|Raleway*|Work Sans*|Rubik*|Mulish*|Barlow*|Barlow Condensed*|Kanit*|Josefin Sans*|Outfit*|Manrope*|DM Sans*|Space Grotesk*|Lexend*|Archivo*|Exo 2*|Saira*|Heebo*|Karla*|Cabin*|Urbanist*|Sora*|Plus Jakarta Sans*|Figtree*|League Spartan*|Red Hat Display*|Mukta*|Hind*|Oxygen*|Ubuntu*|PT Sans*|Source Sans 3*|Noto Sans*|Fira Sans*|IBM Plex Sans*|Titillium Web*|Prompt*|Chakra Petch*|Maven Pro*|Asap*|Encode Sans*|Jost*|Signika*|Catamaran*|Alata*|Bai Jamjuree*|Roboto Condensed*|Archivo Narrow*|Fira Sans Condensed*|Yanone Kaffeesatz*|Pathway Gothic One*|Tenor Sans*|Questrial*|Didact Gothic*|Gruppo*|Poiret One*|Julius Sans One*|Raleway Dots*|Lexend Deca*|Albert Sans*|Onest*|Instrument Sans*|Hanken Grotesk*|Be Vietnam Pro*|Epilogue*|Public Sans*',
  Serif: 'Playfair Display*|Merriweather*|Lora*|Roboto Slab*|Libre Baskerville*|EB Garamond*|Cormorant Garamond*|Crimson Text*|PT Serif*|Noto Serif*|Bitter*|Arvo*|Zilla Slab*|DM Serif Display*|Cinzel*|Cinzel Decorative*|Prata*|Yeseva One*|Spectral*|Old Standard TT*|Bodoni Moda*|Cormorant*|Marcellus*|Cardo*|Domine*|Rozha One*|Fraunces*|Libre Caslon Text*|Rye*|Sorts Mill Goudy*|Vollkorn*|Alegreya*|Josefin Slab*|Aleo*|Slabo 27px*|Gloock*|Young Serif*|Instrument Serif*|Italiana*|Forum*|Bellefair*|Gilda Display*|Playfair Display SC*|Abhaya Libre*|Noticia Text*|Elsie*|Limelight*|Poltawski Nowy*|Castoro*|Newsreader*|Literata*|Source Serif 4*|Libre Bodoni*|Unna*',
  Script: 'Pacifico*|Dancing Script*|Great Vibes*|Lobster*|Lobster Two*|Satisfy*|Sacramento*|Kaushan Script*|Courgette*|Cookie*|Allura*|Alex Brush*|Parisienne*|Yellowtail*|Tangerine*|Pinyon Script*|Italianno*|Marck Script*|Arizonia*|Damion*|Niconne*|Norican*|Playball*|Grand Hotel*|Leckerli One*|Merienda*|Mr Dafoe*|Mrs Saint Delafield*|Monsieur La Doulaise*|Rouge Script*|Herr Von Muellerhoff*|Ms Madi*|Imperial Script*|Birthstone*|Corinthia*|Ephesis*|Fleur De Leah*|Lavishly Yours*|Love Light*|Oooh Baby*|Meddon*|Kristi*|Euphoria Script*|Petit Formal Script*|Clicker Script*|Engagement*|Qwigley*|Bilbo Swash Caps*|Style Script*|Updock*|Whisper*|WindSong*|Mea Culpa*|Luxurious Script*|Hurricane*|Comforter*|Moon Dance*|Babylonica*|Island Moments*',
  Handwriting: 'Caveat*|Shadows Into Light*|Indie Flower*|Amatic SC*|Gloria Hallelujah*|Patrick Hand*|Kalam*|Homemade Apple*|Rock Salt*|Reenie Beanie*|Nothing You Could Do*|Covered By Your Grace*|Architects Daughter*|Handlee*|Neucha*|Just Another Hand*|Permanent Marker*|Bad Script*|Sriracha*|Gochi Hand*|Coming Soon*|Schoolbell*|Sue Ellen Francisco*|Zeyada*|La Belle Aurore*|Cedarville Cursive*|Dawning of a New Day*|Waiting for the Sunrise*|Over the Rainbow*|Loved by the King*|Nanum Pen Script*|Nanum Brush Script*|Caveat Brush*|Klee One*|Annie Use Your Telescope*|Swanky and Moo Moo*|Shadows Into Light Two*|Rancho*|Delius Swash Caps*|Square Peg*|Sedgwick Ave*|Sedgwick Ave Display*|Edu SA Beginner*|Mynerve*|Just Me Again Down Here*|Give You Glory*|Crafty Girls*|Fuzzy Bubbles*|Playpen Sans*',
  Horror: 'Creepster*|Nosifer*|Eater*|Butcherman*|Metal Mania*|New Rocker*|Frijole*|Griffy*|Special Elite*|Finger Paint*|Ewert*|Flavors*|Pirata One*|UnifrakturMaguntia*|UnifrakturCook*|Grenze Gotisch*|Germania One*|MedievalSharp*|Almendra Display*|Uncial Antiqua*|Fruktur*|Jacquard 24*|Jacquarda Bastarda 9*|Spirax*|Smokum*|Sancreek*|Diplomata*|Plaster*|Vast Shadow*|Stalinist One*|Lacquer*|Barrio*|Bahiana*',
  Retro: 'Press Start 2P*|VT323*|Silkscreen*|Orbitron*|Audiowide*|Megrim*|Iceland*|Major Mono Display*|Share Tech Mono*|Space Mono*|Roboto Mono*|Fira Code*|JetBrains Mono*|Source Code Pro*|IBM Plex Mono*|Courier Prime*|Syne Mono*|Wallpoet*|Turret Road*|Michroma*|Oxanium*|Aldrich*|Quantico*|Nova Mono*|Codystar*|Zen Dots*|DotGothic16*|Pixelify Sans*|Tiny5*|Jersey 10*|Micro 5*|Electrolize*|Exo*|Syne*|Bruno Ace SC*|Goldman*|Gugi*|Sixtyfour*|Workbench*|Kode Mono*|Doto*',
};
export const FONT_GROUPS = { Display: '💥 Bold display', Fun: '🎈 Fun & cartoon', Sans: 'Sans serif (clean)', Serif: 'Serif (classic)', Script: '✒️ Script & elegant', Handwriting: '✍️ Handwriting', Horror: '🎃 Horror, gothic & grunge', Retro: '👾 Retro, tech & mono', System: '💻 Built into this PC' };
export const SYSTEM_FONTS = ['Arial', 'Arial Black', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Segoe UI', 'Georgia', 'Times New Roman', 'Garamond', 'Courier New', 'Impact', 'Comic Sans MS', 'Brush Script MT', 'Lucida Console', 'Palatino Linotype'];
const BUNDLED = new Set(['Inter', 'Montserrat', 'Bebas Neue', 'Fredoka', 'Baloo 2', 'Lilita One', 'Luckiest Guy', 'Titan One', 'Paytone One', 'Bungee', 'Righteous', 'Chewy', 'Bangers', 'Pacifico', 'Poppins', 'Playfair Display', 'Roboto Mono']); // linked in index.html

export const FONT_LIST = []; // [{ name, group, bold }]
const byName = new Map();
for (const [g, s] of Object.entries(CATALOG)) for (const raw of s.split('|')) {
  const bold = raw.endsWith('*'), name = bold ? raw.slice(0, -1) : raw;
  if (byName.has(name)) continue;
  const f = { name, group: g, bold }; FONT_LIST.push(f); byName.set(name, f);
}
for (const name of SYSTEM_FONTS) if (!byName.has(name)) { const f = { name, group: 'System', bold: true, system: true }; FONT_LIST.push(f); byName.set(name, f); }
export const fontInfo = (name) => byName.get(name);

let localFonts = null; // fonts installed on this PC (Chrome / Edge, after the person allows it)
export const localFontsSupported = () => 'queryLocalFonts' in window;
/** Ask the browser for the fonts installed on this PC. Returns the new font names. */
export async function loadLocalFonts() {
  if (!localFontsSupported()) throw new Error('This browser cannot list your PC fonts. Use Chrome or Edge');
  const all = await window.queryLocalFonts();
  const names = [...new Set(all.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
  localFonts = names;
  for (const name of names) if (!byName.has(name)) { const f = { name, group: 'Local', bold: true, system: true }; FONT_LIST.push(f); byName.set(name, f); }
  return names;
}
export const hasLocalFonts = () => !!localFonts;

const loading = new Map(); // name → Promise<boolean>
const cssUrl = (name, bold) => `https://fonts.googleapis.com/css2?family=${encodeURIComponent(name).replace(/%20/g, '+')}${bold ? ':wght@400;700' : ''}&display=swap`;
function addLink(href) {
  return new Promise((res) => {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; l.dataset.fcFont = '1';
    l.onload = () => res(true); l.onerror = () => { l.remove(); res(false); };
    document.head.appendChild(l);
  });
}
/** Make sure a font can be drawn on a canvas. Resolves true when it's ready (false = fallback font). */
export function ensureFont(name, weight = 400) {
  if (!name) return Promise.resolve(false);
  const f = byName.get(name);
  const key = name;
  if (!loading.has(key)) {
    loading.set(key, (async () => {
      if (!(f && f.system) && !BUNDLED.has(name) && !SYSTEM_FONTS.includes(name)) { // catalog fonts, and any other Google font a theme or old project names
        const already = [...document.querySelectorAll('link[rel="stylesheet"]')].some((l) => l.href.includes('family=' + encodeURIComponent(name).replace(/%20/g, '+')));
        const bold = f ? f.bold : true;
        if (!already && !(await addLink(cssUrl(name, bold))) && !(bold && (await addLink(cssUrl(name, false))))) return false;
      }
      return true;
    })());
  }
  return loading.get(key).then(async (ok) => {
    if (!ok || !document.fonts?.load) return ok;
    try { await Promise.race([document.fonts.load(`${weight} 40px "${name}"`), new Promise((r) => setTimeout(r, 8000))]); } catch {}
    return true;
  });
}
/** Every font (and weight) used by text in a project, loaded before drawing or exporting. */
export async function ensureProjectFonts(p = store.project) {
  if (!p) return 0;
  const want = new Map();
  const walk = (proj) => { for (const c of Object.values(proj.clips || {})) { if (c.text?.font) want.set(c.text.font + '|' + (c.text.weight || 400), [c.text.font, c.text.weight || 400]); } };
  walk(p);
  for (const sub of Object.values(p.compounds || {})) walk(sub);
  await Promise.all([...want.values()].map(([n, w]) => ensureFont(n, w)));
  return want.size;
}

// load fonts as soon as a project (or a pasted / generated title) uses them
let tm = 0;
store.on('project', () => { clearTimeout(tm); tm = setTimeout(() => ensureProjectFonts().catch(() => {}), 60); });
setTimeout(() => ensureProjectFonts().catch(() => {}), 0);
