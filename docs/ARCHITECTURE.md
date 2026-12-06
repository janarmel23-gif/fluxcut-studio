# FluxCut Studio — Architecture

FluxCut is a browser-based hybrid AI + manual non-linear editor (NLE) and photo studio.
It is a **zero-build static web app** (vanilla ES modules), so it runs directly on
GitHub Pages or any static host. Heavy optional pieces (Whisper captions, AI background
removal, MP4/WebM muxers) are lazy-loaded from a CDN only when used.

---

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
