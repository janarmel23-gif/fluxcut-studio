// Declarative registries: effects (param schema), transitions, blend modes, presets.
// Pure data — the engine implements behaviour by `type`.

// Clip animations (CapCut-style In / Out / Combo), grouped like the animation panel.
export const ANIM_LABELS = {
  fade: 'Fade', zoomIn: 'Zoom in', zoomOut: 'Zoom out', slideLeft: 'Slide (right side)', slideRight: 'Slide (left side)', slideUp: 'Slide (bottom)', slideDown: 'Slide (top)',
  rise: 'Rise', drop: 'Drop', pop: 'Pop', spin: 'Spin', twist: 'Twist', bounce: 'Bounce', swing: 'Swing', blur: 'Blur',
  flash: 'Flash', dazzle: 'Dazzle', glitch: 'Glitch', shakeIn: 'Shake', jelly: 'Jelly',
  wipeLeft: 'Wipe →', wipeRight: 'Wipe ←', wipeUp: 'Wipe ↑', wipeDown: 'Wipe ↓', circleOpen: 'Circle', diamondOpen: 'Diamond',
  flipX: 'Flip ↔', flipY: 'Flip ↕', turn3d: '3D Turn',
  rollLeft: 'Roll in (left)', rollRight: 'Roll in (right)', zoomSpin: 'Zoom spin', elastic: 'Elastic', squash: 'Squash & stretch', stretchIn: 'Stretch up', skate: 'Skate', whip: 'Whip pan', zoomBlur: 'Zoom blur', slideBounce: 'Slide & bounce', tilt: 'Tilt', fallIn: 'Fall in', grow: 'Grow from bottom',
  glowIn: 'Glow', strobeIn: 'Strobe', rgbIn: 'RGB split',
  barnDoor: 'Barn door ↔', splitV: 'Split ↕', clockWipe: 'Clock wipe', blinds: 'Blinds', stripesIn: 'Stripes', heartOpen: 'Heart', starOpen: 'Star', cornerWipe: 'Corner wipe',
  swingDoor: 'Swing door', tumble: 'Tumble', cubeTurn: 'Cube turn', foldIn: 'Fold',
  spin3d: '3D spin', zoom3d: 'Fly in (3D)', tilt3d: 'Tilt up (3D)', carousel3d: 'Carousel',
  earthquake: 'Earthquake', wobbleIn: 'Wobble',
};
export const ANIM_GROUPS = [
  ['Basic', ['fade', 'zoomIn', 'zoomOut', 'pop', 'rise', 'drop', 'slideLeft', 'slideRight', 'slideUp', 'slideDown', 'spin', 'twist', 'bounce', 'swing', 'blur']],
  ['Dynamic', ['rollLeft', 'rollRight', 'zoomSpin', 'elastic', 'squash', 'stretchIn', 'skate', 'whip', 'zoomBlur', 'slideBounce', 'tilt', 'fallIn', 'grow']],
  ['Light', ['flash', 'dazzle', 'glowIn', 'strobeIn']], ['Glitch', ['glitch', 'rgbIn']],
  ['Mask', ['wipeLeft', 'wipeRight', 'wipeUp', 'wipeDown', 'circleOpen', 'diamondOpen', 'barnDoor', 'splitV', 'clockWipe', 'blinds', 'stripesIn', 'heartOpen', 'starOpen', 'cornerWipe']],
  ['3D', ['flipX', 'flipY', 'turn3d', 'spin3d', 'zoom3d', 'tilt3d', 'carousel3d', 'swingDoor', 'tumble', 'cubeTurn', 'foldIn']], ['Vibration', ['shakeIn', 'jelly', 'earthquake', 'wobbleIn']],
];
export const COMBO_LABELS = {
  pendulum: 'Pendulum', swingDrop: 'Pendulum 2', bounce: 'Bounce', zoomBeat: 'Zoom beat', heartbeat: 'Heartbeat', rock: 'Rock', floatSpin: 'Float', smaller: 'Smaller', pushIn: 'Push in',
  flipLoop: 'Flip loop', jellyLoop: 'Jelly', stretch: 'Stretch', spinFall: 'Spin fall', fallRight: 'Fall right', camPan: 'Camera pan', camOrbit: 'Camera orbit', shakeLoop: 'Handheld shake',
  spinLoop: 'Spin forever', breathe: 'Breathe', hover: 'Hover', wave: 'Wave side to side', wobble: 'Wobble', tiltLoop: 'Tilt back & forth', popLoop: 'Pop beat', zigzag: 'Zigzag', figure8: 'Figure 8', swingWide: 'Big swing', dutch: 'Dutch angle',
  kenBurnsIn: 'Ken Burns in', kenBurnsOut: 'Ken Burns out', panLeft: 'Pan left', panRight: 'Pan right', panUp: 'Pan up', zoomInSlow: 'Slow push in', zoomOutSlow: 'Slow pull out',
  swing3d: '3D swing', float3d: '3D float', orbit3d: '3D orbit', spinY3d: '3D turntable', rock3d: '3D rock',
  earthquakeLoop: 'Earthquake', glitchLoop: 'Glitch jumps', strobeLoop: 'Strobe flash', dropBounce: 'Drop & bounce', riseAway: 'Rise away', shrinkAway: 'Shrink away',
};
export const COMBO_GROUPS = [
  ['Basic', ['pendulum', 'swingDrop', 'bounce', 'zoomBeat', 'heartbeat', 'rock', 'floatSpin', 'smaller', 'pushIn']],
  ['Loop', ['spinLoop', 'breathe', 'hover', 'wave', 'wobble', 'tiltLoop', 'popLoop', 'zigzag', 'figure8', 'swingWide', 'dutch']],
  ['3D', ['flipLoop', 'swing3d', 'float3d', 'orbit3d', 'spinY3d', 'rock3d', 'jellyLoop', 'stretch']], ['Fall', ['spinFall', 'fallRight', 'dropBounce', 'riseAway', 'shrinkAway']],
  ['Ken Burns', ['kenBurnsIn', 'kenBurnsOut', 'panLeft', 'panRight', 'panUp', 'zoomInSlow', 'zoomOutSlow']],
  ['Cam Motion', ['camPan', 'camOrbit', 'shakeLoop', 'earthquakeLoop']], ['Flash', ['glitchLoop', 'strobeLoop']],
];

// Filters library (CapCut-style Filters tab): a named look + intensity. f = CSS filter, tint/tintA =
// colour wash (overlay blend), vig = vignette strength 0–1.
export const FILTERS = {
  clearDay: { name: 'Clear Day', cat: 'Featured', f: 'saturate(1.18) contrast(1.06) brightness(1.03)' },
  softPeach: { name: 'Soft Peach', cat: 'Featured', f: 'contrast(0.94) brightness(1.06) saturate(1.05)', tint: '#ffb48a', tintA: 0.28 },
  freshMint: { name: 'Fresh Mint', cat: 'Featured', f: 'saturate(1.2) brightness(1.04) hue-rotate(-6deg)', tint: '#7fe0d0', tintA: 0.22 },
  goldenHour: { name: 'Golden Hour', cat: 'Featured', f: 'sepia(0.25) saturate(1.35) brightness(1.05)', tint: '#ffb347', tintA: 0.35, vig: 0.25 },
  misty: { name: 'Misty', cat: 'Featured', f: 'contrast(0.82) brightness(1.1) saturate(0.8)', tint: '#cfe8ff', tintA: 0.25 },
  glowUp: { name: 'Glow Up', cat: 'Featured', f: 'brightness(1.09) contrast(0.95) saturate(1.12)', tint: '#ffc0d9', tintA: 0.18 },
  cozyRed: { name: 'Cozy Red', cat: 'Christmas', f: 'saturate(1.25) contrast(1.05)', tint: '#e03131', tintA: 0.22, vig: 0.3 },
  winterFrost: { name: 'Winter Frost', cat: 'Christmas', f: 'saturate(0.75) brightness(1.1) contrast(0.95)', tint: '#a5d8ff', tintA: 0.4 },
  pineGreen: { name: 'Pine Green', cat: 'Christmas', f: 'saturate(1.15) contrast(1.06)', tint: '#2b8a3e', tintA: 0.22, vig: 0.25 },
  candlelight: { name: 'Candlelight', cat: 'Christmas', f: 'sepia(0.35) saturate(1.3) brightness(1.02)', tint: '#ff922b', tintA: 0.45, vig: 0.4 },
  snowy: { name: 'Snowy', cat: 'Christmas', f: 'brightness(1.14) contrast(0.86) saturate(0.85)', tint: '#e7f5ff', tintA: 0.35 },
  daily: { name: 'Daily', cat: 'Life', f: 'saturate(1.08) contrast(1.04) brightness(1.02)' },
  cafe: { name: 'Café', cat: 'Life', f: 'sepia(0.3) contrast(1.05) saturate(1.05)', tint: '#a0672e', tintA: 0.25 },
  milkTea: { name: 'Milk Tea', cat: 'Life', f: 'sepia(0.2) contrast(0.9) brightness(1.08) saturate(0.9)', tint: '#e6c9a8', tintA: 0.3 },
  sunny: { name: 'Sunny', cat: 'Life', f: 'brightness(1.08) saturate(1.25)', tint: '#ffe066', tintA: 0.25 },
  vividSky: { name: 'Vivid Sky', cat: 'Landscape', f: 'saturate(1.4) contrast(1.08)', tint: '#4dabf7', tintA: 0.2 },
  forest: { name: 'Forest', cat: 'Landscape', f: 'saturate(1.2) contrast(1.08) brightness(0.98)', tint: '#37b24d', tintA: 0.2, vig: 0.2 },
  oceanBlue: { name: 'Ocean Blue', cat: 'Landscape', f: 'saturate(1.25) hue-rotate(-8deg)', tint: '#1c7ed6', tintA: 0.3 },
  desert: { name: 'Desert', cat: 'Landscape', f: 'sepia(0.3) saturate(1.2) contrast(1.05)', tint: '#e8590c', tintA: 0.25 },
  sunsetPop: { name: 'Sunset Pop', cat: 'Landscape', f: 'saturate(1.45) contrast(1.06)', tint: '#f76707', tintA: 0.3, vig: 0.25 },
  naturalSkin: { name: 'Natural Skin', cat: 'Portrait', f: 'brightness(1.05) contrast(0.96) saturate(1.04)', tint: '#ffd8c2', tintA: 0.18 },
  rosy: { name: 'Rosy', cat: 'Portrait', f: 'brightness(1.06) saturate(1.1)', tint: '#ff8fab', tintA: 0.25 },
  porcelain: { name: 'Porcelain', cat: 'Portrait', f: 'brightness(1.14) contrast(0.9) saturate(0.82)', tint: '#f1f3f5', tintA: 0.25 },
  bronze: { name: 'Bronze', cat: 'Portrait', f: 'sepia(0.35) saturate(1.15) contrast(1.08)', tint: '#c2863f', tintA: 0.3 },
  delicious: { name: 'Delicious', cat: 'Food', f: 'saturate(1.35) contrast(1.06) brightness(1.04)', tint: '#ffa94d', tintA: 0.2 },
  freshFruit: { name: 'Fresh Fruit', cat: 'Food', f: 'saturate(1.45) brightness(1.05)' },
  classicBW: { name: 'Classic B&W', cat: 'Mono', f: 'grayscale(1) contrast(1.08)' },
  hardBW: { name: 'High Contrast B&W', cat: 'Mono', f: 'grayscale(1) contrast(1.5) brightness(1.04)', vig: 0.3 },
  silver: { name: 'Silver', cat: 'Mono', f: 'grayscale(1) contrast(0.9) brightness(1.12)' },
  noir: { name: 'Noir', cat: 'Mono', f: 'grayscale(1) contrast(1.35) brightness(0.92)', vig: 0.6 },
  blueTone: { name: 'Blue Tone', cat: 'Mono', f: 'grayscale(1) contrast(1.05)', tint: '#1971c2', tintA: 0.5 },
  sepiaTone: { name: 'Sepia', cat: 'Mono', f: 'sepia(1) contrast(1.02)' },
  tealOrange: { name: 'Teal & Orange', cat: 'Movies', f: 'saturate(1.25) contrast(1.12)', tint: '#0b7285', tintA: 0.28, vig: 0.3 },
  blockbuster: { name: 'Blockbuster', cat: 'Movies', f: 'contrast(1.2) saturate(1.1) brightness(0.96)', tint: '#e67700', tintA: 0.18, vig: 0.4 },
  moody: { name: 'Moody', cat: 'Movies', f: 'contrast(1.1) saturate(0.7) brightness(0.92)', tint: '#364fc7', tintA: 0.22, vig: 0.45 },
  fadedFilm: { name: 'Faded Film', cat: 'Movies', f: 'contrast(0.78) brightness(1.1) saturate(0.75)', tint: '#ffe8cc', tintA: 0.22 },
  vintage70s: { name: 'Vintage 70s', cat: 'Movies', f: 'sepia(0.45) contrast(0.92) saturate(1.1)', tint: '#f08c00', tintA: 0.3, vig: 0.35 },
  matte: { name: 'Matte', cat: 'Movies', f: 'contrast(0.85) brightness(1.06) saturate(0.9)' },
  neonNight: { name: 'Neon Night', cat: 'Night', f: 'saturate(1.5) contrast(1.15) hue-rotate(-12deg)', tint: '#cc5de8', tintA: 0.3, vig: 0.35 },
  midnight: { name: 'Midnight Blue', cat: 'Night', f: 'brightness(0.9) contrast(1.12) saturate(0.85)', tint: '#1c3d8f', tintA: 0.45, vig: 0.45 },
  cityLights: { name: 'City Lights', cat: 'Night', f: 'saturate(1.3) contrast(1.15)', tint: '#f59f00', tintA: 0.2, vig: 0.3 },
};
export const FILTER_CATS = ['Featured', 'Christmas', 'Life', 'Landscape', 'Portrait', 'Food', 'Mono', 'Movies', 'Night'];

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
  // HDR / log input → Rec.709. Goes first in the stack so every grade after it works on normal video.
  cst: {
    name: 'Color Space Transform (HDR / Log)', cat: 'Color', gpu: true,
    params: {
      exposure: { label: 'Exposure', min: -4, max: 4, step: 0.05, def: 0 },
      saturation: { label: 'Saturation', min: 0, max: 200, step: 1, def: 100 },
    },
    data: { source: 'hlg', tonemap: 'filmic', auto: '' },
  },
  wheels: {
    name: 'Color Wheels (Lift/Gamma/Gain/Offset)', cat: 'Color', gpu: true,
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
      offsetHue: { label: 'Offset hue', min: 0, max: 360, step: 1, def: 200 },
      offsetAmt: { label: 'Offset amount', min: 0, max: 100, step: 1, def: 0 },
      offsetLum: { label: 'Offset luma', min: -100, max: 100, step: 1, def: 0 },
    },
    wheels: [['lift', 'Shadows'], ['gamma', 'Midtones'], ['gain', 'Highlights'], ['offset', 'Offset']],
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
  curves: {
    name: 'Curves (RGB · Hue vs Hue/Sat/Luma)', cat: 'Color', gpu: true, curves: true,
    params: { amount: { label: 'Mix %', min: 0, max: 100, step: 1, def: 100 } },
    data: { curves: null, row: 'master' },
  },
  qualifier: {
    name: 'Color Qualifier (select a color)', cat: 'Color', gpu: true, qualifier: true,
    params: {
      hue: { label: 'Hue center °', min: 0, max: 360, step: 1, def: 25 },
      hueWidth: { label: 'Hue width °', min: 1, max: 360, step: 1, def: 50 },
      satMin: { label: 'Saturation low %', min: 0, max: 100, step: 1, def: 15 },
      satMax: { label: 'Saturation high %', min: 0, max: 100, step: 1, def: 100 },
      lumMin: { label: 'Luma low %', min: 0, max: 100, step: 1, def: 8 },
      lumMax: { label: 'Luma high %', min: 0, max: 100, step: 1, def: 95 },
      softness: { label: 'Softness %', min: 0, max: 100, step: 1, def: 35 },
      hueShift: { label: '→ Hue shift °', min: -180, max: 180, step: 1, def: 0 },
      saturation: { label: '→ Saturation %', min: 0, max: 200, step: 1, def: 100 },
      lightness: { label: '→ Lightness', min: -100, max: 100, step: 1, def: 0 },
      exposure: { label: '→ Exposure (stops)', min: -3, max: 3, step: 0.01, def: 0 },
      outsideSat: { label: 'Outside saturation %', min: 0, max: 200, step: 1, def: 100 },
    },
    data: { showMatte: false, invert: false },
  },
  cornerPin: {
    name: 'Corner Pin (4-point)', cat: 'Distort', gpu: true, pin: true,
    params: Object.fromEntries([['tl', 0, 0], ['tr', 100, 0], ['br', 100, 100], ['bl', 0, 100]].flatMap(([k, x, y]) => [
      [k + 'X', { label: `${k.toUpperCase()} X %`, min: -100, max: 200, step: 0.1, def: x }], [k + 'Y', { label: `${k.toUpperCase()} Y %`, min: -100, max: 200, step: 0.1, def: y }]])),
  },
  trackMatte: {
    name: 'Track Matte Key', cat: 'Mask', params: {},
    data: { track: null, mode: 'alpha', hideMatte: true },
    choices: { mode: { label: 'Matte', options: { alpha: 'Alpha matte', alphaInv: 'Alpha inverted', luma: 'Luma matte', lumaInv: 'Luma inverted' } } },
  },
  depthBlur: {
    name: 'AI Portrait Blur (depth)', cat: 'Depth', gpu: true, depth: true,
    params: { focus: { label: 'Focus distance %', min: 0, max: 100, step: 1, def: 85 }, range: { label: 'In-focus range %', min: 1, max: 100, step: 1, def: 18 }, amount: { label: 'Blur px', min: 0, max: 40, step: 0.5, def: 12 } },
    data: { depthAssetId: null },
  },
  depthFog: {
    name: 'AI Depth Fog / Haze', cat: 'Depth', gpu: true, depth: true,
    params: { start: { label: 'Fog starts %', min: 0, max: 100, step: 1, def: 35 }, end: { label: 'Full fog %', min: 0, max: 100, step: 1, def: 95 }, density: { label: 'Density %', min: 0, max: 100, step: 1, def: 70 } },
    data: { depthAssetId: null, color: '#c8d2dc' },
  },
  parallax: {
    name: 'AI 3D Photo (parallax)', cat: 'Depth', gpu: true, depth: true,
    params: {
      angle: { label: 'Direction °', min: 0, max: 360, step: 1, def: 0 }, amount: { label: 'Depth shift %', min: 0, max: 10, step: 0.1, def: 3 },
      speed: { label: 'Cycles / s', min: 0, max: 2, step: 0.01, def: 0.25 }, phase: { label: 'Phase', min: 0, max: 6.28, step: 0.01, def: 0 },
      zoom: { label: 'Zoom %', min: 0, max: 30, step: 0.5, def: 6 }, focus: { label: 'Pivot depth %', min: 0, max: 100, step: 1, def: 50 },
    },
    data: { depthAssetId: null },
  },
  gaussianBlur: { name: 'Gaussian Blur', cat: 'Blur', params: { radius: { label: 'Blurriness', min: 0, max: 100, step: 0.5, def: 8 } } },
  motionBlur: {
    name: 'Directional Blur', cat: 'Blur',
    params: { angle: { label: 'Direction', min: 0, max: 360, step: 1, def: 0 }, distance: { label: 'Length', min: 0, max: 200, step: 1, def: 30 } },
  },
  sharpen: { name: 'Sharpen', cat: 'Detail', gpu: true, params: { amount: { label: 'Amount', min: 0, max: 300, step: 1, def: 60 } } },
  // Fix pixelated / low-res footage and photos: edge-aware upscale to the output size, block & noise clean-up that keeps
  // edges, then contrast-adaptive sharpening. data.srcScale = how much the real detail was already enlarged (auto-detected).
  enhance: {
    name: 'Enhance (fix pixelated)', cat: 'Detail', gpu: true, upscale: true,
    params: { clean: { label: 'Clean blocks & noise', min: 0, max: 100, step: 1, def: 50 }, detail: { label: 'Restore detail', min: 0, max: 100, step: 1, def: 45 } },
    data: { srcScale: 1, auto: '' },
  },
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
  animIn: { name: 'Animation In', cat: 'Animation', motion: true, params: { dur: { label: 'Duration (s)', min: 0.1, max: 3, step: 0.05, def: 0.6 } }, data: { style: 'zoomIn' }, choices: { style: { label: 'Style', options: ANIM_LABELS } } },
  animOut: { name: 'Animation Out', cat: 'Animation', motion: true, params: { dur: { label: 'Duration (s)', min: 0.1, max: 3, step: 0.05, def: 0.6 } }, data: { style: 'fade' }, choices: { style: { label: 'Style', options: ANIM_LABELS } } },
  combo: { name: 'Combo Animation (loop)', cat: 'Animation', motion: true, params: { speed: { label: 'Speed', min: 0.2, max: 3, step: 0.05, def: 1 }, amount: { label: 'Strength %', min: 0, max: 200, step: 1, def: 100 } }, data: { style: 'pendulum' }, choices: { style: { label: 'Style', options: COMBO_LABELS } } },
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
  filter: { name: 'Filter', cat: 'Filters', params: { amount: { label: 'Intensity %', min: 0, max: 100, step: 1, def: 100 } }, data: { look: 'clearDay' }, choices: { look: { label: 'Filter', options: Object.fromEntries(Object.entries(FILTERS).map(([k, f]) => [k, `${f.cat} › ${f.name}`])) } } },
  // CapCut-style video effect groups (drawn in engine/fxExtra.js)
  heartsFx: { name: 'Floating Hearts', cat: 'Decor', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  snowFx: { name: 'Snowfall', cat: 'Decor', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  petalsFx: { name: 'Falling Petals', cat: 'Decor', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  bubblesFx: { name: 'Bubbles', cat: 'Decor', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  emojiRainFx: { name: 'Emoji Rain', cat: 'Decor', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } }, data: { emoji: '❤️' }, choices: { emoji: { label: 'Emoji', options: { '❤️': '❤️ Hearts', '🎉': '🎉 Party', '⭐': '⭐ Stars', '💰': '💰 Money', '🌸': '🌸 Flowers', '😂': '😂 Laughing', '🎄': '🎄 Trees', '❄️': '❄️ Snow', '🔥': '🔥 Fire', '👍': '👍 Likes', '🎈': '🎈 Balloons' } } } },
  rainFx: { name: 'Rain', cat: 'Decor', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  bokehFx: { name: 'Bokeh Lights', cat: 'Sparkle', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  starsFx: { name: 'Twinkle Stars', cat: 'Sparkle', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  goldDustFx: { name: 'Gold Dust', cat: 'Sparkle', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  confettiFx: { name: 'Confetti', cat: 'Celebrate', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  fireworksFx: { name: 'Fireworks', cat: 'Celebrate', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  leavesFx: { name: 'Autumn Leaves', cat: 'Decor', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  sakuraFx: { name: 'Cherry Blossoms', cat: 'Decor', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  butterfliesFx: { name: 'Butterflies', cat: 'Decor', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  lanternsFx: { name: 'Floating Lanterns', cat: 'Decor', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  balloonsFx: { name: 'Balloons', cat: 'Celebrate', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  glitterFx: { name: 'Glitter', cat: 'Sparkle', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  shootingStarsFx: { name: 'Shooting Stars', cat: 'Sparkle', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  sunbeamsFx: { name: 'Sunbeams', cat: 'Overlay', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 100 } } },
  lightningFx: { name: 'Lightning', cat: 'Overlay', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 100 } } },
  paperFx: { name: 'Old Paper', cat: 'Texture', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 80 } } },
  dustFx: { name: 'Dust & Scratches', cat: 'Texture', params: { amount: { label: 'Amount %', min: 0, max: 200, step: 1, def: 100 } } },
  halftoneFx: { name: 'Comic Dots', cat: 'Comics', params: { size: { label: 'Dot size', min: 3, max: 30, step: 0.5, def: 9 } }, data: { mode: 'color' }, choices: { mode: { label: 'Colors', options: { color: 'Color', mono: 'Black & white', pop: 'Pop art' } } } },
  comicFx: { name: 'Comic Book', cat: 'Comics', params: { amount: { label: 'Ink lines %', min: 0, max: 100, step: 1, def: 70 } } },
  sketchFx: { name: 'Pencil Sketch', cat: 'Comics', params: { amount: { label: 'Darkness %', min: 10, max: 100, step: 1, def: 70 } }, data: { mode: 'pencil' }, choices: { mode: { label: 'Style', options: { pencil: 'Pencil', color: 'Colored pencil' } } } },
  splitFx: { name: 'Split Screen', cat: 'Split', params: { gap: { label: 'Border px', min: 0, max: 40, step: 1, def: 6 } }, data: { mode: '4' }, choices: { mode: { label: 'Layout', options: { '2': '2 side by side', '2v': '2 top & bottom', '3': '3 columns', '4': '4 (2 × 2)', '9': '9 (3 × 3)' } } } },
  scanlinesFx: { name: 'Old TV', cat: 'Screen', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 70 } } },
  rgbScreenFx: { name: 'LED Screen', cat: 'Screen', params: { size: { label: 'Pixel size', min: 3, max: 20, step: 0.5, def: 6 } } },
  recFx: { name: 'Camcorder REC', cat: 'Screen', params: {} },
  film8mmFx: { name: '8mm Film', cat: 'Retro', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 80 } } },
  duotoneFx: { name: 'Duotone', cat: 'Retro', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 100 } }, data: { mode: 'pinkBlue' }, choices: { mode: { label: 'Colors', options: { pinkBlue: 'Pink & blue', orangeTeal: 'Orange & teal', purpleGold: 'Purple & gold', redNavy: 'Red & navy', greenYellow: 'Green & yellow' } } } },
  rippleFx: { name: 'Ripple Wave', cat: 'Distort', params: { amount: { label: 'Wave size', min: 0, max: 60, step: 0.5, def: 14 }, speed: { label: 'Speed', min: 0, max: 5, step: 0.05, def: 1.5 } } },
  fisheyeFx: { name: 'Fisheye', cat: 'Distort', params: { amount: { label: 'Bulge %', min: -60, max: 100, step: 1, def: 50 } } },
  reflectionFx: { name: 'Water Reflection', cat: 'Distort', params: { split: { label: 'Water line %', min: 40, max: 85, step: 1, def: 65 } } },
  neonEdgeFx: { name: 'Neon Edges', cat: 'Stylize', params: { amount: { label: 'Glow %', min: 0, max: 100, step: 1, def: 70 } } },
  // effects pack (fxPack.js)
  lensFlareFx: { name: 'Lens Flare', cat: 'Light', params: { x: { label: 'Position X %', min: -20, max: 120, step: 0.5, def: 25 }, y: { label: 'Position Y %', min: -20, max: 120, step: 0.5, def: 25 }, intensity: { label: 'Intensity %', min: 0, max: 200, step: 1, def: 80 } }, data: { color: '#ffd9a0' }, colors: { color: 'Flare colour' } },
  glowFx: { name: 'Glow / Bloom', cat: 'Light', params: { threshold: { label: 'Threshold %', min: 0, max: 100, step: 1, def: 65 }, radius: { label: 'Radius', min: 1, max: 120, step: 1, def: 30 }, intensity: { label: 'Intensity %', min: 0, max: 200, step: 1, def: 70 } }, data: { color: '' }, colors: { color: 'Tint (empty = natural)' } },
  halationFx: { name: 'Film Halation', cat: 'Light', params: { threshold: { label: 'Threshold %', min: 0, max: 100, step: 1, def: 75 }, radius: { label: 'Spread', min: 1, max: 80, step: 1, def: 18 }, intensity: { label: 'Intensity %', min: 0, max: 200, step: 1, def: 60 } } },
  chromaticFx: { name: 'Chromatic Aberration', cat: 'Light', params: { amount: { label: 'Amount', min: -30, max: 30, step: 0.5, def: 6 } }, data: { mode: 'radial' }, choices: { mode: { label: 'Style', options: { radial: 'Lens (edges)', shift: 'Shift (whole frame)' } } } },
  lensDistortFx: { name: 'Lens Distortion', cat: 'Lens & blur', params: { amount: { label: 'Barrel + / pincushion −', min: -100, max: 100, step: 1, def: 30 } } },
  radialBlurFx: { name: 'Radial Zoom Blur', cat: 'Lens & blur', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 30 }, x: { label: 'Centre X %', min: 0, max: 100, step: 0.5, def: 50 }, y: { label: 'Centre Y %', min: 0, max: 100, step: 0.5, def: 50 } } },
  tiltShiftFx: { name: 'Tilt-Shift (miniature)', cat: 'Lens & blur', params: { focus: { label: 'Focus line %', min: 0, max: 100, step: 0.5, def: 55 }, width: { label: 'Sharp band %', min: 0, max: 100, step: 0.5, def: 22 }, soft: { label: 'Softness %', min: 1, max: 60, step: 0.5, def: 18 }, blur: { label: 'Blur', min: 0, max: 40, step: 0.5, def: 12 }, saturation: { label: 'Extra colour %', min: 0, max: 100, step: 1, def: 25 } } },
  heatHazeFx: { name: 'Heat Haze / Turbulence', cat: 'Lens & blur', params: { amount: { label: 'Strength', min: 0, max: 40, step: 0.5, def: 6 }, scale: { label: 'Size %', min: 5, max: 100, step: 1, def: 40 }, speed: { label: 'Speed', min: 0, max: 5, step: 0.05, def: 1 } } },
  echoFx: { name: 'Echo / Time Trails', cat: 'Time', params: { echoes: { label: 'Echoes', min: 1, max: 12, step: 1, def: 4 }, delay: { label: 'Frames apart', min: 1, max: 15, step: 1, def: 3 }, decay: { label: 'Fade %', min: 5, max: 98, step: 1, def: 60 } }, data: { mode: 'blend' }, choices: { mode: { label: 'Mix', options: { blend: 'Blend', add: 'Add (glowing trails)' } } } },
  posterizeTimeFx: { name: 'Posterize Time (choppy)', cat: 'Time', params: { fps: { label: 'Frames per second', min: 1, max: 30, step: 1, def: 8 } } },
  denoiseFx: { name: 'Denoise', cat: 'Time', params: { amount: { label: 'Frame-to-frame %', min: 0, max: 100, step: 1, def: 50 }, spatial: { label: 'In each frame %', min: 0, max: 100, step: 1, def: 0 } } },
  deflickerFx: { name: 'Flicker Removal', cat: 'Time', params: { strength: { label: 'Strength %', min: 0, max: 100, step: 1, def: 100 }, smooth: { label: 'Smoothing %', min: 0, max: 98, step: 1, def: 70 } } },
  dropShadowFx: { name: 'Drop Shadow', cat: 'Layer', params: { distance: { label: 'Distance', min: 0, max: 200, step: 1, def: 12 }, angle: { label: 'Angle °', min: 0, max: 360, step: 1, def: 135 }, blur: { label: 'Softness', min: 0, max: 100, step: 1, def: 14 }, opacity: { label: 'Opacity %', min: 0, max: 100, step: 1, def: 60 } }, data: { color: '#000000' }, colors: { color: 'Shadow colour' } },
  strokeFx: { name: 'Stroke / Outline', cat: 'Layer', params: { width: { label: 'Width', min: 0, max: 60, step: 0.5, def: 6 } }, data: { color: '#ffffff', mode: 'outside' }, colors: { color: 'Outline colour' }, choices: { mode: { label: 'Where', options: { outside: 'Outside (behind)', over: 'Over the edge' } } } },
  motionTileFx: { name: 'Motion Tile', cat: 'Layer', params: { tiles: { label: 'Tiles across', min: 1, max: 8, step: 1, def: 3 } }, data: { mode: 'mirror' }, choices: { mode: { label: 'Edges', options: { mirror: 'Mirror (seamless)', repeat: 'Repeat' } } } },
  skinSmoothFx: { name: 'Skin Smoothing', cat: 'Portrait', params: { amount: { label: 'Amount %', min: 0, max: 100, step: 1, def: 50 } } },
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
  morphCut: 'Morph Cut (hide jump cuts)', lumaWipe: 'Luma Wipe', cubeSpin: 'Cube Spin 3D', flip3d: 'Flip 3D', pageCurl: 'Page Curl', swirl: 'Swirl', inkReveal: 'Ink / Brush Reveal', smoothZoom: 'Smooth Zoom',
};
/** Library groups for transitions (names above). */
export const TRANSITION_GROUPS = [
  ['Basic', ['dissolve', 'dipBlack', 'dipWhite', 'blurDissolve', 'flash']],
  ['Slide & push', ['slideLeft', 'slideRight', 'slideUp', 'slideDown', 'pushLeft', 'pushRight', 'pushUp', 'pushDown']],
  ['Camera moves', ['whipPan', 'whipUp', 'zoomIn', 'zoomOut', 'zoomBlur', 'spin', 'shake', 'bounceDrop', 'squeeze']],
  ['Shapes & wipes', ['wipeLeft', 'wipeRight', 'wipeUp', 'wipeDown', 'circle', 'heart', 'diamond', 'clockWipe', 'split', 'blinds', 'tiles']],
  ['Glitch & light', ['glitch', 'rgbSplit', 'pixelate', 'filmBurn', 'lightLeak']],
  ['3D & organic', ['morphCut', 'lumaWipe', 'cubeSpin', 'flip3d', 'pageCurl', 'swirl', 'inkReveal', 'smoothZoom']],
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

export const TEXT_ANIMS = { none: 'None', fade: 'Fade', pop: 'Pop', slideUp: 'Slide Up', slideDown: 'Slide Down', slideLeft: 'Slide Left', slideRight: 'Slide Right', typewriter: 'Typewriter', zoom: 'Zoom', bounce: 'Bounce', blur: 'Blur In', rise: 'Rise', drop: 'Drop & bounce', spin: 'Spin', swing: 'Swing', elastic: 'Elastic', flash: 'Flash', blurZoom: 'Blur zoom', glitch: 'Glitch' };
export const LETTER_MOTIONS = { none: 'Still', wave: '〰 Wave', bounce: '⤒ Bounce', swing: '↻ Swing', float: '☁ Float', jelly: '◍ Jelly', zigzag: '⚡ Zigzag', shake: '〜 Shake', flicker: '💡 Flicker', popIn: '✦ Pop in one by one', dropIn: '⬇ Drop in one by one', spinIn: '🌀 Spin in one by one', riseIn: '⬆ Rise in one by one' };
export const TILE_MOTIONS = { none: 'Still', drift: '➜ Drift', shuffle: '🎲 Shuffle', colors: '🌈 Color shift' };
export const CAPTION_STYLES = { highlight: 'Word Highlight', keywords: 'Keywords', karaoke: 'Karaoke Fill', pop: 'Word Pop', boxed: 'Boxed Word', plain: 'Plain' };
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
  // ✨ Text effects (word art)
  art3d: { name: '3D Pop', text: { content: 'AMAZING', size: 170, weight: 400, font: 'Luckiest Guy', color: '#ffffff', stroke: '#111111', strokeWidth: 4, extrude: 14, extrudeColor: '#111111', animIn: 'pop', animOut: 'fade' } },
  artComic: { name: 'Comic Boom', text: { content: 'BOOM!', size: 190, weight: 400, font: 'Bangers', color: '#ffd43b', grad: ['#fff3bf', '#ffd43b', '#f76707'], stroke: '#111111', strokeWidth: 5, stroke2: '#ffffff', stroke2Width: 6, extrude: 8, extrudeColor: '#111111', letterSpacing: 4, animIn: 'pop', animOut: 'zoom' } },
  artGold: { name: 'Gold', text: { content: 'CONGRATS', size: 150, weight: 900, font: 'Montserrat', color: '#f5c518', grad: ['#fff3b0', '#f5c518', '#a8730c'], stroke: '#5c3d00', strokeWidth: 3, shadow: 16, shadowColor: '#00000088', animIn: 'zoom', animOut: 'fade' } },
  artChrome: { name: 'Chrome', text: { content: 'LEGEND', size: 160, weight: 400, font: 'Bungee', color: '#e9ecef', grad: ['#ffffff', '#9aa5b1', '#3d4852', '#e9ecef'], stroke: '#222222', strokeWidth: 3, extrude: 6, extrudeColor: '#222222', animIn: 'pop', animOut: 'fade' } },
  artCandy: { name: 'Candy', text: { content: 'SWEET', size: 170, weight: 700, font: 'Fredoka', color: '#ff8fab', grad: ['#ffc9e0', '#ff6fb5', '#9775fa'], stroke: '#ffffff', strokeWidth: 6, stroke2: '#7048e8', stroke2Width: 5, animIn: 'bounce', animOut: 'fade' } },
  artFire: { name: 'Fire', text: { content: 'HOT', size: 190, weight: 400, font: 'Bungee', color: '#ffa94d', grad: ['#fff3bf', '#ffa94d', '#e03131'], glow: true, glowColor: '#ff6b00', animIn: 'blur', animOut: 'fade' } },
  artIce: { name: 'Ice', text: { content: 'COOL', size: 180, weight: 400, font: 'Titan One', color: '#a5d8ff', grad: ['#ffffff', '#a5d8ff', '#4dabf7'], stroke: '#1864ab', strokeWidth: 3, glow: true, glowColor: '#74c0fc', animIn: 'zoom', animOut: 'fade' } },
  artRetro: { name: 'Retro 3D', text: { content: 'RETRO', size: 170, weight: 400, font: 'Righteous', color: '#ffd43b', stroke: '#e8590c', strokeWidth: 5, extrude: 12, extrudeColor: '#7c2d12', animIn: 'slideUp', animOut: 'fade' } },
  artDouble: { name: 'Double Outline', text: { content: 'HELLO', size: 170, weight: 400, font: 'Titan One', color: '#ffffff', stroke: '#111111', strokeWidth: 4, stroke2: '#ff4d6d', stroke2Width: 7, animIn: 'pop', animOut: 'fade' } },
  artXmas: { name: 'Christmas Candy', text: { content: 'MERRY XMAS', size: 150, weight: 400, font: 'Chewy', color: '#ff6b6b', grad: ['#ff8787', '#c92a2a'], stroke: '#ffffff', strokeWidth: 5, stroke2: '#2b8a3e', stroke2Width: 5, animIn: 'bounce', animOut: 'fade' } },
  artNeonBlue: { name: 'Neon Blue', text: { content: 'NIGHT', size: 160, weight: 400, font: 'Righteous', color: '#e7f5ff', stroke: '#22d3ee', strokeWidth: 3, glow: true, glowColor: '#22d3ee', animIn: 'blur', animOut: 'fade' } },
  artSticker: { name: 'Sticker Text', text: { content: 'yay!', size: 170, weight: 800, font: 'Baloo 2', color: '#e64980', stroke: '#ffffff', strokeWidth: 10, shadow: 14, shadowColor: '#00000066', animIn: 'pop', animOut: 'fade' } },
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
