# FluxCut Studio — Architecture

FluxCut is a browser-based hybrid AI + manual non-linear editor (NLE) and photo studio.
It is a **zero-build static web app** (vanilla ES modules), so it runs directly on
GitHub Pages or any static host. Heavy optional pieces (Whisper captions, AI background
removal, MP4/WebM muxers) are lazy-loaded from a CDN only when used.

---

## 0. System map

```mermaid
flowchart LR
  subgraph UI["UI (js/ui)"]
    TL[Timeline] --- VW[Viewer / monitors] --- IN[Inspector · graph · color nodes]
    MB[Media · Library · AI panels] --- CB[✨ search / Ask AI]
  end
  subgraph CORE["State (js/core)"]
    ST[store.commit] --> HI[history: forward / reverse patches]
    ST --> PJ[(Project JSON<br/>types/fluxcut.d.ts)]
    KF[keyframes · expressions]
  end
  subgraph ENGINE["Engines (js/engine)"]
    RN{renderFrame} -->|WebGPU available| GPU[gpu/ compositor + WGSL]
    RN -->|fallback| C2D[Canvas 2D + WebGL effects]
    AU[Web Audio graph<br/>buses · fx · 5.1]
    PB[playback] --> RN
    PB --> AU
    EX[export: WebCodecs · MP4 / WebM · WAV · stems] --> RN
    EX --> AU
    MD[media: decode · proxies · demux] --> RN
    CV[convert: ffmpeg.wasm on request]
  end
  subgraph AI["AI workers (js/ai)"]
    WH[Whisper · translate · TTS] 
    VI[vision · tracking · masks · object removal]
    AT[audio tools · stems · music]
  end
  UI -->|commit| ST
  ST -->|'project' / 'ui' events| UI
  PJ --> RN
  PJ --> AU
  UI --> AI
  AI -->|commit results as clips / effects| ST
  PJ <--> SG[(IndexedDB · .fluxcut files)]
```

### Renderers

`renderFrame` (engine/renderer.js) hands each frame to the **WebGPU renderer** (engine/gpu) when the browser has
WebGPU and View → Renderer isn't set to *Compatible*. The GPU builds the frame in an `rgba16float` texture
(premultiplied, like a canvas): each clip's picture is uploaded (stills are cached), cropped, run through its
effects as WGSL passes, and placed with its transform, opacity and blend mode (all 17 modes, W3C formulas).
Clips that use something not ported yet (masks, track mattes, motion blur, effects without a WGSL version,
compound clips) are drawn by the Canvas renderer into a transparent layer that the GPU blends in, so nothing is
lost. The finished frame is copied into the caller's 2D canvas, so the viewer, scopes, thumbnails and export
are unchanged. Nested renders (compound clips) and Node tests use the Canvas path.

| | WebGPU now | Canvas fallback |
|---|---|---|
| Effects | color, wheels, HSL, LUT, curves, qualifier, CST, chroma key, corner pin, sharpen, enhance, vignette, grain, glitch, spotlight, magnifier, chromatic aberration, lens distortion, radial blur | everything else |
| Transitions | dissolve, dips, flash, 4 wipes, circle, diamond, clock, luma wipe, 4 slides, 4 pushes, zoom in/out, spin | the other 23 |

`gpuParity(asset)` and `gpuSpeed(asset)` in engine/gpu/index.js compare the two renderers in the browser.
A lost GPU device is rebuilt; any GPU error switches to the Canvas renderer for the session.

### 3D layers (2.0)

core/space3d.js. A clip's props can carry `rotX`, `rotY` and `z` (made the first time they are used, so older projects
load unchanged), and the 3D In / Out / Combo animations add `drx` / `dry` / `dz` through `motionMods`. `mapper3D` maps a
clip-local point through scale → spin (Z) → tilt (X, + = top edge away) → turn (Y, + = right edge away) → position → a
perspective camera 1.4 × the long side of the frame away (`settings.perspective` changes the lens). The Canvas renderer
draws a 3D clip as a 14 × 14 mesh (8 × 8 while playing) of affine-mapped triangles into a frame-sized layer, each grown
about its incentre so neighbours overlap without seams, then composites the layer with the clip's opacity, blend
mode and blur. `clipRoute` sends 3D clips down the Canvas path on WebGPU, so preview, GPU and export match.
The viewer's gizmo outline uses `clipPointMapper`, so it follows the perspective.

### Floating clip toolbar (2.0)

ui/clipToolbar.js sits over the program monitor while a clip is selected and calls the same ops as the menus
(`trimToPlayhead`, `setVolume`, `setMuted`, `setFade`, `punchIn`, `transitionToAll`… in core/ops.js). Sliders wrap
their drag in a store gesture, so a drag is one undo step. The viewer reserves `toolbarSpace()` at the top so the
picture is not covered. The v2 look is css/pro.css, loaded after app.css (tokens, floating panels, toolbar).

### Smarter Agent (2.8) and Ready to Publish (2.9)

ai/mediaPick.js scores every file for a request: `topicOf` takes the subject out of the instruction, the CLIP index of
ai/search.js gives the best frame similarity per file (only when the model is cached or the user asks), names, folder paths
and transcripts count through `mentions`, and the media report rules out duplicates, mostly black or blurry files, logos and
sound effects; it never skips every picture. The plan keeps `plan.media`, and the cut step passes the kept ids to `aiEdit`,
which hands `assetIds` to `autoEdit`. ai/copilot.js gained `rangeOf`, looks (`applyLook` on the clip's Basic Correction or a
filter effect), text, fades, `rippleCut` (every unlocked track; music beds, adjustment layers and texts spanning the range get
shorter instead of split), whole-video tightening, a follow-up memo (`copilotMemo`), and content references resolved through
ai/copilotFind.js (`contentFinder` by name then CLIP, `saidFinder` / `transcriptWords` from the timeline transcript, `pickOne`
asks when two shots tie). `copilotRun` takes a `finder` so tests inject both. The store's `stopSignal` makes `commit` throw
once the agent's Stop is pressed, so a step stops at its next edit; the panel ends any open gesture afterwards. Cursors come
from ui/agentStudio.js `withCursor` with the AI Team's targets (`TARGET`). core/scenes.js now owns `pictureEnd` / `fitTails`,
and `deleteScene` fits music inside its commit.

engine/preflight.js is the export check: `staticChecks` (pure: gaps, flash frames, tails, text boxes from `textBox` against
the 90 % safe area and the 9:16 platform UI zones, `minTextPx`, offline media), `soundChecks` (measureLoudness against
`CHECK_TARGETS`), `pictureChecks` (frame luma every 0.5 s, black for over 1 s), `applyFix` (gap closing re-finds the gap by length,
so earlier fixes can't shift it onto content). ui/exportCheck.js is the window and `fixIssues`; the agent's last plan step
runs the same. ai/voiceInput.js records with MediaRecorder and transcribes with `models.transcribe` in the UI language.
core/checkpoints.js adds `projectAt` (a copy for viewing) and `applyParts` (music: unlinked audio; titles: text and captions,
with their tracks), used by ui/compareVersions.js, which renders both versions with `prepareFrame` + `renderFrame`. Recipes are
plans in localStorage (`recipeFromPlan` / `planFromRecipe`). storage.js writes checkpoints into the project file and
`mergeCheckpoints` reads them back. The master limiter is `limiterNode` in engine/audio.js: DynamicsCompressorNode always
adds makeup gain (0.6 × the reduction at full scale, `limiterMakeupDb`), so a gain node after it takes that back. The
compressor still lets very short hits through, so the loudness fix searches for the loudest master gain whose measured peaks
stay under −1 dB, and the check reports a mix that is capped by its peaks as information, without a Fix.

### AI Agent (2.7)

ui/agentPanel.js is the AI Agent tab. A message goes to the timeline co-pilot first (ai/copilot.js: `copilotParse` is pure and
turns "the third clip", "this clip", "the intro" into a shot reference; `resolve` maps it to a shot of `scenesOf` using the
selection, then the playhead; `copilotRun` edits through core/scenes.js and core/ops.js, so a shot moves with its titles and
overlays and every change is one undo step). Requests to edit the whole video become a plan (`planFromInstruction`, built on
`planFolder` and `AGENT_SKILLS`) that runs only after Approve, one step at a time so Pause and Stop work between steps; a
checkpoint is saved first and *Undo agent edit* restores it. Anything else goes to the AI Editor's `chat`, then Ask AI.
ai/mediaReport.js builds the media report from the cached analyses (black and blurry stretches from frame brightness and
edge detail, a 64-bit dHash of a frame for near-duplicates, full-scale sample runs for clipping, `roleOf` for the file's role)
and keeps it on the project. core/checkpoints.js stores snapshots of the edit (tracks, clips, timelines, folders… not
analyses) in IndexedDB meta per project, newest 20, automatic ones pruned first; restoring is a commit, and assets are a union
so media imported since stays. The AI history is a capped list on the project, changed outside commits (absorbed into the
baseline, so undo never removes it). ui/platforms.js copies the open timeline per platform group (same shape and length share
one), runs `autoReframe` and `cutToLength`, and can export each with `exportVideo({ project: timelineProject(…) })`.
core/keywords.js picks caption keywords for the `keywords` caption style; core/bins.js is folders with `parent`
(descendants, paths from imported folders via `f._dir` in ui/dropFiles.js, `sortIntoFolders` by role).

### AI team: folder auto-edit (2.6)

ai/agentTeam.js plans an edit from a folder (`planFolder`: style from the folder name, then from the media mix; shape from
shot orientation; length from the media and the song; `titleFromFolder`) and runs it as five agents. Each step goes through
`ui.agent(k).do(label, fn, { target })`: the UI moves that agent's cursor to the target and runs `fn`, which is a real edit:
`aiEdit` with no skills builds the first cut (in a new project, because it rebuilds the timeline), then each AI Editor skill
runs on its own through `polish(style, new Set([id]))`. The Editor and Colorist chains run concurrently, then Sound and
Titles (they need the final timing); sound design runs last. ui/agentStudio.js is the folder dialog (showDirectoryPicker,
`<input webkitdirectory>` or a dropped folder via ui/dropFiles.js), the team panel and the cursors (`screenPointAt` in
ui/timeline.js maps a time on a track to the screen). The undo index before the first cut is kept for *Undo the whole edit*.

### Charts, path editing, translations (2.5)

engine/charts.js draws a chart (shape clip, `kind: 'chart'`) from `{ type, labels, values, palette, prefix, suffix, grow, … }`;
`itemProgress` staggers the grow-in; the renderer caches the picture once the animation is over. ui/chartDialog.js edits it with
a live preview. The viewer draws the selected layer's Position keyframes as a path (core/motionPath.js `samplePath`,
`pathKeyTimes`) and edits them with `movePathKey` / `removePathKey` (one undo step per drag). The clip toolbar keeps
less-used tools in a More ⋯ menu whose items can open their own popovers. locales/tl.json and es.json carry the 2.0–2.5
phrases; canvas-drawn hints go through `t()`. ui/whatsNew.js shows the release notes once per version for returning users.

### Faster rendering (2.4)

engine/export.js waits without timers: `encoderRoom` resolves on the VideoEncoder 'dequeue' event (polling only where the
browser lacks it, with a 5 s guard) and `yieldNow` yields through a MessageChannel (created on first use, unref'd for Node),
because background tabs throttle setTimeout. The frame loop prefetches `prepareFrame` for frame i + 1 after rendering frame i.
engine/renderer.js keeps an LRU of processed pictures (`stillCache`, 16 entries) for image clips whose effects are all in
`STATIC_FX` with no keyframes or expressions, keyed by asset, source size, processing scale, crop, effect values and grade
(`stillKey`). The in-frame Denoise is the `surfaceDenoise` WebGL pass (engine/gl.js), with the CPU loop as the fallback.

### Motion paths, drawing, writing, translation, mockups (2.3)

core/motionPath.js: while recording (ui/viewer.js `armMotionRecord`), the transport plays and the layer's x / y follow the
pointer outside history; on release the props are put back and `applyMotion` writes the thinned path (time-aware
Ramer–Douglas–Peucker: keeps the shape and the speed changes) as Position keyframes, replacing only keys inside the recorded
range: one undo step. engine/drawing.js: a drawing is a shape clip (`kind: 'drawing'`, strokes of points in the drawing's own
px); `renderDrawing` caches by a version counter and the draw-on progress. ui/drawTool.js maps pointer positions through the
inverse clip matrix. ai/magicWrite.js: built-in pattern writer (offline), else Claude / the loaded local model.
ai/translateDesign.js: unique lines through `getTranslator`, optionally on a duplicated timeline; caption words are
re-spread over the original time span. Mockups are frames with `frame.device` (core/frames.js `drawDevice`: body behind the
screen, details in front).

### Frames, scenes and templates (2.2)

core/frames.js: `clip.frame = { shape, w, h, iz, ix, iy, placeholder }`. `clipGeometry` uses the frame box as the clip's size
(no fit, no crop), so the gizmo, hit tests and the clip's transform move and resize the frame; `drawFramed` (renderer) clips to
`framePath` and draws the picture with `coverRect` (covers the box, zoom iz ≥ 1, slide ix / iy within the overflow). An empty frame
is a solid clip with `placeholder: true`; the viewer outlines it (monitor only) and fills it on a media-bin drop. Framed clips take
the Canvas path on WebGPU. Grids (`LAYOUTS` → `layoutBoxes`) are frames on their own tracks over a background, grouped. Smart
guides (ui/viewer.js) snap the dragged layer's box edges / centre to the frame and to the other visible layers' boxes.
core/scenes.js: a scene is a main-track clip plus the clips connected to it or lying inside it; `moveScene` lays the scenes back
to back in the new order, `duplicateScene` / `deleteScene` / `addScene` ripple what follows. ui/storyboard.js shows them as cards.
core/templates.js: scenes of backgrounds, frame layouts and titles (sizes as fractions of the frame), applied in one commit.

### Magic Enhance and Studio Sound (2.1)

ai/magicEnhance.js measures a clip: `clipStats` (luma median / spread, colour balance, from ai/vision.js), `analyzeClip`
(real detail and compression blocks, engine/quality.js) and `noiseSigma` (Immerkær's Laplacian-difference estimate on a
native-resolution centre crop, flatter half of the picture only). `planEnhance` turns that into a plan: Basic Correction values
(with shadow lift below a median luma of 0.22), the temporal Video Denoise amount (video only) and the Enhance clean / detail
values (sharpening is reduced when the noise, as it will look after brightening, is high). core/magicPlan.js puts the plan on
the clip as ordinary effects tagged `data.magic` (denoise → Enhance → colour, before the clip's own effects) and keeps it in
`clip.magic`, so the strength slider rescales it without looking again and Remove takes exactly those effects off.
ai/studioSound.js chains `denoiseClip` (spectral, on device), a voice preset and a gain from the clean voice's gated loudness
(`LoudnessMeter`, BS.1770) to −16 LUFS. `frameBlend: 'smooth'` uses the optical-flow interpolation of slow motion at any
speed, for exports at a higher frame rate than the footage (paused frames and export only, not live playback).

### Node-based color

`clip.grade = { nodes, edges, out }` (engine/grade.js), edited in the Color workspace's *Color nodes* panel
(ui/colorNodes.js). Node kinds: **corrector** (lift / gamma / gain / offset wheels, primaries, curves, sharpen,
blur, limited by a circle / rectangle window and / or an HSL qualifier), **parallel** (inputs mixed equally),
**layer** (last input on top, with a blend mode), **LUT**, **CST** and **grain / halation**. `compileGrade` turns
the graph into steps in order (nodes cut off from the clip, and loops, are skipped). The grade runs after the
clip's effect stack, with the same math on both renderers: gl.js / cpufx.js passes on Canvas, WGSL passes plus
`nodeMix` / `matteMix` on WebGPU. Grades can be copied, pasted, saved (kept in the browser) and applied to every
clip of the same source. View → *Scopes on the viewer* draws the waveform / parade / vectorscope / histogram
over the program monitor (ui/scopes.js).

### Magnetic timeline

The timeline switch reads **Standard** or **Magnetic**. The bottom video track is the main storyline. In Magnetic
mode a clip placed on any other track gets `connectedTo` (the main clip under its start) and `connOffset`; when
that clip moves, ripples, is split or trimmed, the connected clips follow and keep the same source frame.
Deleting the main clip leaves them where they are. This is one rule in core/connect.js that runs as a store
commit hook (`store.addCommitHook`), so every edit path is covered and undo restores everything. Standard mode
keeps the links but never moves a clip.

### Several timelines

core/timelines.js. The open timeline is always `p.tracks` / `p.clips` / `p.markers` (frame size in `p.settings`),
so every tool, the renderer and export work on it unchanged. The others are kept like compound clips in
`p.compounds[id]` with `timeline: true`; `p.timelines` lists them in order and `p.activeTimeline` names the open
one. Switching is one undoable commit that swaps the contents. Nesting a timeline into another is a compound
clip pointing at its entry (loops are refused), so it renders on both renderers and opens with a double-click.
Each timeline has its own frame size (a 16:9 cut and a 9:16 cut of the same media). `timelineProject(p, id)`
gives any timeline for export. Old projects have no list and read as one timeline called "Main".

### Expressions and title templates

Any keyframeable value can carry `prop.expr`, a formula in a small language parsed by core/expr.js (no `eval`:
a tokenizer and a precedence parser compile it to closures over a fixed list of names and functions).
`val()` in core/keyframes.js evaluates the keyframes, then the expression through a hook installed by
engine/exprEnv.js, which supplies `value`, `time`, `local`, `beat` (beat markers), `audio` / `bass` / `mid` /
`high` (loudness envelopes computed once per asset from its decoded audio) and the rest. The renderers set
the clip being drawn with `exprScope`. A broken expression falls back to the keyframed value and its message
shows on the Inspector's "=" button. `prop.seed` keeps wiggle() / random() the same after saving.
Title templates (core/titleTemplates.js) save selected text / shape layers with the fields to ask for each time;
they live in localStorage and insert above the picture, stretched to the chosen length and frame size.

### AI stems (4)

ai/stems4.js splits a clip into drums / bass / instruments / vocals with HT-Demucs (MIT) exported to ONNX
(huggingface.co/adowu/htdemucs-onnx, fp16 weights, 166 MB), downloaded once on request into Cache Storage and
run with onnxruntime-web on the CPU (WebAssembly, in its proxy worker so the editor stays usable; graph
optimization off, because the optimizer runs out of memory on this model, and the WebGPU backend can't load it;
about 5× the clip's length). The clip's sound is rendered at 44.1 kHz stereo,
cut into 7.8 s chunks with 25% overlap and blended back with linear cross-fades; each stem becomes a WAV asset
on its own track, grouped, in one undo step. The DSP vocals / music split stays as the quick option.
Volume keys snap to frames when snapping is on; hold Alt while dragging for millisecond steps (readout shown).

### Panels and layouts

core/layout.js holds which dock each side panel is in (left, right beside the Inspector, or floating), the dock
sizes, each dock's open tab and the dual-monitor switch; ui/docking.js moves the existing panel elements
(their state is kept) and saves the layout in localStorage. Drag a tab to the other side or right-click it.
Window → Layout has presets (Editing, Assembly with dual monitor, Color, Audio, Effects, Review) and Reset.
Dual monitor docks the source monitor beside the program monitor (#srcdock). Simple mode and narrow / phone
screens always use the default layout, without changing the saved one.

### Interface languages

core/i18n.js: English text is the key; `t('Save')` returns the translation from locales/<lang>.json (Tagalog and
Spanish so far: menus, toolbars, tabs, start panel, tour, common dialogs, Inspector sections, about 380
phrases), or the English when a phrase has no entry. The language is chosen in View → Language (default: the
browser's) and loaded before the interface is built. ui/i18nDom.js translates the interface as it appears
(text, tooltips, placeholders; typed content is skipped), so modules don't need changes. In the browser
console, `fcMissingStrings()` lists phrases seen on screen that the current language lacks. The Pages build
copies locales/ and caches it for offline use.

### Delivery: ProRes / DNxHR and 10-bit HDR

engine/deliver.js makes MOV files for other editors: the timeline is exported at visually lossless quality
(H.264; for ProRes 4444 with transparency, lossless PNG frames plus a WAV), then the on-device converter
(engine/convert.js, FFmpeg / ffmpeg.wasm, downloaded once) re-encodes it with prores_ks (422, 422 HQ, 4444) or
dnxhd (DNxHR LB, SQ, HQ) and PCM audio. The converter holds the result in memory, so files over about 1.5 GB are
refused with advice (shorter range, lighter codec, smaller size).

engine/hdr.js: Export → Color offers HDR10 (PQ) and HLG where a 10-bit encoder really works (each config is
proven by encoding a test frame; Chrome usually offers VP9 profile 2, sometimes HEVC Main10 / AV1). The rendered
Rec.709 picture is mapped to Rec.2100 on the CPU (SDR white at 203 nits, BT.2408; "Brighten highlights" expands
the top of the range towards 1000 nits), packed as I420P10 limited range, and the MP4's colr / vpcC boxes are
rewritten with the BT.2020 / PQ / HLG codes (the muxer only knows SDR names). The renderer itself is 8-bit, so
HDR here is a correct HDR container for SDR-graded material, not extra source dynamic range.

Every edit (manual or AI) goes through `store.commit(label, fn)`. The history keeps a forward and a reverse
patch per step, so undo and redo never copy the whole project. The renderer and audio engine only *read*
the project; they never change it.

### Folder map

```
js/core/     data model (model.js), store + patch history, edit operations (ops.js), keyframes, compound
             clips / multicam, review comments, clip extras, defs (effects, transitions, presets)
js/engine/   renderer (Canvas 2D) + gl.js (WebGL color) + gpu/ (WebGPU), transitions, effects packs,
             media decoding / proxies / demux, playback, audio graph + fx + loudness, export, converter
js/ai/       command parser, analysis, Whisper / translate / TTS, vision + tracking, object removal,
             audio tools (music, stems, remix), director, highlights, tutorial tools
js/ui/       app shell + menus, timeline, viewer + tools, inspector, panels, dialogs, prefs, search, tour
types/       fluxcut.d.ts (data model types) + check.js fixture: `npm run typecheck`, never shipped
tests/       node --test suites (npm test)
```

## 1. UI layout

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ Top bar: File/Edit menus · workspace tabs (Edit | Color | Audio | Image)  Export│
├──────────────┬─────────────────────────────────────────┬──────────────────────┤
│ Left dock    │ Viewer (canvas)                         │ Inspector /          │
│  Media bin   │  · zoom/pan, safe zones, transform gizmo│ Effect Controls      │
│  AI, Director│  · preview res Full/½/¼                 │  (Mixer in Audio ws) │
│  Highlights, │ Transport: J K L, step, play, timecode  │ Graph editor         │
│  Tutorial,   │                                         │                      │
│  Library     │                                         │                      │
├──────────────┴─────────────────────────────────────────┴──────────────────────┤
│ Timeline toolbar: tools V C B N Y H · snap · magnetic · link · markers · zoom   │
│ Track headers │ ruler + multi-track canvas (clips, waveforms, envelopes, fades) │ Meters
└───────────────────────────────────────────────────────────────────────────────┘
```

The **Image** workspace swaps the viewer/inspector for the Image Studio (tool rail,
document canvas, layers + adjustments) while keeping the same project and media bin.

## 2. Non-destructive data model

Everything the user (or the AI) does is stored as *instructions* in a JSON project.
Source media blobs are never modified.

```text
Project
 ├─ settings   { width, height, fps, aspect, background, sampleRate }
 ├─ assets     { id → Asset }      metadata + cached analysis (beats, silence, motion, transcript)
 ├─ tracks     [ Track ]           ordered top→bottom; visual tracks first, then audio tracks
 ├─ clips      { id → Clip }       timeline items referencing assets by id
 ├─ markers    [ Marker ]          user markers + beat markers (type: 'marker' | 'beat')
 ├─ imageDocs  { id → ImageDoc }   Image Studio documents (layered, re-editable)
 └─ master     { gainDb }
```

### Clip

| Field | Meaning |
|---|---|
| `start`, `duration` | placement on the timeline (seconds) |
| `in` | source in-point (seconds); trimming/slipping only changes numbers |
| `props.*` | animatable properties: `x, y, scaleX, scaleY, rotation, anchorX, anchorY, opacity, speed, volume (dB), pan` |
| `effects[]` | ordered, toggleable effect stack; each param is animatable |
| `blend` | canvas blend mode (normal, multiply, screen, overlay, …) |
| `crop` | non-destructive crop (percent per side) |
| `transitionIn` | `{type, duration}` centred on the cut with the previous clip |
| `audio` | `{ detached, fadeIn, fadeOut, stem, denoise, muted }` |
| `text` / `caption` / `shape` | content for generated clips |
| `linkId`, `groupId` | linked A/V pairs and groups |

### Animatable property

```js
{ v: 100, k: [ { t: 0.5, v: 80, ease: 'easeInOut', bz: [0.42,0,0.58,1] }, … ] }
```

`t` is clip-local time. When `k` is non-empty the value is interpolated; the segment
easing is a CSS-style cubic Bézier (`bz`), with `hold` and `linear` shortcuts. The
graph editor edits `v`, `t` and the Bézier handles directly.

### Why it is non-destructive

* **AI auto-cut** → produces ordinary clips with `in/duration`, transitions, captions and keyframes.
* **Silence / filler removal** → splits clips (same asset, different `in`), never re-encodes.
* **Auto-reframe** → writes position/scale keyframes.
* **Auto-ducking** → writes volume keyframes (rubber band) on music clips.
* **Stem split** → new audio clips with `audio.stem = 'vocals' | 'music' | 'sfx'` (DSP graph at playback).
* **Background removal / cleanup** → a matte or patch *asset* referenced by an effect or layer; toggle or delete to revert.

### History

`store.commit(label, fn)` snapshots the project JSON before mutating. Drags are coalesced
into one entry via `beginGesture / endGesture`. Undo/redo restore snapshots (cap 200).

## 3. Rendering pipeline (video & image)

```
for each frame t:
  clear(background)
  for visual tracks bottom → top (skip hidden):
     active clip(s) at t  (two clips when inside a transition window)
     layer = drawClipLayer(clip, t):
        source  ← <video> seeked to srcTime(t) | ImageBitmap | text/caption raster | shape | solid
        crop    → effect stack on a source-sized scratch canvas
                   · GPU passes (WebGL fragment shaders): color, wheels, HSL, LUT, chroma key,
                     sharpen, vignette, grain, glitch
                   · 2D passes: gaussian/motion blur, masks w/ feather, AI cutout matte
        transform (fit · position · scale · rotation · anchor · motion fx: shake, zoom punch)
     transition mix (dissolve, dip, wipe, slide, push, whip-pan, zoom, spin, glitch, blur)
     composite with opacity + blend mode
  adjustment clips apply their effect stack to the composite below them
```

* `srcTime(t)` integrates the (keyframeable) speed curve → speed ramps; reverse supported.
* **Frame blend** slow motion mixes the previous rendered frame for smoother slow-mo.
* Preview renders at Full/½/¼ resolution; export always renders at full output size.
* Image Studio documents are rendered by the *same* compositor (layers are clips at t=0).

## 4. Audio pipeline (Web Audio)

```
AudioBufferSource (decoded asset, playbackRate = speed)
  → stem filter graph (mid/side + band split)   → denoise (HPF/LPF/notch)
  → clip gain (dense curve: volume envelope × fades × constant-power crossfades)
  → clip pan → track gain/pan (live) → track analyser
  → master gain → peak analysers (L/R) + K-weighted analyser (LUFS) → speakers / export
```

* Playback clock = `AudioContext.currentTime`; `<video>` elements are slaved to it and re-synced on drift.
* Export uses the same graph builder on an `OfflineAudioContext` for sample-accurate mixdown.

## 5. Export

* **Video:** WebCodecs `VideoEncoder` + `AudioEncoder` → mp4-muxer (H.264/AAC) or webm-muxer
  (VP9/Opus), frame-accurate, not real-time bound. Fallback: `MediaRecorder` real-time capture.
* **Image:** current frame or Image Studio document → PNG/JPG at full resolution.

## 6. Persistence

* IndexedDB: `projects` (project JSON + thumbnail) and `media` (original file blobs).
* Autosave (debounced) + explicit Save; recent projects list.
* `.fluxcut` portable file: project JSON with media embedded as base64 for sharing/backup.

## 7. Long recordings

* `engine/demux.js` streams MP4/fMP4, MKV/WebM and WAV containers straight from `Blob` slices
  (no full read), yielding encoded packets for WebCodecs decoders.
* `engine/longmedia.js`: assets over `LARGE_BYTES` / `LARGE_SECONDS` play their audio from
  decoded **10 s segments** (LRU cache, prefetched ahead of the playhead). Export mixes down in
  60 s windows. **Proxies** (low-res, 1 s GOP) are used for preview only; export keys ending in
  `!x` always read the original.
* `core/storage.js` *links* big files through File System Access handles (or an OPFS copy)
  instead of storing the bytes in IndexedDB. Missing permissions or files mark the asset
  **offline** until it is reconnected or relinked.

## 8. Background analysis & AI creator tools

```
analysisWorker.js (module worker, OffscreenCanvas)
  demux → AudioDecoder → AudioFeatures (rms/bands/pitch/flux/voice envelope, 10 Hz)
        → VideoDecoder → VideoFeatures (motion, scene, flash, colour, centroid) · ROIFeatures (HUD boxes)
                         ScreenActivity (UI changes, cursor, clicks, typing) — screen mode
  → chunks posted every few seconds → IndexedDB `analysis` store (resumable from `until`)
```

* **highlights.js**: robust z-scores (median/MAD) per signal, then a weighted per-preset fusion
  → hype score, peak picking with build-up and quiet-point snapping. Optional chat-density and
  Whisper keyword passes run only on candidate windows. `buildReel` / `buildShort` emit ordinary
  clips, keyframes and effects.
* **tutorial.js**: auto-zoom (activity clusters → scale/x/y keyframes), dead-time re-speed,
  transcript word cuts, chapters (pauses + cue phrases + lexical shift), keystroke overlays,
  and OCR redaction (`redact` effect with source-time regions). Every re-timing operation is
  **sync-locked**: overlays on other tracks and markers are remapped, and the clip's keyframes
  are sliced into the new pieces.
* **director.js**: gathers context (highlights, speech regions, transcript, chapters), asks a
  provider for a JSON plan (`PLAN_SCHEMA`, structured outputs on Claude), sanitizes it, and
  builds a new project with a `publish` block (title, description, tags, chapters, thumbnail,
  Shorts).
* **loudness.js**: BS.1770-4 K-weighting, 400 ms gated integrated loudness, LRA and peak,
  measured on the real master mix. Normalization adjusts master gain behind the limiter.
* Heavy derived data (curves, transcripts) lives in IndexedDB `meta`, not in the undoable
  project JSON, so undo snapshots stay small.

## 9. Built-in AI (offline, no subscription)

Every AI feature runs on the device. `ai/offline.js` keeps the list of always-available algorithms
(`BUILTIN_FEATURES`), the optional local models (`LOCAL_MODELS`: size, repo, purpose), cache checks
(`modelReady` looks in the `transformers-cache` / WebLLM Cache Storage), `prefetchModel`, storage
usage and `navigator.storage.persist()`. **Offline-only mode** (`fluxcut.offlineOnly`, on unless set
to `'0'`) makes `director.makePlan` refuse the Claude provider, so no cloud call can happen.

**Online and offline.** `runOfflinePack` (`ai/offline.js`) saves everything once: editor libraries
and fonts (`cacheLibraries`: export muxers, the transformers.js runtime, every `document.fonts` face),
then each model of the chosen pack (`PACKS.standard` ≈280 MB, `PACKS.full` ≈910 MB, optional WebLLM).
It is resumable (saved parts finish in seconds), reports bytes through `reportDownload`, frees only
the sessions it loaded, and stores its state in `fluxcut.offlinePack`. `ui/offlineSetup.js` runs it
by itself in the installed PC app (`isPCInstall`: standalone display mode, not a phone or tablet),
asks first on metered connections, holds a Web Lock so only one window downloads, and shares progress
over a BroadcastChannel. It follows the connection: brief drops are ignored, `fc:connection` fires on
a real change, a pack interrupted by a drop pauses (without counting as paused by you) and resumes
when the internet is back, and the top-bar indicator shows Online / Offline plus readiness. When a
small model is missing offline, the bigger saved one stands in (M2M100 for Opus-MT, multilingual
Whisper for the English one), and the Director falls back from Claude to the built-in rules.

`sw.js` precaches every app file listed in `precache.json` (written at deploy time by
`scripts/precache.mjs`) and keeps pinned CDN libraries and fonts cache-first in `fluxcut-cdn`, which
app updates keep; on activate, CDN entries from older `fluxcut-*` caches move there.

```
✨ Ask AI (ui/commandBar.js, Ctrl+J or /)
  → ai/command.js: split into clauses ("then", ";", "and"+verb, "tapos" …), match ~60 ordered
    regex commands, pull arguments (seconds, dB, ×, %, language, aspect, mood, quoted text)
  → each command calls the same functions as the panel buttons, and opens a dialog when it needs
    input (fc:record, fc:track, fc:export, fc:builtin-ai)
```

| Module | What it does (all on-device) |
|---|---|
| `ai/voice.js` | STFT spectral noise removal (noise-floor percentile + Wiener-style gain, release smoothing) written to a new WAV asset; mic / screen recording (MediaRecorder, webcam picture-in-picture); Kokoro TTS per sentence → VO track + caption track |
| `ai/translate.js` | Whisper with `task: 'translate'`, Opus-MT per language or M2M100 for 100 languages, cue grouping (`wordsToCues`), caption tracks named `CC <LANG>`, SRT / VTT parse and serialize |
| `ai/audiotools.js` | Onset-envelope cross-correlation (FFT) for multi-source sync; OfflineAudioContext music synth (drums, bass, pads, leads, reverb, sidechain); auto sound design re-runnable through `clip.autoSfx` |
| `ai/vision.js` | NCC template tracking (coarse-to-fine, sub-pixel, template update, forward and backward from the reference frame) → keyframes or redact/spotlight paths; block-matching similarity estimate + Gaussian path smoothing for stabilization; auto color / color match as a tagged `color` effect; scene cuts; smart slow-mo via `respeedRanges` |
| `ai/creator.js` | Click spotlight / magnifier (GPU `spotlight` / `magnifier` effects keyed on click segments), meme mode, kill markers + HUD kill-feed peaks → counter text clips and streak banners |

Generated items carry tags (`autoSfx`, `autoKill`, `autoMeme`, effect `data.auto` / `data.meme` /
`data.tracked`), so running a tool again replaces its old output instead of stacking it.
Everything lands as ordinary clips, keyframes and effects and goes through `store.commit`, so it is
editable and undoable like manual work.

## 10. Pro additions (2026)

| Area | Modules | Notes |
|---|---|---|
| Timeline import | `engine/interchangeImport.js`, `ui/importTimeline.js` | `fromFCPXML` / `fromXMEML` / `fromOTIO` / `fromEDL` mirror the `to*` writers. Media is matched by file name; unmatched files become offline assets that Reconnect / Relink can fix. Round-trip tested. |
| Color management | `engine/colorspace.js`, `engine/colorProbe.js`, `cst` effect | On import the first decoded frame's `VideoFrame.colorSpace` is stored as `asset.color`. HLG / PQ clips get a `cst` effect first in the stack (`data.auto`, removable), but only when the decoded frame looks flat: some browsers already tone-map HDR video. Log curves (Apple Log, S-Log3, V-Log, Canon Log 3) are picked by hand under *Footage is*; a *Looks washed out? Check* button measures the frame and suggests one. Output is Rec.709 SDR; the export does not override the browser's colour tags. The 8-bit pipeline itself is unchanged (a WebGPU float pipeline with 10-bit HDR export is a later project). |
| Pro codecs | `engine/convert.js`, `engine/convertWorker.js`, `ui/convertDialog.js` | When the browser can't decode a file, the user may convert it on the device with ffmpeg.wasm (`@ffmpeg/core` 0.12.10, **GPL-2.0-or-later**, pinned, loaded from jsDelivr only on request, then cached). The result is an H.264 intermediate used as the playable source; the original stays linked. |
| Pro audio | `engine/audio.js` (`stemView`, `renderMix`, `buildBuses51`), `engine/export.js` (`exportStems`, `wavHeader`), `ai/audiotools.js` (`planRemix`) | Stems render the same graph with the other buses muted. 5.1 places tracks or buses (dialogue → C, music → wide, SFX → front; LFE low-passed at 120 Hz) with per-channel limiters. WAVs use WAVE_FORMAT_EXTENSIBLE. Remix cuts or loops whole bars with 20 ms join fades. |
| Review | `core/review.js`, `ui/reviewPanel.js` | `project.comments[]` go through undo. `.fluxreview` packages merge by id (the newest `updated` wins, replies are unioned, deleted ids are kept as tombstones). Drawings are strokes in 0..1 frame coordinates drawn on the viewer overlay. |
| Object removal | `ai/objectRemoval.js` | The NCC tracker runs both ways from the reference frame. Each frame's hole is filled from neighbouring frames after a camera-shift estimate (a median of the candidates); what's left goes to `inpaint()`. The result is baked into a patch clip on its own track with a tracked rect mask. Works best on textured objects; flat, uniform objects can make the tracker drift. |
| Effects pack | `engine/fxPack.js`, `engine/transitions.js` | 16 Canvas 2D effects (`PACK_FX`, hooked into `applyEffects`) and 8 transitions. Time effects keep per-clip history, reset when the playhead jumps. Generators (`visualizer`, `countdown`, `progress`) are shape kinds drawn by `drawGenerator`; the visualizer takes 1024 samples of the music under it, scaled to that song's loudness. |
| Editing extras | `core/clipExtras.js` | Labels (`clip.label`). Auditions keep `clip.takes[]` (source fields only, so the slot, track and transform stay put). The before/after compare renders a copy of the project without effects (automatic HDR conversion kept) into the left part of the frame. |
| Ease of use | `ui/prefs.js`, `ui/menuRegistry.js`, `ui/searchAll.js`, `ui/tour.js` | Simple / Pro mode toggles `body.simple`, which hides `.pro-only` elements and menu items marked `pro`. Every menu item registers itself, so the ✨ box can search commands alongside `EFFECT_DEFS`, `TRANSITIONS`, `FILTERS` and `LUT_PRESETS`. A localStorage heartbeat detects an unclean exit. Interface size is left to the browser's zoom, because CSS `zoom` breaks the canvas pointer maths. |

