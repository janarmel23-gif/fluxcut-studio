// Declarative registries: effects (param schema), transitions, blend modes, presets.
// Pure data — the engine implements behaviour by `type`.

export const EFFECT_DEFS = {
  color: {
    name: 'Basic Correction', cat: 'Color', gpu: true,
    params: {
      exposure: { label: 'Exposure', min: -4, max: 4, step: 0.01, def: 0 },
      contrast: { label: 'Contrast', min: -100, max: 100, step: 1, def: 0 },
      highlights: { label: 'Highlights', min: -100, max: 100, step: 1, def: 0 },
      shadows: { label: 'Shadows', min: -100, max: 100, step: 1, def: 0 },
      whites: { label: 'Whites', min: -100, max: 100, step: 1, def: 0 },
      blacks: { label: 'Blacks', min: -100, max: 100, step: 1, def: 0 },
      temperature: { label: 'Temperature', min: -100, max: 100, step: 1, def: 0 },
      tint: { label: 'Tint', min: -100, max: 100, step: 1, def: 0 },
      vibrance: { label: 'Vibrance', min: -100, max: 100, step: 1, def: 0 },
      saturation: { label: 'Saturation', min: 0, max: 200, step: 1, def: 100 },
      brightness: { label: 'Brightness', min: -100, max: 100, step: 1, def: 0 },
    },
  },
  wheels: {
    name: 'Color Wheels (Lift/Gamma/Gain)', cat: 'Color', gpu: true,
    params: {
      liftHue: { label: 'Shadows hue', min: 0, max: 360, step: 1, def: 200 },
      liftAmt: { label: 'Shadows amount', min: 0, max: 100, step: 1, def: 0 },
      liftLum: { label: 'Shadows luma', min: -100, max: 100, step: 1, def: 0 },
      gammaHue: { label: 'Midtones hue', min: 0, max: 360, step: 1, def: 40 },
      gammaAmt: { label: 'Midtones amount', min: 0, max: 100, step: 1, def: 0 },
      gammaLum: { label: 'Midtones luma', min: -100, max: 100, step: 1, def: 0 },
      gainHue: { label: 'Highlights hue', min: 0, max: 360, step: 1, def: 40 },
      gainAmt: { label: 'Highlights amount', min: 0, max: 100, step: 1, def: 0 },
      gainLum: { label: 'Highlights luma', min: -100, max: 100, step: 1, def: 0 },
    },
    wheels: [['lift', 'Shadows'], ['gamma', 'Midtones'], ['gain', 'Highlights']],
  },
  hsl: {
    name: 'HSL Secondary', cat: 'Color', gpu: true,
    params: Object.fromEntries(['red', 'yellow', 'green', 'cyan', 'blue', 'magenta'].flatMap((b) => [
      [`${b}H`, { label: `${b[0].toUpperCase() + b.slice(1)} hue`, min: -60, max: 60, step: 1, def: 0 }],
      [`${b}S`, { label: `${b[0].toUpperCase() + b.slice(1)} sat`, min: -100, max: 100, step: 1, def: 0 }],
      [`${b}L`, { label: `${b[0].toUpperCase() + b.slice(1)} lum`, min: -100, max: 100, step: 1, def: 0 }],
    ])),
  },
  lut: {
    name: 'LUT / Look', cat: 'Color', gpu: true,
    params: { intensity: { label: 'Intensity', min: 0, max: 100, step: 1, def: 100 } },
    data: { preset: 'tealOrange', cube: null, cubeName: '' },
  },
  chromaKey: {
    name: 'Chroma Key', cat: 'Keying', gpu: true,
    params: {
      similarity: { label: 'Similarity', min: 0, max: 100, step: 1, def: 30 },
      smoothness: { label: 'Smoothness', min: 0, max: 100, step: 1, def: 10 },
      spill: { label: 'Spill reduction', min: 0, max: 100, step: 1, def: 50 },
    },
    data: { color: '#00ff00' },
  },
  gaussianBlur: { name: 'Gaussian Blur', cat: 'Blur', params: { radius: { label: 'Blurriness', min: 0, max: 100, step: 0.5, def: 8 } } },
  motionBlur: {
    name: 'Directional Blur', cat: 'Blur',
    params: { angle: { label: 'Direction', min: 0, max: 360, step: 1, def: 0 }, distance: { label: 'Length', min: 0, max: 200, step: 1, def: 30 } },
  },
  sharpen: { name: 'Sharpen', cat: 'Detail', gpu: true, params: { amount: { label: 'Amount', min: 0, max: 300, step: 1, def: 60 } } },
  vignette: {
    name: 'Vignette', cat: 'Stylize', gpu: true,
    params: {
      amount: { label: 'Amount', min: -100, max: 100, step: 1, def: 40 },
      size: { label: 'Midpoint', min: 0, max: 100, step: 1, def: 50 },
      softness: { label: 'Feather', min: 1, max: 100, step: 1, def: 50 },
    },
  },
  grain: { name: 'Film Grain', cat: 'Stylize', gpu: true, params: { amount: { label: 'Amount', min: 0, max: 100, step: 1, def: 20 }, size: { label: 'Size', min: 1, max: 4, step: 0.1, def: 1.5 } } },
  glitch: {
    name: 'Glitch / RGB Split', cat: 'Stylize', gpu: true,
    params: { amount: { label: 'Amount', min: 0, max: 100, step: 1, def: 30 }, speed: { label: 'Speed', min: 0, max: 30, step: 0.5, def: 8 } },
  },
  mask: {
    name: 'Mask', cat: 'Mask',
    params: {
      x: { label: 'Center X %', min: 0, max: 100, step: 0.1, def: 50 },
      y: { label: 'Center Y %', min: 0, max: 100, step: 0.1, def: 50 },
      w: { label: 'Width %', min: 1, max: 200, step: 0.1, def: 60 },
      h: { label: 'Height %', min: 1, max: 200, step: 0.1, def: 60 },
      feather: { label: 'Feather px', min: 0, max: 300, step: 1, def: 30 },
      rotation: { label: 'Rotation', min: -180, max: 180, step: 0.5, def: 0 },
    },
    data: { shape: 'ellipse', invert: false },
  },
  cutout: {
    name: 'AI Cutout (Background Removal)', cat: 'Mask',
    params: { feather: { label: 'Edge feather', min: 0, max: 20, step: 0.5, def: 1 } },
    data: { matteAssetId: null, invert: false },
  },
  cameraShake: {
    name: 'Camera Shake', cat: 'Motion', motion: true,
    params: {
      intensity: { label: 'Intensity px', min: 0, max: 120, step: 1, def: 18 },
      frequency: { label: 'Frequency', min: 0.5, max: 30, step: 0.5, def: 8 },
      rotation: { label: 'Rotation °', min: 0, max: 10, step: 0.1, def: 1 },
    },
  },
  redact: {
    name: 'Redact (blur / pixelate regions)', cat: 'Privacy',
    params: { size: { label: 'Pixel / blur size', min: 2, max: 80, step: 1, def: 16 }, pad: { label: 'Padding %', min: 0, max: 10, step: 0.1, def: 0.8 } },
    data: { mode: 'pixelate', regions: [] },
  },
  zoomPunch: {
    name: 'Zoom Punch', cat: 'Motion', motion: true,
    params: {
      amount: { label: 'Punch %', min: 0, max: 60, step: 1, def: 12 },
      period: { label: 'Every (s)', min: 0.1, max: 8, step: 0.05, def: 0.5 },
      decay: { label: 'Decay', min: 1, max: 30, step: 0.5, def: 8 },
    },
    data: { onBeats: true },
  },
  spotlight: {
    name: 'Spotlight', cat: 'Stylize', gpu: true,
    params: {
      x: { label: 'Center X %', min: 0, max: 100, step: 0.1, def: 50 },
      y: { label: 'Center Y %', min: 0, max: 100, step: 0.1, def: 50 },
      radius: { label: 'Radius %', min: 1, max: 100, step: 0.5, def: 18 },
      feather: { label: 'Feather %', min: 0, max: 50, step: 0.5, def: 8 },
      dim: { label: 'Dim outside %', min: 0, max: 100, step: 1, def: 55 },
    },
  },
  magnifier: {
    name: 'Magnifier (lens zoom)', cat: 'Stylize', gpu: true,
    params: {
      x: { label: 'Center X %', min: 0, max: 100, step: 0.1, def: 50 },
      y: { label: 'Center Y %', min: 0, max: 100, step: 0.1, def: 50 },
      radius: { label: 'Lens size %', min: 0, max: 60, step: 0.5, def: 14 },
      zoom: { label: 'Zoom ×', min: 1, max: 6, step: 0.05, def: 2 },
      border: { label: 'Border', min: 0, max: 24, step: 0.5, def: 5 },
    },
  },
  // ── CapCut-style clip animations (motion, no pixel cost) ──
  animIn: { name: 'Animation In', cat: 'Animation', motion: true, params: { dur: { label: 'Duration (s)', min: 0.1, max: 3, step: 0.05, def: 0.6 } }, data: { style: 'zoomIn' }, choices: { style: { label: 'Style', options: { fade: 'Fade', zoomIn: 'Zoom in', zoomOut: 'Zoom out', slideLeft: 'Slide from right', slideRight: 'Slide from left', slideUp: 'Slide up', slideDown: 'Slide down', spin: 'Spin', bounce: 'Bounce', blur: 'Blur', pop: 'Pop', swing: 'Swing' } } } },
  animOut: { name: 'Animation Out', cat: 'Animation', motion: true, params: { dur: { label: 'Duration (s)', min: 0.1, max: 3, step: 0.05, def: 0.6 } }, data: { style: 'fade' }, choices: { style: { label: 'Style', options: { fade: 'Fade', zoomIn: 'Zoom in', zoomOut: 'Zoom out', slideLeft: 'Slide from right', slideRight: 'Slide from left', slideUp: 'Slide up', slideDown: 'Slide down', spin: 'Spin', bounce: 'Bounce', blur: 'Blur', pop: 'Pop', swing: 'Swing' } } } },
  slowZoom: { name: 'Slow Zoom', cat: 'Animation', motion: true, params: { amount: { label: 'Zoom % (minus = out)', min: -40, max: 60, step: 1, def: 15 } } },
  pulse: { name: 'Pulse (heartbeat)', cat: 'Animation', motion: true, params: { amount: { label: 'Size %', min: 0, max: 30, step: 0.5, def: 6 }, speed: { label: 'Beats / s', min: 0.2, max: 6, step: 0.1, def: 1.6 } } },
  sway: { name: 'Sway', cat: 'Animation', motion: true, params: { angle: { label: 'Angle °', min: 0, max: 30, step: 0.5, def: 4 }, speed: { label: 'Speed', min: 0.1, max: 4, step: 0.05, def: 0.8 } } },
  floatFx: { name: 'Float', cat: 'Animation', motion: true, params: { distance: { label: 'Distance px', min: 0, max: 120, step: 1, def: 18 }, speed: { label: 'Speed', min: 0.1, max: 4, step: 0.05, def: 0.6 } } },
  spinFx: { name: 'Spin', cat: 'Animation', motion: true, params: { speed: { label: 'Turns / s (minus = left)', min: -3, max: 3, step: 0.05, def: 0.25 } } },
  // ── filters (one click looks) ──
  bwFx: { name: 'Black & White', cat: 'Filters', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 100 } } },
  sepiaFx: { name: 'Sepia', cat: 'Filters', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 100 } } },
  vintageFx: { name: 'Vintage', cat: 'Filters', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 100 } } },
  warmFx: { name: 'Warm', cat: 'Filters', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 70 } } },
  coolFx: { name: 'Cool', cat: 'Filters', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 70 } } },
  vividFx: { name: 'Vivid', cat: 'Filters', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 70 } } },
  fadeFx: { name: 'Faded Film', cat: 'Filters', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 70 } } },
  dreamyFx: { name: 'Dreamy Glow', cat: 'Filters', params: { amount: { label: 'Glow %', min: 0, max: 100, step: 1, def: 55 }, size: { label: 'Softness', min: 1, max: 40, step: 0.5, def: 12 } } },
  invertFx: { name: 'Negative', cat: 'Filters', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 100 } } },
  rainbowFx: { name: 'Rainbow Colors', cat: 'Filters', params: { speed: { label: 'Speed', min: 0, max: 3, step: 0.05, def: 0.5 } } },
  // ── stylize / overlays ──
  pixelateFx: { name: 'Pixelate', cat: 'Stylize', params: { size: { label: 'Block size', min: 2, max: 80, step: 1, def: 14 } } },
  vhsFx: { name: 'VHS Retro', cat: 'Stylize', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 60 } } },
  mirrorFx: { name: 'Mirror', cat: 'Stylize', params: {}, data: { mode: 'half' }, choices: { mode: { label: 'Mode', options: { half: 'Left half mirrored', quad: '4-way kaleidoscope', flip: 'Flip horizontally' } } } },
  letterboxFx: { name: 'Cinematic Bars', cat: 'Overlay', params: { size: { label: 'Bar size %', min: 0, max: 30, step: 0.5, def: 11 } } },
  lightLeakFx: { name: 'Light Leak', cat: 'Overlay', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 60 }, speed: { label: 'Speed', min: 0, max: 3, step: 0.05, def: 0.4 } } },
  sparkleFx: { name: 'Sparkles', cat: 'Overlay', params: { amount: { label: 'How many', min: 5, max: 200, step: 1, def: 50 }, size: { label: 'Size', min: 1, max: 20, step: 0.5, def: 6 } } },
  strobeFx: { name: 'Flash Strobe', cat: 'Overlay', params: { amount: { label: 'Brightness %', min: 0, max: 100, step: 1, def: 70 }, period: { label: 'Every (s)', min: 0.1, max: 4, step: 0.05, def: 0.5 } } },
};

export const TRANSITIONS = {
  dissolve: 'Cross Dissolve', dipBlack: 'Dip to Black', dipWhite: 'Dip to White', blurDissolve: 'Blur Dissolve',
  wipeLeft: 'Wipe Left', wipeRight: 'Wipe Right', wipeUp: 'Wipe Up', wipeDown: 'Wipe Down', circle: 'Iris Circle',
  slideLeft: 'Slide Left', slideRight: 'Slide Right', pushLeft: 'Push Left', pushUp: 'Push Up',
  whipPan: 'Whip Pan', zoomIn: 'Zoom In', zoomOut: 'Zoom Out', spin: 'Spin', glitch: 'Glitch', flash: 'Flash',
  slideUp: 'Slide Up', slideDown: 'Slide Down', pushRight: 'Push Right', pushDown: 'Push Down', whipUp: 'Whip Up',
  split: 'Doors Open', blinds: 'Blinds', diamond: 'Diamond', heart: 'Heart', clockWipe: 'Clock Wipe',
  pixelate: 'Pixelate', rgbSplit: 'RGB Split', shake: 'Shake', zoomBlur: 'Zoom Blur', squeeze: 'Squeeze',
  bounceDrop: 'Drop & Bounce', tiles: 'Mosaic Tiles', filmBurn: 'Film Burn', lightLeak: 'Light Leak',
};
/** Library groups for transitions (names above). */
export const TRANSITION_GROUPS = [
  ['Basic', ['dissolve', 'dipBlack', 'dipWhite', 'blurDissolve', 'flash']],
  ['Slide & push', ['slideLeft', 'slideRight', 'slideUp', 'slideDown', 'pushLeft', 'pushRight', 'pushUp', 'pushDown']],
  ['Camera moves', ['whipPan', 'whipUp', 'zoomIn', 'zoomOut', 'zoomBlur', 'spin', 'shake', 'bounceDrop', 'squeeze']],
  ['Shapes & wipes', ['wipeLeft', 'wipeRight', 'wipeUp', 'wipeDown', 'circle', 'heart', 'diamond', 'clockWipe', 'split', 'blinds', 'tiles']],
  ['Glitch & light', ['glitch', 'rgbSplit', 'pixelate', 'filmBurn', 'lightLeak']],
];

export const BLEND_MODES = {
  normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten',
  colorDodge: 'color-dodge', colorBurn: 'color-burn', hardLight: 'hard-light', softLight: 'soft-light', difference: 'difference',
  exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity', add: 'lighter',
};

export const LUT_PRESETS = {
  tealOrange: 'Teal & Orange', filmWarm: 'Warm Film', coolNight: 'Cool Night', bleach: 'Bleach Bypass', vintage: 'Vintage Fade',
  mono: 'Mono Contrast', crossProcess: 'Cross Process', moody: 'Moody Green', golden: 'Golden Hour', cyber: 'Cyber Neon',
};

export const TEXT_ANIMS = { none: 'None', fade: 'Fade', pop: 'Pop', slideUp: 'Slide Up', slideLeft: 'Slide Left', typewriter: 'Typewriter', zoom: 'Zoom', bounce: 'Bounce', blur: 'Blur In' };
export const LETTER_MOTIONS = { none: 'Still', wave: '〰 Wave', bounce: '⤒ Bounce', swing: '↻ Swing', popIn: '✦ Pop in one by one' };
export const TILE_MOTIONS = { none: 'Still', drift: '➜ Drift', shuffle: '🎲 Shuffle', colors: '🌈 Color shift' };
export const CAPTION_STYLES = { highlight: 'Word Highlight', karaoke: 'Karaoke Fill', pop: 'Word Pop', boxed: 'Boxed Word', plain: 'Plain' };
export const FONTS = ['Inter', 'Montserrat', 'Bebas Neue', 'Fredoka', 'Baloo 2', 'Lilita One', 'Luckiest Guy', 'Titan One', 'Paytone One', 'Bungee', 'Righteous', 'Chewy', 'Bangers', 'Pacifico', 'Poppins', 'Playfair Display', 'Roboto Mono', 'Arial', 'Georgia', 'Impact'];
export const STEMS = { full: 'Full mix', vocals: 'Vocals (dialogue)', music: 'Music / Instruments', sfx: 'SFX / Ambience' };
export const STICKERS = ['🔥', '⭐', '❤️', '😂', '👍', '🎉', '✨', '💥', '👀', '🚀', '✅', '❗', '🎵', '💡', '😎', '📍'];

export const ASPECTS = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080], '4:5': [1080, 1350], '4:3': [1440, 1080], '21:9': [2520, 1080] };

export const TEXT_PRESETS = {
  // LOVE-style mosaic lettering on its own (transparent background, sits on any photo)
  loveFont: { name: 'LOVE mosaic font', text: { content: 'LOVE', size: 240, weight: 700, font: 'Fredoka', fill: 'mosaic', palette: 'fiesta', tileSize: 1.2, seed: 7, letters: 'wave', motion: 'drift', motionSpeed: 0.8, color: '#2e3192', stroke: '#ffffff', strokeWidth: 4, shadow: 14, shadowColor: '#00000055', letterSpacing: 8, animIn: 'pop', animOut: 'fade' } },
  loveFontPop: { name: 'LOVE font · letters pop in', text: { content: 'LOVE', size: 240, weight: 700, font: 'Fredoka', fill: 'mosaic', palette: 'fiesta', tileSize: 1.2, seed: 19, letters: 'popIn', motion: 'colors', motionSpeed: 0.6, color: '#2e3192', stroke: '#ffffff', strokeWidth: 4, shadow: 14, shadowColor: '#00000055', letterSpacing: 8, animIn: 'none', animOut: 'fade' } },
  loveFontBounce: { name: 'LOVE font · bouncing', text: { content: 'LOVE', size: 240, weight: 700, font: 'Fredoka', fill: 'mosaic', palette: 'tropical', tileSize: 1.2, seed: 41, letters: 'bounce', motion: 'shuffle', motionSpeed: 0.5, color: '#2e3192', stroke: '#ffffff', strokeWidth: 4, shadow: 14, shadowColor: '#00000055', letterSpacing: 8, animIn: 'pop', animOut: 'fade' } },
  loveSub: { name: 'Navy subtitle (no box)', y: 170, text: { content: 'THE PHILIPPINES', size: 86, weight: 700, font: 'Fredoka', color: '#2e3192', stroke: '#ffffff', strokeWidth: 6, shadow: 8, shadowColor: '#00000044', letterSpacing: 3, animIn: 'slideUp', animOut: 'fade' } },
  mosaic: { name: 'Mosaic title', text: { content: 'LOVE', size: 220, weight: 700, font: 'Fredoka', fill: 'mosaic', palette: 'fiesta', tileSize: 1, seed: 7, letters: 'wave', motion: 'drift', motionSpeed: 1, color: '#2e3192', stroke: '#ffffff', strokeWidth: 5, shadow: 18, shadowColor: '#00000066', letterSpacing: 4, animIn: 'pop', animOut: 'fade' } },
  mosaicPop: { name: 'Mosaic pop-in', text: { content: 'MABUHAY', size: 200, weight: 700, font: 'Fredoka', fill: 'mosaic', palette: 'tropical', tileSize: 1, seed: 31, letters: 'popIn', motion: 'shuffle', motionSpeed: 1, color: '#2e3192', stroke: '#ffffff', strokeWidth: 5, shadow: 18, shadowColor: '#00000066', letterSpacing: 4, animIn: 'none', animOut: 'fade' } },
  mosaicBubble: { name: 'Bubble tiles', text: { content: 'FIESTA!', size: 190, weight: 400, font: 'Luckiest Guy', fill: 'mosaic', palette: 'sunset', tileSize: 1.1, seed: 52, letters: 'bounce', motion: 'colors', motionSpeed: 0.8, color: '#7c2d12', stroke: '#ffffff', strokeWidth: 6, shadow: 16, shadowColor: '#00000066', letterSpacing: 3, animIn: 'pop', animOut: 'fade' } },
  mosaicBlock: { name: 'Block tiles', text: { content: 'ISLANDS', size: 170, weight: 400, font: 'Bungee', fill: 'mosaic', palette: 'ocean', tileSize: 0.9, seed: 77, letters: 'swing', motion: 'drift', motionSpeed: 1, color: '#0c4a6e', stroke: '#ffffff', strokeWidth: 5, shadow: 14, shadowColor: '#00000066', letterSpacing: 2, animIn: 'zoom', animOut: 'fade' } },
  mosaicSub: { name: 'Mosaic subtitle', y: 190, text: { content: 'OUR PRESENTATION', size: 84, weight: 700, font: 'Fredoka', color: '#2e3192', bg: '#ffffff', bgOpacity: 100, letterSpacing: 2, animIn: 'slideUp', animOut: 'fade' } },
  title: { name: 'Title', text: { content: 'Your Title', size: 120, weight: 800, font: 'Montserrat', color: '#ffffff', stroke: '#000000', strokeWidth: 0, shadow: 12, animIn: 'pop', animOut: 'fade' } },
  subtitle: { name: 'Subtitle', y: 380, text: { content: 'Subtitle text', size: 54, weight: 600, font: 'Inter', color: '#ffffff', bg: '#000000', bgOpacity: 55, animIn: 'fade', animOut: 'fade' } },
  lowerThird: { name: 'Lower Third', x: -520, y: 340, text: { content: 'Jane Doe\nCreative Director', size: 52, weight: 700, font: 'Poppins', color: '#ffffff', bg: '#6c5ce7', bgOpacity: 92, align: 'left', animIn: 'slideLeft', animOut: 'fade' } },
  callout: { name: 'Callout', x: 360, y: -200, text: { content: 'LOOK HERE ↓', size: 64, weight: 900, font: 'Bebas Neue', color: '#111111', bg: '#ffd400', bgOpacity: 100, animIn: 'bounce', animOut: 'zoom' } },
  neon: { name: 'Neon', text: { content: 'NEON VIBES', size: 130, weight: 900, font: 'Bebas Neue', color: '#ff4fd8', stroke: '#ffffff', strokeWidth: 3, shadow: 40, shadowColor: '#ff4fd8', animIn: 'blur', animOut: 'fade' } },
  typewriter: { name: 'Typewriter', text: { content: 'Once upon a time…', size: 64, weight: 500, font: 'Roboto Mono', color: '#ffffff', animIn: 'typewriter', animOut: 'fade' } },
  keys: { name: 'Keystroke', y: 400, text: { content: 'Ctrl + Shift + P', size: 54, weight: 700, font: 'Roboto Mono', color: '#ffffff', bg: '#16161d', bgOpacity: 88, strokeWidth: 0, shadow: 10, animIn: 'pop', animOut: 'fade', animDur: 0.18 } },
  step: { name: 'Step title', x: -560, y: -400, text: { content: 'Step 1 · Install', size: 58, weight: 800, font: 'Poppins', color: '#ffffff', bg: '#6c5ce7', bgOpacity: 95, align: 'left', animIn: 'slideLeft', animOut: 'fade' } },
  hook: { name: 'Hook (Shorts)', y: -560, text: { content: 'WAIT FOR IT 😳', size: 92, weight: 900, font: 'Montserrat', color: '#ffffff', stroke: '#000000', strokeWidth: 10, animIn: 'pop', animOut: 'fade' } },
  speedBadge: { name: 'Speed badge', x: 700, y: -420, text: { content: '⏩ 6×', size: 54, weight: 800, font: 'Inter', color: '#111111', bg: '#ffd400', bgOpacity: 100, animIn: 'pop', animOut: 'fade' } },
};
