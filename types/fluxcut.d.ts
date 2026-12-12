// FluxCut Studio data model. The app is plain JavaScript (no build step): these types are checked
// against the .js files with `npm run typecheck` (tsc --checkJs --noEmit) and are never shipped.
// Everything here is JSON: a project serializes as-is into IndexedDB and .fluxcut files.

export type ID = string;
export type Seconds = number;
export type Hex = string; // '#rrggbb'

// ── animation ───────────────────────────────────────────────────────
export type EaseName = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'backOut' | 'hold' | 'bezier';
export interface Keyframe {
  /** clip-local seconds */
  t: Seconds;
  v: number;
  /** easing of the segment that starts at this key */
  ease?: EaseName;
  /** cubic-bezier handles [x1, y1, x2, y2] when ease === 'bezier' */
  bz?: [number, number, number, number];
}
/** An animatable value: constant `v`, or keyframes `k` (when not empty), then an optional expression. */
export interface AnimProp {
  v: number;
  k: Keyframe[];
  /** expression evaluated after the keyframes (core/expr.js); `value` is the keyframed value */
  expr?: string | null;
  /** seed for wiggle() / random() in the expression, saved so the motion is the same every time */
  seed?: number;
}

// ── effects & color ─────────────────────────────────────────────────
export interface Effect {
  id: ID;
  /** a key of EFFECT_DEFS */
  type: string;
  enabled: boolean;
  params: Record<string, AnimProp>;
  /** non-animatable settings (colors, choices, LUT preset, auto tags) */
  data: Record<string, any>;
}
export interface EffectParamDef { label: string; min: number; max: number; step: number; def: number; }
export interface EffectDef {
  name: string;
  cat?: string;
  params: Record<string, EffectParamDef>;
  data?: Record<string, any>;
  choices?: Record<string, Record<string, string>>;
  colors?: Record<string, string>;
  gpu?: boolean;
}

export type ColorNodeKind = 'corrector' | 'parallel' | 'layer' | 'lut' | 'cst' | 'grain';
export interface ColorNode {
  id: ID;
  kind: ColorNodeKind;
  label?: string;
  enabled: boolean;
  /** corrector: lift/gamma/gain/offset wheels [r, g, b, master], saturation, contrast, curves… */
  params: Record<string, any>;
  /** optional window: limits the node to an area (rect / ellipse / pen path, may be tracked) */
  mask?: Record<string, any> | null;
  /** optional HSL qualifier: limits the node to a range of colors */
  qualifier?: Record<string, any> | null;
  /** layer node: blend mode of the top input */
  blend?: string;
  /** node-graph editor position */
  pos?: [number, number];
}
export interface ColorGrade {
  nodes: ColorNode[];
  /** [fromNodeId, toNodeId]; 'in' is the clip picture */
  edges: [ID, ID][];
  /** the node whose output is the graded picture */
  out: ID;
}

// ── clips ───────────────────────────────────────────────────────────
export type ClipType = 'video' | 'image' | 'audio' | 'text' | 'caption' | 'shape' | 'solid' | 'adjustment' | 'compound' | 'multicam' | 'null';
export interface ClipProps {
  x: AnimProp; y: AnimProp; scaleX: AnimProp; scaleY: AnimProp; rotation: AnimProp;
  anchorX: AnimProp; anchorY: AnimProp; opacity: AnimProp;
  /** playback rate (keyframes = speed ramp) */
  speed: AnimProp;
  /** dB */
  volume: AnimProp;
  pan: AnimProp;
  /** 3D (core/space3d.js), made on first use: tilt around X (+ = top edge away), turn around Y (+ = right edge away), depth (+ = further) */
  rotX?: AnimProp; rotY?: AnimProp; z?: AnimProp;
  [k: string]: AnimProp;
}
export interface ClipAudio {
  detached: boolean; fadeIn: Seconds; fadeOut: Seconds; fadeCurve: 'power' | 'linear' | string;
  stem: 'full' | 'voice' | 'music' | string; denoise: number; muted: boolean;
  voice?: Record<string, any> | null;
  /** 5.1 position when not routed to a bus */
  surround?: string;
}
export interface Transition { type: string; duration: Seconds; }
export interface TextStyle {
  content: string; font: string; size: number; weight: number; italic: boolean; color: Hex;
  stroke: Hex; strokeWidth: number; bg: Hex; bgOpacity: number; align: 'left' | 'center' | 'right';
  shadow: number; shadowColor: Hex; lineHeight: number; letterSpacing: number;
  animIn: string; animOut: string; animDur: Seconds;
  [k: string]: any;
}
export interface Take { assetId?: ID; in?: Seconds; name?: string; reverse?: boolean; effects?: Effect[]; crop?: Clip['crop']; masks?: any; }

export interface Clip {
  id: ID;
  type: ClipType;
  trackId: ID | null;
  assetId: ID | null;
  name: string;
  /** timeline seconds */
  start: Seconds;
  duration: Seconds;
  /** source seconds where the clip starts */
  in: Seconds;
  enabled: boolean;
  reverse: boolean;
  frameBlend: false | 'blend' | 'optical' | string;
  uniform: boolean;
  fit: 'fit' | 'fill' | 'stretch' | 'none';
  blend: string;
  crop: { l: number; t: number; r: number; b: number };
  props: ClipProps;
  effects: Effect[];
  transitionIn: Transition | null;
  audio: ClipAudio;
  linkId: ID | null;
  groupId: ID | null;
  color: Hex | null;
  /** clip colour label (core/clipExtras.js) */
  label?: string;
  /** punch-in zoom (ops.punchIn): the scale before it, to punch back out */
  punch?: { from: number; fromY?: number };
  /** Canva-style frame (core/frames.js): the picture covers this shape; iz zoom ≥ 1, ix / iy slide −1…1; placeholder = empty */
  frame?: { shape: string; w: number; h: number; r?: number; iz?: number; ix?: number; iy?: number; placeholder?: boolean };
  /** Magic Enhance plan and strength (core/magicPlan.js) */
  magic?: { plan: any; strength: number; report: string[]; at: number };
  /** auditions: alternative takes sharing this slot */
  takes?: Take[];
  take?: number;
  /** node-based grade (Color workspace); applied after the effect stack's own color effects */
  grade?: ColorGrade | null;
  /** magnetic timeline: the primary-storyline clip this one is attached to, and its offset from that clip's start */
  connectedTo?: ID | null;
  connOffset?: Seconds;
  // type-specific
  text?: TextStyle;
  caption?: { words: { text: string; start: Seconds; end: Seconds }[]; style: string; highlight: Hex; maxWords: number; [k: string]: any };
  shape?: { kind: string; fill: Hex; stroke: Hex; strokeWidth: number; w: number; h: number; radius?: number; emoji?: string; [k: string]: any };
  solid?: { color: Hex };
  compoundId?: ID;
  multicamId?: ID;
  cuts?: { t: Seconds; angle: number }[];
  [k: string]: any;
}

// ── tracks, assets, project ─────────────────────────────────────────
export type TrackKind = 'video' | 'text' | 'adjustment' | 'audio';
export interface Track {
  id: ID; kind: TrackKind; name: string; locked: boolean; hidden: boolean; muted: boolean; solo: boolean;
  gainDb: number; pan: number; height: number;
  /** audio bus routing: 'dialogue' | 'music' | 'sfx' */
  bus?: string | null;
  /** magnetic timeline: the primary storyline track */
  primary?: boolean;
  [k: string]: any;
}
export interface Asset {
  id: ID; name: string; kind: 'video' | 'image' | 'audio'; mime: string; size: number;
  duration: Seconds; width: number; height: number; hasAudio: boolean;
  internal?: boolean; linked?: boolean; large?: boolean; createdAt?: number;
  /** detected source color (engine/colorProbe.js) */
  color?: { primaries?: string; transfer?: string; matrix?: string; flat?: number } | null;
  transcript?: any;
  music?: { bpm: number; [k: string]: any };
  [k: string]: any;
}
export interface Marker { id?: ID; t: Seconds; type?: string; label?: string; color?: Hex; commentId?: ID; [k: string]: any; }
export interface Comment {
  id: ID; t: Seconds; tEnd?: Seconds | null; author: string; text: string;
  drawing?: { color: Hex; width: number; pts: [number, number][] }[] | null;
  resolved: boolean; created: number; updated: number;
  replies: { id: ID; author: string; text: string; created: number }[];
}
export interface Settings { width: number; height: number; fps: number; aspect: string; background: Hex; sampleRate: number; [k: string]: any; }
/** A stored timeline that is not open (the open one lives in project.tracks / project.clips). */
export interface CompoundEntry {
  id: ID; name: string; tracks: Track[] | null; clips: Record<ID, Clip> | null; duration: Seconds;
  /** one of the project's timelines (not a compound clip made from a selection) */
  timeline?: boolean; markers?: Marker[] | null; inPoint?: Seconds | null; outPoint?: Seconds | null;
  width?: number; height?: number; aspect?: string;
}
export interface Project {
  version: number; id: ID; name: string; createdAt: number; updatedAt: number;
  kind?: 'edit' | 'short' | 'reel' | 'director';
  settings: Settings;
  assets: Record<ID, Asset>;
  tracks: Track[];
  clips: Record<ID, Clip>;
  markers: Marker[];
  imageDocs: Record<ID, any>;
  master: { gainDb: number; [k: string]: any };
  inPoint: Seconds | null;
  outPoint: Seconds | null;
  /** Nested timelines: compound clips, and (timeline: true) the project's other timelines. The open timeline's
   *  entry has tracks / clips set to null while its content is in tracks / clips above. */
  compounds?: Record<ID, CompoundEntry>;
  multicams?: Record<ID, any>;
  comments?: Comment[];
  deletedComments?: ID[];
  /** the project's timelines in order (absent in old projects: one timeline, "Main") */
  timelines?: { id: ID; name: string }[];
  /** id of the open timeline */
  activeTimeline?: ID;
  [k: string]: any;
}
