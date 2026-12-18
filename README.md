# FluxCut Studio
*Created by: Jan Armel J. Ajeno*

**A hybrid AI + manual non-linear video editor and photo studio that runs entirely in your browser.**

FluxCut combines one-click AI auto-editing (templates, beat-synced montages, captions, silence removal) with a pro multi-track timeline: keyframes, Bézier graph editor, color grading, audio mixing and a layered image editor. Every AI action produces ordinary, editable clips, keyframes and effects. Nothing is baked in, and you can undo or adjust any of it.

No build step, no server, no uploads, no subscription. Your media stays on your machine, and all the AI is built in: it runs on your own device, so it keeps working without internet or any paid AI plan.

**▶ Open it: https://janarmel23-gif.github.io/fluxcut-studio/**. It works on desktop, tablet and phone, and you can install it as an app. Installed on a PC, it saves everything it needs once and then works **online and offline**, switching by itself when the connection changes.

---

## What's new in 2.9 "Ready to Publish"

- **✅ Export check** (Export › **Check first**, File › Export check, or *check my video before export*): looks at the whole video and lists what would look or sound wrong, each with **Fix** (one undo step) or **Show**:
  - empty gaps (black) on the main track, flash frames (clips under 2 frames), black picture for more than a second (a fade through black is shorter);
  - sound that peaks at 0 dB, or loudness far from the platform's target (YouTube / TikTok −14 LUFS, podcast −16, broadcast −23);
  - titles and captions outside the safe area, under the TikTok / Reels / Shorts buttons on 9:16, or too small to read on a phone;
  - offline files, and music running past the end of the picture.
  **Fix all safe ones** applies every safe fix, then checks again. The AI Agent now runs this check as the last step of every edit.
- **🎙 Talk to the agent**: hold the mic button (or F8), speak, let go. Whisper turns it into text on your computer, in English, Tagalog or Spanish (the app's language).
- **🗣 Edit by what is said**, in the agent: *remove the ums and long pauses*, *cut everything after she says thank you*, *keep only the parts about the trip*. It matches the words that are said, not their meaning.
- **🔀 Compare versions**: two versions (the current edit or any checkpoint) side by side on one slider, with Play (picture only). Keep one, or take only its music or its titles into the current edit.
- **📒 Recipes**: when a plan looks right, **💾 Recipe** saves it (style, shape, length, steps). Run it again on this project's media or **📁** on a new folder.
- **Checkpoints travel with the project**: they are saved in the `.fluxcut` file and come back when you open it elsewhere.
- **Fix: the master safety limiter** no longer makes the mix about 1 dB louder. Browsers add their own "makeup gain" after a compressor, which pushed peaks above the ceiling you set; FluxCut now takes it back, so sound under the ceiling plays exactly as mixed.
- Shortening or lengthening the whole video with the agent (*make the video shorter by 2 s*) now moves titles, overlays and markers with their shots.

## What's new in 2.8 "Smarter Agent"

- **🗂 The agent picks the media for the project**: after *edit my wedding video*, the plan lists every file as **✅ will use** or **⏭ will skip** with a reason: what is in the picture (the on-device image model of ✨ Find shot compares every ~2 s of footage with the subject), the file and folder names, words spoken in it, and quality (black, blurry, duplicate, logo, sound effect). Tick or untick any file before **Approve**; the first cut uses only the files you kept. The image model downloads once, when you press *Also match by what is in the shots*; matching is approximate and recognises things and places, not particular people. Without it, the pick uses names, speech and quality, and says so.
- **A co-pilot that understands more**:
  - looks and effects on one clip: *make the third clip warmer*, *black and white on this clip*, *add a zoom to clip 2*, *blur the last shot*, *remove the effects from clip 3*;
  - text and sound: *change the text on clip 4 to …*, *make the intro louder*, *fade out the ending*;
  - time ranges: *cut from 0:10 to 0:15*, *delete the first 3 seconds*, *speed up 1:00–1:20* (every track ripples; music keeps playing);
  - clips by content: *remove the beach shot* (image model), *move the clip where she says hello to the end* (transcript);
  - choosing footage: *use only the wedding clips*, *don't use the blurry ones* (on the plan's list when a plan is waiting, else on the timeline);
  - follow-ups: *make it shorter* right after an edit means that clip; with nothing selected and no recent edit, the whole video. *Undo that* undoes the last change.
  When two shots fit, it asks which one instead of guessing.
- **Live feedback**: the agents' cursors show where each plan step and chat edit happens (switch off in Agent settings), and **Stop** now stops in the middle of a step, at its next edit.
- Deleting a scene in the Storyboard ends the music with the picture, as removing a shot with the co-pilot already did.

## What's new in 2.7 "AI Agent"

- **🧠 AI Agent tab**: one place for the built-in editing agent. Everything runs on your computer with FluxCut's own analysis; your media is never uploaded.
  - **Chat** in plain words. It understands which clip you mean: *remove the third clip*, *move this clip after the introduction*, *shorten the ending by 2 s*, *swap the first and last clip*, *slow this clip down*, *mute clip 2*. "This clip" is the selected clip, or the one under the playhead. Removing asks first.
  - Bigger jobs: *add more B-roll* (unused videos as muted cutaways over the longest shots), *sync the music with the video* (lined up, cut or looped on whole bars, faded, cuts on its beats), *find the best scenes* / *keep the best scenes* (a new timeline of the strongest moments), *remove unusable shots*, *add a cinematic ending*, *add an engaging intro*.
  - **🔎 Analyze**: a report of every file: length, size, scenes, best moments, black and blurry parts, near-duplicates, audio clipping, how much is sound and how much silence, the tempo of music, words if it was transcribed, and its role (main footage, B-roll, music, voice-over, sound effect, photo, logo). The rules are measurements (dark frames, low edge detail, matching frame fingerprints), not guesses about what is in the picture.
  - **Plan → Approve**: *edit my video into a 60 s vertical documentary* shows the plan (style, shape, length, each step and which agent does it); untick steps you don't want, then **Approve**. Nothing changes before that.
  - **Pause**, **Stop** (keeps what is done) and **↺ Undo agent edit** (back to how it was before the run).
  - **💾 Checkpoints**: saved versions of the edit that survive a reload (undo history doesn't). The agent saves one before every run; save your own any time and restore it later. Media imported since is kept.
  - **🕘 AI history**: every agent action, kept with the project.
- **Smart scene selection**: the agent's first cut drops shots that are mostly black, blurry or a duplicate of another shot.
- **📱 Versions for every platform** (File › Export, the agent's 📱 button, or *make versions for every platform*): YouTube 16:9, Shorts / TikTok 9:16 up to 60 s, Reels up to 90 s, Instagram feed 4:5, Facebook square. Each is a new timeline, reframed to follow the subject and cut to length; optionally exported as MP4 one after another. The original isn't changed.
- **Keywords captions**: a caption style that highlights the important words (numbers, names, emphasis, long words), with your own keywords in the Inspector.
- **New styles**: 🎞 Documentary, 🎙 Podcast / Interview, 🏢 Corporate and ▶️ YouTube.
- **Media folders**: folders inside folders; importing a folder (📁+ in Media, File › Import a folder, or drag it in) keeps its folders; **🗂** sorts media into Videos, B-roll, Music, Voice-over, Sound effects, Photos and Logos (once, or automatically for new imports); file sizes on every tile.
- Ask AI: *analyze my media*, *save a checkpoint*, *restore a previous version*, *sort my media into folders*, *make versions for every platform*, and every co-pilot request above.

## What's new in 2.6 "AI Team"

- **🤖 Auto-edit a folder with the AI team.** File › *Auto-edit a folder with the AI team*, the start screen's **📁 Auto-edit a folder**, or Ask AI: *edit my folder with the AI team*. Choose a folder (or drop one in): videos, photos and music, sub-folders too. Five agents then edit it in a new project, on this device, while you watch:
  - 🎬 **Director** imports everything and plans the edit: the style (from the folder name, e.g. *Boracay Trip* → Travel, *birthday* → Birthday, or from the media: mostly photos → Memories, mostly vertical → TikTok…), the shape (16:9 or 9:16), the length and the title.
  - ✂ **Editor** builds the first cut, then paces the shots, cuts on the beat, adds punch-ins, speed ramps, transitions, Ken Burns and camera motion.
  - 🎨 **Colorist** colour-matches every shot and applies the style's grade (and Magic Enhance, if you tick it), working at the same time as the Editor.
  - 🎵 **Sound** and 📝 **Titles** then work side by side: music levels and fades, ducking under voices, sound design; opening title, text polish, decorations, end card (and captions, if ticked).
  - Each agent has its **own cursor** that moves to what it works on (clips and cuts on the timeline, the picture, the Inspector, buttons) and clicks as it makes each edit; the **team panel** shows who is doing what, with a log of every result and why. **Pause** to take over, **Fast** to skip the show, **Stop** to keep what is done, and at the end **Play the edit** or **Undo the whole edit** (your imported media stays).
  - Every step is an ordinary edit using FluxCut's own AI Editor skills, so you can change anything afterwards.

## What's new in 2.5 "Polish"

- **📊 Animated charts.** Bars, horizontal bars, line, pie and donut charts that grow in (bars rise one after another, the line draws itself, the pie sweeps round, the numbers count up). Type the numbers or paste two columns from a spreadsheet; pick colours, a prefix / suffix ($, %), the grow-in time and a dark card. Timeline bar › 📊 Chart, Clip › Add an animated chart, Ask AI: *add a bar chart*; select a chart and use **Edit chart** to change it.
- **Edit motion paths on the picture.** A layer with Position keyframes (a recorded path or your own keys) shows its path in pink with a dot per keyframe: drag a dot to reshape the path, Alt+click to remove it.
- **Tidier clip toolbar.** The everyday tools stay on the bar (Split, Enhance, Volume, Speed, Animate, Write / Draw / Edit chart, Delete); trim to playhead, Frame & mockup, 3D, Punch in, transition to every cut, Detach audio and Duplicate moved to **More ⋯** (with a dot when one of them is in use).
- **Tagalog and Spanish.** The tools added in 2.0–2.5 are translated (about 250 more phrases per language), including the hints drawn on the picture.
- **Tour and What's new.** Two new tour steps (the clip toolbar; frames, templates, drawing and charts), and **Help › ✨ What's new**, shown once after each update.
- **Build:** the deploy workflow uses the Node 24 versions of the GitHub actions.

## What's new in 2.4 "Speed" (faster rendering)

- **Exports keep full speed when you switch tabs.** The export used to wait for the encoder with short timers, and browsers slow timers down in background tabs: an export ran about **12× slower** (7 fps instead of ~95 fps at 720p) whenever you looked at another tab or window. It now waits on the encoder's own events, so it runs at the same speed in the background.
- **Decode and encode overlap.** While one frame is rendered and encoded, the video frames for the next one are already being decoded.
- **Clear progress.** The export shows frames, speed (fps and × real time) and time left (e.g. *Frame 176/180 · 70 fps (2.3× real time) · 1 s left*).
- **Photos are processed once.** A photo whose effects don't change over time (Magic Enhance, filters, colour, LUT, Enhance, denoise…) is processed once and reused every frame, in the preview and in the export: a Magic Enhanced photo went from 55 ms per preview frame (114 ms at full size) to under 1 ms.
- **Denoise on the graphics card.** The in-frame part of Denoise is now a WebGL shader instead of a CPU pixel loop (the CPU version stays as the fallback): a Magic Enhanced grainy video went from about 55 ms to 15–19 ms per preview frame, so it plays smoothly.

## What's new in 2.3 "Create+" (more Canva-style tools)

- **🎬 Create an Animation.** Select a layer, clip toolbar › Animate › *Create an Animation*, then drag it on the picture: the video plays while you drag and the path **and speed** are recorded (Shift keeps it straight, Esc cancels). It becomes a few ordinary Position keyframes; the same popover has quick In / Out / Loop animations and *Clear the path*.
- **✏ Draw.** Pen, marker and highlighter straight on the picture, eraser, 8 colours plus any colour, size, and **draw-on** (the strokes appear as if being drawn). Timeline bar › ✏ Draw, Clip › Draw, or Ask AI: *draw on the video*.
- **✨ Magic Write.** Titles, hooks, social captions, calls to action and descriptions from a short prompt, in five tones, in English or Tagalog. Works offline with the built-in writer; uses the local AI or Claude when you have them set up. Clip toolbar › Write on a title, Clip › Magic Write, or Ask AI: *write a title about our trip*.
- **🌐 Translate the whole design.** Every title, text layer and caption of the timeline, on this device, into a translated copy of the timeline (or in place). AI › Translate the whole design.
- **Mockups.** Show a photo or video on a phone, tablet, laptop, TV or browser window (dark or light body), with the screen working like any frame (fill, zoom, slide). 📐 Frames › Mockups, the toolbar's Frame › Mockup, or Ask AI: *put it in a phone mockup*.

## What's new in 2.2 "Create" (Canva-style)

- **📐 Frames & grids.** Put photos and videos inside shapes (rectangle, rounded, circle, arch, heart, star, hexagon, diamond) or grid layouts (side by side, top & bottom, 3 columns, 2 × 2, big + 2, big + 3, picture in picture, three polaroids). The picture always fills its shape: select it to **zoom and slide** it inside, change the shape, or **replace** it. Drag a photo or video from the media bin **straight onto a frame** to fill it (dropped anywhere else on the picture, it is added at the playhead). Timeline bar › 📐 Frames, Clip › Frames & grids, or Ask AI: *make a photo collage*.
- **Smart alignment guides.** Dragging a layer on the picture snaps its edges and centre to the frame's edges and centre and to the other layers, with pink guide lines (hold Shift, or turn snapping off, to move freely).
- **🎞 Scenes (storyboard).** Your main storyline as cards above the timeline, like pages: click to jump, **drag to reorder whole scenes** (their titles and overlays go with them; music that runs across scenes stays put), duplicate, delete, or ＋ add a blank scene.
- **🧩 Templates.** Ready-made edits to start from: Travel vlog, Photo collage, Story · 3 photos (9:16), Before & after, Product promo (1:1) and Birthday card. They set the frame size on a new project, fill their frames with your media, and use titles you retype. File › New from a template, the start screen, or the timeline bar.

## What's new in 2.1 "Enhance"

- **✨ Magic Enhance.** One click (clip toolbar › Enhance, Inspector › Enhance & upscale, AI › Picture, or Ask AI: *enhance the video*) looks at a video or photo and fixes what it finds: exposure, contrast and white balance; **low-light** shots get their shadows lifted; **noise and grain** are measured on the real pixels and removed (frame-to-frame for video, edge-aware in each frame); blurry or blocky low-resolution footage is cleaned, upscaled and sharpened. It explains what it did, has a **Strength** slider (0–150 %) and a **Before / after** split, and adds only ordinary effects you can change or remove. *Enhance all clips* does the whole project.
- **✨ Studio Sound.** One click on a voice (clip toolbar › Volume, Inspector › Audio, AI › Sound, or Ask AI: *studio sound*): AI noise removal on this device, a broadcast voice chain (rumble filter, de-esser, warmth, presence, leveler) and loudness levelling to −16 LUFS. Presets: Natural, Podcast, Voice-over.
- **Smooth motion.** Clip toolbar › Speed › Frames (or Inspector › In-between frames): *Optical flow* draws real in-between frames for smooth slow motion; *Smooth motion* does it at any speed, so 24 or 30 fps footage plays smoothly in a 50 / 60 fps export.

## What's new in 2.0 "Pro"

- **Real 3D layers.** Any photo, video, title or sticker can tilt (X), turn (Y) and move in depth (Z), seen through a perspective camera with a choice of lens. Everything is keyframeable. Inspector › 🧊 3D has one-click poses (Floor, Wall left/right, Far away…). The 3D animations (Flip, Cube turn, Swing door, Tumble, Fold, 3D turn) now move in real perspective, and there are new ones: 3D spin, Fly in, Tilt up and Carousel, plus 3D Combo loops (3D swing, float, orbit, turntable, rock). 3D renders the same in the preview, on WebGPU and in export.
- **Floating clip toolbar.** Select a clip and the everyday edits appear above the picture: Split, trim to the playhead, **Volume / Mute / Fade in / Fade out**, Speed, Punch in, 3D, copy a transition to every cut, Detach audio, Duplicate and Delete. The preview makes room for it, so the picture is never covered. A slider drag is one undo step.
- **Faster cutting, the pro way.** Ripple trim start / end to the playhead (**Q / W**, or Shift+[ / ] in the Resolve keymap) removes dead space in one key. Select every clip after / before the playhead (Alt+Shift+→ / ←). Punch in / out (Alt+Z) and *Jump-cut zoom on every second clip*. *Copy this clip's transition to every cut*. All of these are in the Clip menu too.
- **Refreshed interface.** Floating rounded panels, calmer colours, line icons, a clear focus ring and the version badge in the top bar. The Media panel's filter row no longer runs off the side, and the projects sidebar no longer slides over the panels at start-up.

## Features

### 🧠 Built-in AI: works offline, no subscription
Every AI feature runs **on your device**. Most are built-in algorithms that work instantly. The rest use free open models that download once, stay in the browser, and then work offline. **Offline-only mode is on by default**, so no cloud AI is ever called unless you turn it off. Claude stays optional, with your own key.

- **✨ Ask AI** (`Ctrl+J`, `/`, or the **✨ Ask AI** button): type what you want in plain words and it runs the tools in order. It understands English and some Tagalog / Taglish, for example:
  - *remove silences and filler words*
  - *add captions then translate them to tagalog*
  - *clean the voice; add chill music 60s; add sound effects*
  - *blur the face* · *stabilize* · *fix the colors* · *meme it* · *make it vertical* · *export*
  - *tanggalin ang tahimik at lagyan ng musika*
- **Voice & audio**: AI noise removal (spectral, on-device), voiceover recorder with automatic clean-up, **AI voice from a script** (Kokoro, 12 voices, with captions), auto-sync of a separate mic or second camera by waveform, a **music maker** (royalty-free beds in 7 moods, with beat markers) and **auto sound design** (whooshes on cuts and transitions, pops on titles, impacts on zooms, dings on chapters).
- **Captions & languages**: captions in 99 spoken languages; caption translation into 36 languages, including **Filipino / Tagalog, Cebuano and Ilocano**; speech in any language to English subtitles; SRT / VTT import and export.
- **Vision**: **object tracking** (draw a box; text follows it, or blur / pixelate / spotlight it, or keep the camera on it), stabilization, auto color, shot-to-shot color match, scene detection and smart slow motion.
- **Mosaic & moving titles**: presets *Mosaic title*, *Mosaic pop-in*, *Bubble tiles*, *Block tiles* and *Mosaic subtitle*: letters filled with colorful geometric tiles (4 color sets, 🎲 shuffle). **Moving letters** (wave, bounce, swing, pop in one by one) and **moving tiles** (drift, shuffle, color shift) with a speed control, plus Mosaic banner / background tiles in Library › Stickers & Shapes. 10 extra display fonts: Fredoka, Baloo 2, Lilita One, Luckiest Guy, Titan One, Paytone One, Bungee, Righteous, Chewy, Bangers, Pacifico.
- **iPhone photos and videos**: HEIC/HEIF photos are converted to JPEG on import (on-device), and iPhone .mov videos import directly. HEVC (High Efficiency) videos need HEVC support on the PC (on Windows: the *HEVC Video Extensions*), or set iPhone › Camera › Formats › *Most Compatible*.
- **Photo length without trimming**: select a photo and type its length in Inspector › ⏱ Duration (`5`, `5s`, `1:30`, `2m`) or tap 3s / 5s / 10s / 30s / 1 min. Clips after it move along. "All photos" gives every photo that length, "Line up all photos" puts them one after another with no gaps, and "New photos" sets the default length for photos you add.
- **Add text with previews**: click **𝐓 Add text** (timeline toolbar, Library, or press T). Type your words once and see them in every style, each shown at its real place on the screen; hover a style to watch it move, click it to add it at the playhead. The cursor lands in the Inspector so you can keep editing.
- **LOVE-style mosaic font**: the first group in 𝐓 Add text. Colorful tile-filled letters with no background, so they sit on your photo or video. Type any word; the letters move (wave, pop in or bounce) and the tiles inside them shift. **Navy subtitle (no box)** uses the second line.
- **Themes for any occasion**: 🎨 Themes on the timeline (also Clip > Themes & backgrounds… and the Library). 12 animated themes: Christmas, New Year, Birthday, Valentine's, Wedding & anniversary, Graduation, Halloween, Fiesta, Mother's Day & flowers, Summer, Baby and Elegant gold. Each one can go in as a **Background** (behind your photos), an **Overlay** (snow, confetti, balloons, hearts, garlands on top of your photos) or a **Title card** with your own words.
- **In / Out / Combo animations**: select a photo, video, text or sticker and open Inspector › Animation. Pick from about 30 entrance and exit moves in 6 groups (Basic, Light, Glitch, Mask, 3D, Vibration), plus 17 looping Combo moves (pendulum, heartbeat, zoom beat, camera pan and orbit, fall…). Every card shows a moving preview. Set the length, or speed and strength for Combo.
- **Stickers**: 😊 Stickers on the timeline, in Clip › Stickers… and in the Library. Over 120 emoji stickers in 13 groups (Trending, Christmas, New Year, Love, Celebrate, Reactions, Animals, Food and more). Choose how a sticker moves first (pop in, bounce, heartbeat, swing, spin, float, jelly, shake, flip or still), then click it.
- **Filters**: 41 looks in 9 groups (Featured, Christmas, Life, Landscape, Portrait, Food, Mono, Movies, Night), each with an Intensity slider. Hover a card to see before and after. Click with a clip selected to filter that clip, or with nothing selected to add a filter layer that colours everything below it. You can also drag a filter onto a clip.
- **More video effects**: 26 new effects in CapCut-style groups: Decor (hearts, snow, petals, bubbles, emoji rain, rain), Sparkle (bokeh, stars, gold dust), Celebrate (confetti, fireworks), Texture (paper, dust), Comics (halftone, comic, pencil sketch), Split screen (2, 3, 4 or 9), Screen (scanlines, RGB, REC), Retro (8mm film, duotone) and Distort (ripple, fisheye, reflection), plus neon edges. Added with nothing selected, an effect becomes an effect layer over everything below.
- **Voice changer**: select a clip with sound and pick one of 14 voices in Inspector › 🎭 Voice changer: chipmunk, high, deep, monster, robot, droid, telephone, megaphone, radio, cheap mic, echo, hall, underwater, vibrato. A built-in limiter keeps them from clipping.
- **Text effects (word art)**: a new group in 𝐓 Add text with 12 styles: 3D, comic, gold, chrome, candy, fire, ice, retro, double outline, Christmas, blue neon and sticker. Text in the Inspector also has a second outline, gradient fill, 3D depth and neon glow.
- **Animated posters**: in 𝐓 Add text, type a first and second line and pick **Mosaic poster** (white middle, moving tile banners, mosaic word, navy subtitle) or **Title on moving tiles**. All layers are added together and grouped. Mosaic banners and backgrounds can also move on their own (Inspector › Moving tiles: scroll or shuffle).
- **38 transitions and 42 effects, with previews**: Library shows every transition and effect as a small preview on sample pictures (hover to play). New transitions include Heart, Diamond, Clock Wipe, Doors Open, Blinds, Mosaic Tiles, Pixelate, RGB Split, Shake, Zoom Blur, Squeeze, Drop & Bounce, Film Burn, Light Leak and more slides, pushes and whips. New effects: **Animation In / Out** (fade, zoom, slide, spin, bounce, blur, pop, swing), Slow Zoom, Pulse, Sway, Float, Spin, filters (Black & White, Sepia, Vintage, Warm, Cool, Vivid, Faded Film, Dreamy Glow, Negative, Rainbow), and Pixelate, VHS Retro, Mirror, Cinematic Bars, Light Leak, Sparkles and Flash Strobe.
- **Updates in the installed app**: every deploy stamps a version. The app checks now and then (and when it comes back online or to the front) and shows **✨ A new version is ready · Update now**, which saves your project and restarts on the new version. Help › Check for updates checks on demand; Help › About shows the version you have.
- **Creator tools**: meme mode (zoom punch, shake, impact, meme text), **kill counter** with DOUBLE / TRIPLE / QUAD KILL / ACE banners, click spotlight and magnifier lens for tutorials, and a screen recorder with webcam picture-in-picture.
- **✨ AI › Built-in AI** shows which models are saved for offline use and how much space they take. One click saves everything for offline use: **≈910 MB** with the 100-language translator, or **Essentials ≈280 MB**. The installed PC app does this by itself (see [Works online and offline](#works-online-and-offline-pc-app)):

| Model (free, runs locally) | Size, once | Used for |
|---|---|---|
| Whisper tiny (English) | 41 MB | Captions, transcript editing, filler words |
| Whisper tiny (99 languages) | 41 MB | Captions in other languages, speech → English |
| Kokoro 82M + 12 voices | 98 MB | AI voiceover |
| Tesseract OCR | 15 MB | Blurring emails, passwords and keys on screen |
| MODNet | 25 MB | Background removal |
| Opus-MT (per language) | 113 MB | Translating English captions into common languages |
| M2M100 418M (optional) | 630 MB | Any language ↔ any of 100 languages (Tagalog, Cebuano, Ilocano, Japanese, Korean…) |
| Llama 3.2 3B via WebLLM (optional) | 2.2 GB | Director plans on your GPU (WebGPU) |

### AI auto-edit
- **Prompt + presets**: TikTok / Reels, Cinematic, Tutorial, Promo, Beat montage. Plain-language prompts such as *"30s energetic vertical promo with captions"* set aspect, length, pacing and look.
- **Smart tools**: silence removal, filler-word removal ("um", "uh", "you know"), beat detection with snap markers, snap cuts to beats, auto-reframe with subject tracking (9:16 / 1:1 / 4:5), auto-ducking, stem split (vocals / music), background removal.
- **Animated captions**: Whisper speech-to-text with word timestamps, rendered as word-highlight, karaoke, pop or boxed styles.
- **Suggestions**: B-roll, transitions, music and caption recommendations you can apply with one click.

### 🎬 Smart Director
- One click from raw recording to a finished, editable video: picks what to keep, orders it, and writes the **title, hook, description, tags, chapters, thumbnail time and Shorts ideas**.
- Formats: YouTube long-form, tutorial / walkthrough, gaming highlight reel, Short / TikTok / Reel.
- Three "brains": **built-in rules** (offline, instant), a **local LLM on your GPU** (WebLLM / WebGPU, ~2 GB one-time download, nothing leaves your machine), or, optionally, **Claude** with your own Anthropic API key. Claude is blocked while offline-only mode is on (see [AI models & privacy](#ai-models--privacy)).
- Publish kit with copy buttons, plus a **thumbnail maker** (best-frame finder, bold outlined text, colour pop, vignette, stickers, arrows).

### 🎮 Gaming highlights
- Background, **resumable** analysis of multi-hour recordings (Web Worker + WebCodecs). Pause, close the tab, and resume later.
- Hype score fused from loudness, impacts/explosions, your voice, laughter, on-screen action, flashes, scene changes, **HUD regions** (kill feed, score, banners, or your own box), **chat-replay spikes** (Twitch/YouTube logs) and **spoken keywords** ("clip that", "let's go"…). Markers you drop boost nearby moments.
- Presets per game type (FPS, battle royale, MOBA, horror/reactions, racing, just chatting).
- Review cards: preview, keep/reject, nudge in/out, rename, plus a score curve over the whole recording.
- **Highlight reel** builder (chronological / best-first / countdown, transitions, slow-mo on the peak, zoom punch, shake, impact/whoosh SFX, title card).
- **Shorts generator**: facecam auto-detection (or draw it), stacked / bubble / blurred-fill / gameplay-only layouts, action-following pan, hook text. **Batch export** every Short straight into a folder, loudness-normalized.

### 🎓 Tutorials & screen recordings
- **Auto-zoom** into clicks, typing and UI changes, following the cursor (editable scale/position keyframes), with click ripples and optional click sounds.
- **Speed up dead time**: installs, loading and silent typing are fast-forwarded with a ⏩ badge.
- **Edit by transcript**: delete words in the transcript to cut the video; find & cut every "um".
- **Auto chapters & step titles**, with a YouTube-ready chapter list.
- **Keystroke overlays**, typed or imported from a key-logger file.
- **Blur sensitive info**: on-device OCR finds emails, API keys, card numbers, phones, IPs and password fields (dark-mode terminals included) and adds time-ranged pixelate/blur regions you can edit.
- **Voice presets** (natural, tutorial, gaming mic, podcast): rumble filter, de-esser, warmth/presence EQ, leveler, and **loudness normalization** to −14 / −16 / −23 LUFS (ITU-R BS.1770 gated).

### Easy to start, room to grow
- **Simple mode** (new users start here) shows the essentials with big Music / Captions / Effects buttons; **Pro mode** shows every tool. Switch any time in the top bar.
- **Interface languages**: View › Language: English, Tagalog (Filipino) or Español. The browser's language is used the first time.
- **Search everything:** the ✨ box (Ctrl+J) finds and runs any menu command, effect, transition, filter or look by name, or takes a plain-language request for the AI.
- Start panel with formats (YouTube, Shorts / Reels / TikTok, Square, Slideshow, Screen recording), a 5-step first-run tour (Help → Take the tour), light and dark themes, visible keyboard focus, and a notice when a project was restored after an unclean exit.

### Long recordings
- Files over ~350 MB or 20 minutes stream in 10-second audio segments instead of being decoded whole, so hour-long VODs stay responsive.
- Big files are **linked** from disk (File System Access) instead of being copied into browser storage, with offline detection and **Reconnect / Relink**.
- One-click **edit proxies** for smooth scrubbing (export always uses the originals).

### Pro timeline
- Unlimited video, text and audio tracks, with lock, hide, mute, solo and per-track gain.
- Tools: select (V), razor (C), ripple (B), roll (N), slip (Y), hand (H). Snapping, ripple delete, link/unlink, group, copy/paste attributes.
- Clip colour labels, **auditions** (several takes in one timeline slot, Shift+Y for the next take) and a **before / after split** in the viewer (Shift+C).
- **Standard / Magnetic timeline**: in Magnetic mode the bottom video track is the main storyline; titles, B-roll and music dropped on other tracks connect to the clip under them (yellow link line) and move with it when you ripple, trim or move it. Right-click › Connect / Disconnect.
- **Several timelines per project**: tabs above the timeline; new (with its own aspect, e.g. a 16:9 cut and a 9:16 cut of the same media), duplicate, rename, delete, or drop one inside another to nest it. Export picks which timeline.
- **Movable panels and layouts**: drag a panel tab to the other side or right-click it to move or float it. Window › Layout: Editing, Assembly, Color, Audio, Effects, Review. Window › Dual monitor puts the source monitor beside the program monitor.
- **Import timelines** from Premiere / Resolve / Final Cut (FCP7 XML, FCPXML, OTIO, EDL); media is matched by name and missing files can be relinked.
- **Review & comments:** time-coded notes with drawings on the frame, pins on the ruler, replies and resolve. *Send for review* makes a small `.fluxreview` file; a reviewer adds comments in their own copy of FluxCut and you import them back. No server, no account. Export comments as CSV or markers.
- J-K-L shuttle, frame stepping, in/out points, markers, safe zones and social-UI overlays, preview resolution scaling.
- Unlimited undo/redo with a visual history panel.

### Keyframes & effects
- **WebGPU renderer**: compositing, blend modes, colour effects and transitions on the graphics card where WebGPU is available, with the Canvas renderer as the automatic fallback (View › Renderer to force either).
- **Node-based colour** (Color workspace): serial, parallel and layer nodes; each corrector has Lift / Gamma / Gain / Offset wheels, primaries, HSL qualifier and a window; LUT, colour-space transform and grain nodes. Copy / paste / save grades, apply to every clip from the same source, and scopes over the viewer.
- **Expressions**: press = next to any animatable value and type a formula (no code runs: a small safe language). `time`, `value`, `wiggle(2, 30)`, `beat`, `audio` / `bass` / `mid` / `high` from the music, `valueAt()`, `ease()` and more; presets such as Pulse to the beat, Glow with the music and Wiggle.
- **Title templates**: save a group of text, shapes and stickers as your own template (Library › ⭐ My title templates) and choose which words, colours and durations it asks for when inserted.
- Every property is keyframeable. The graph editor offers Bézier handles and ease presets.
- Speed ramps (keyframed time remapping), reverse, frame blending.
- Effect stack (drag to reorder): color correction, color wheels, HSL, LUTs (built-in looks + `.cube` import), chroma key, blurs, sharpen, vignette, grain, glitch, masks, camera shake, zoom punch.
- Adjustment layers, blend modes, transitions (dissolve, wipes, pushes, slides, iris, whip pan, blur, **Morph Cut, Luma Wipe, Cube Spin 3D, Flip 3D, Page Curl, Swirl, Ink Reveal, Smooth Zoom**), titles, lower-thirds, stickers and shapes.
- Effects pack: lens flare, glow, film halation, chromatic aberration, lens distortion, radial blur, tilt-shift, heat haze, echo / time trails, posterize time, video denoise, flicker removal, drop shadow, stroke / outline, motion tile and skin smoothing.
- Generators: audio visualizer (bars, mirrored, circle, waveform; follows the music under it), countdown / timer, progress bar.
- **Color management:** iPhone HDR (HLG / PQ) is converted to SDR automatically when the browser shows it washed out; log footage (Apple Log, S-Log3, V-Log, Canon Log 3) gets a one-click *Source color* conversion with tone-mapping choices.
- **AI object removal:** draw a box around something, it is tracked through the shot and painted out from neighbouring frames, as a separate layer you can delete. **Smart extend** stretches the end or start of a clip that is slightly too short with optical-flow frames (interpolated, not generated).
- GPU-accelerated (WebGL) color pipeline, plus a Color workspace with waveform, RGB parade, vectorscope and histogram.

### Audio
- Detach audio from video, waveforms, fade handles, rubber-band volume envelopes, constant-power crossfades.
- dB gain and pan, mixer with peak and LUFS (momentary / short-term / integrated) meters.
- Noise reduction, stem isolation, auto-ducking under dialogue.
- **AI 4-stem separation** (✨ AI tools): drums, bass, vocals and other on four new tracks, with the Demucs model (MIT) running on your device in the background (about 5× the clip's length). The model (about 166 MB) is downloaded once, after you confirm.
- **Millisecond audio keyframes**: hold Alt while dragging a volume / pan point to move it off the frame grid; the time shows in milliseconds.
- **Stem export** (Dialogue / Music / SFX / other as separate WAVs in one ZIP), **5.1 surround** mix (per-track or per-bus position; AAC 5.1 where the browser can encode it, otherwise a 6-channel WAV), and **fit music to any length** by cutting or looping whole bars.

### Image Studio
- Layered photo editor for JPG / PNG / WebP / SVG: crop with aspect presets, rotate/flip, text, stickers, shapes, blend modes.
- AI background removal and a cleanup brush (inpainting), added as separate, removable layers.
- Adjustments, sharpen / blur / vignette, LUT filters, Ken Burns, freeze-frame from video.
- Export PNG / JPG, or send the result back to the timeline.

### Export & projects
- MP4 (H.264 + AAC) or WebM (VP9/VP8 + Opus) via WebCodecs, with resolution, FPS, bitrate and aspect controls. Falls back to real-time recording where WebCodecs is unavailable.
- **Pro formats** the browser can't play (ProRes, DNxHR, CineForm, MXF, AVI…) can be converted on the device to a high-quality H.264 copy. The converter (FFmpeg compiled to WebAssembly, GPL-2.0-or-later) is downloaded once, only when you choose to convert, and then works offline. Camera RAW video is not supported.
- **ProRes / DNxHR export** (Export › Container › MOV): Apple ProRes 422, 422 HQ and 4444 (with transparency), Avid DNxHR LB, SQ and HQ, with uncompressed audio, made on your device with the same converter. Up to about 1.5 GB per file.
- **10-bit HDR export** (Export › Color): HDR10 (PQ) or HLG in Rec.2100, when your browser has a 10-bit encoder (HEVC Main10, AV1 or VP9 profile 2). Your SDR grade is placed correctly in the HDR range; *Brighten highlights* expands the bright parts.
- Still-frame export to PNG / JPG.
- **Presets**: YouTube 1080p30/60, 1440p, 4K, Shorts/TikTok/Reels 1080×1920 (30/60), Twitch VOD, Instagram 4:5, quick share. Optional loudness normalization on export.
- **Brand kit**: watermark/logo, intro, outro, brand fonts and colours, applied to any project in one click.
- Autosave to IndexedDB, multiple projects (generated reels and Shorts are saved as their own projects), and portable `.fluxcut` project files with embedded media.

---

## Install as an app (PC, Mac, Android, iPhone/iPad)

FluxCut is a Progressive Web App. Installed, it gets its own window and icon, starts offline, and on desktop you can right-click a video and choose **Open with → FluxCut Studio**.

| Device | How to install |
|---|---|
| **Windows / macOS / Linux / ChromeOS** (Chrome, Edge, Brave, Arc) | Click **⤓ Install app** in the top bar, or the install icon at the right of the address bar. |
| **Android** (Chrome, Edge, Samsung Internet) | Tap **⤓ Install app**, or the browser menu **⋮ → Install app / Add to Home screen**. |
| **iPhone / iPad** (Safari) | Tap **Share → Add to Home Screen**. |

**File → Install app on this device…** shows the steps for the device you're on.

### Works online and offline (PC app)

The installed PC app (Windows, macOS, Linux, ChromeOS) sets itself up for offline use:

1. **The first time it opens while online, it saves everything once** in the background (≈910 MB): the editor libraries, the export engine, the fonts and every built-in AI model. You can keep editing meanwhile. Progress shows in the top bar and in **✨ AI › 💻 Online & offline mode…**, where you can pause it or pick **Essentials (≈280 MB)** instead. On a metered or data-saver connection it asks first, and if the disk is short on space it saves a smaller pack.
2. **After that it works the same with or without internet.** The top-bar indicator shows **● Online** or **✈ Offline** and whether everything is saved. If the internet drops, nothing stops. If a download was interrupted, it carries on by itself when the connection is back.
3. **Cloud AI is never needed.** If you want Claude while online, tick **Use cloud AI when online** in the Online & offline card (or turn off offline-only mode in **✨ AI › Built-in AI**) and add your own key in 🎬 Director. When the internet drops, the Director switches to the built-in rules by itself.

In a browser tab or on a phone, the same setup runs only when you ask: **✨ AI › Built-in AI › 💻 Make everything work offline**. Click **📌 Keep models** so the browser doesn't clear them when disk space runs low. App updates keep everything that was saved.

### Layouts for every screen

- **Desktop**: the full three-column editor.
- **Tablet / small laptop**: the Inspector becomes a slide-in drawer (**🎛 Inspector** in the top bar).
- **Phone**: the viewer sits on top with the timeline below and a bottom bar (**Media · AI tools · Effects · Inspector · Export**). Panels slide up as sheets; swipe one down or tap outside it to close it. Drag the grip above the timeline to resize it.
- **Touch gestures**: pinch the timeline or viewer to zoom. Drag empty timeline space to scroll. Drag clips to move them, and drag their edges (wider on touch) to trim. Long-press a clip for its menu. Tap **+** on a media item to add it to the timeline.

## Quick start

Requires [Node.js](https://nodejs.org/) 18+ (only for the tiny local dev server; the app itself has no dependencies).

```bash
git clone https://github.com/janarmel23-gif/fluxcut-studio.git
cd fluxcut-studio
npm start
```

Open **http://localhost:5173** and click **✨ Demo** in the Media panel to generate sample media, then try **AI → Generate edit**.

> Any static file server works too, e.g. `python -m http.server 5173`. Opening `index.html` directly via `file://` will **not** work, because ES modules and IndexedDB need an `http(s)` origin.

## Deploy to GitHub Pages

The repository includes a ready-made workflow at [`.github/workflows/pages.yml`](.github/workflows/pages.yml).

1. Push the repository to GitHub (branch `main`).
2. In the repo go to **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.
3. Every push to `main` runs a syntax check, then publishes the site to
   `https://<your-username>.github.io/<repo-name>/`.

All paths in the app are relative, so it works from a project sub-path without configuration.

## Browser support

| Browser | Status |
|---|---|
| Chrome / Edge 110+ | ✅ Recommended (WebCodecs fast export, WebGL, FaceDetector) |
| Firefox 130+ | ✅ Works; export uses WebCodecs where available, otherwise real-time |
| Safari 17+ (macOS, iOS, iPadOS) | ⚠️ Mostly works; MP4 export depends on WebCodecs support |
| Android Chrome / Edge / Samsung Internet | ✅ Works; long recordings and 4K export are limited by phone memory |

## AI models & privacy

All processing happens **locally in your browser**, and **offline-only mode** (on by default; toggle it in **✨ AI › Built-in AI**) blocks every cloud AI call:

- **Analysis** (silence, beats, shots, motion, saliency, reframing, ducking) is pure JavaScript DSP. It runs offline and needs no download.
- **Speech-to-text** uses [Whisper](https://huggingface.co/Xenova/whisper-tiny.en) and **background removal** uses [MODNet](https://huggingface.co/Xenova/modnet), both via [Transformers.js](https://github.com/huggingface/transformers.js). Model weights (~40 MB and ~25 MB) are downloaded from the Hugging Face CDN on first use and cached by the browser. Your media is never uploaded.
- If a model can't be loaded (offline, blocked CDN), FluxCut falls back to heuristics: placeholder captions on detected speech regions, and a color-based matte.
- MP4/WebM muxers are loaded from jsDelivr on first export (or by the offline setup) and kept in a cache that app updates don't clear. If unavailable, export falls back to real-time recording.
- **Highlight, screen and loudness analysis** run locally (Web Worker + WebCodecs), and results are cached in IndexedDB.
- **OCR** for sensitive-info blurring uses [Tesseract.js](https://github.com/naptha/tesseract.js), downloaded from jsDelivr on first use and run locally.
- **AI voice** uses [Kokoro-82M](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) via [kokoro-js](https://github.com/hexgrad/kokoro). **Translation** uses [Opus-MT](https://huggingface.co/Xenova/opus-mt-en-es) (one small model per language) or [M2M100](https://huggingface.co/Xenova/m2m100_418M) (100 languages). Both run through Transformers.js and are cached after the first download.
- **Noise removal, audio sync, music, sound effects, tracking, stabilization, color, scenes, slow-mo, meme mode and the kill counter** are pure JavaScript / WebGL. They need no download at all.
- **✨ Ask AI** is a built-in language parser, not a chatbot, so it works offline with no model.
- **Smart Director** brains:
  - *Built-in rules*: fully offline.
  - *Local AI*: [WebLLM](https://github.com/mlc-ai/web-llm) runs a small model on your GPU (WebGPU). It is downloaded once (~2 GB), and nothing leaves your computer.
  - *Claude* (optional): uses **your own** [Anthropic API key](https://console.anthropic.com/). The key is stored only in this browser's `localStorage` and sent directly to `api.anthropic.com`, and usage is billed to your account. Only text is sent: timestamps, highlight tags and transcript. Your video and audio are never sent. Use **Forget** in the Director panel to remove the key. With no internet, the Director uses the built-in rules instead.

## Keyboard shortcuts

| Keys | Action |
|---|---|
| `Space` | Play / pause |
| `J` / `K` / `L` | Shuttle reverse / stop / forward (repeat to speed up) |
| `←` / `→` | Step one frame (`Shift` = 10) |
| `↑` / `↓` | Previous / next edit point |
| `V` `C` `B` `N` `Y` `H` | Select · Razor · Ripple · Roll · Slip · Hand |
| `Ctrl+K` | Split at playhead (`Shift` = all tracks) |
| `Q` / `W` | Ripple trim start / end to the playhead |
| `Alt+Shift+→` / `←` | Select all clips after / before the playhead |
| `Alt+Z` | Punch in / out (115 %) |
| `Del` / `Shift+Del` | Delete / ripple delete |
| `Ctrl+C` / `X` / `V` | Copy / cut / paste |
| `Ctrl+Alt+V` | Paste attributes |
| `Ctrl+D` | Duplicate |
| `Ctrl+Shift+D` | Detach audio |
| `Ctrl+L` | Link / unlink |
| `Ctrl+G` / `Ctrl+Shift+G` | Group / ungroup |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Undo / redo |
| `M` · `I` · `O` | Marker · In point · Out point |
| `T` · `F` | Add title · Freeze frame |
| `S` | Toggle snapping |
| `+` / `−` / `\` | Zoom timeline in / out / fit |
| `Ctrl+S` · `Ctrl+E` · `Ctrl+I` | Save · Export · Import |
| `Ctrl+J` or `/` | ✨ Ask AI: type what you want |
| `?` | Show all shortcuts |

## Project structure

```
index.html            App shell
manifest.webmanifest  PWA manifest (install, icons, file handlers)
sw.js                 Service worker (whole app offline + persistent library/font cache)
css/app.css           Styles (dark and light themes, layout)
css/pro.css           v2 interface skin (floating panels, clip toolbar), loaded after app.css
js/main.js            Boot
js/core/              Data model, keyframes, undo/redo store, edit operations, IndexedDB storage
js/engine/            Compositor (Canvas 2D + WebGL), transitions, Web Audio engine, playback, export, media decoding
js/ai/                Analysis worker + features, highlights, tutorial tools, OCR, director, auto-edit, captions, ML wrappers,
                      built-in AI: command parser, voice (denoise/record/TTS), translate, audio tools, vision, creator tools
js/ui/                Timeline, viewer, inspector, media bin, AI / Director / Highlights / Tutorial panels, command bar, built-in AI panel + dialogs, thumbnail maker, brand kit, mixer, Image Studio
docs/ARCHITECTURE.md  Design: UI layout, non-destructive data model, render/audio/export pipelines
scripts/              Dev server and syntax check
tests/                Node test suite (npm test)
```

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the non-destructive timeline, rendering and audio pipelines fit together.

## Development

```bash
npm start        # dev server on http://localhost:5173 (PORT=xxxx to change)
npm run check    # syntax-check every JS module (also runs in CI)
npm test         # unit tests (node --test): interchange, color, audio, review, object removal, effects, search
```

The codebase is plain ES modules: no bundler, no framework, no transpiler. Edit a file and refresh the page.

## License

[MIT](LICENSE)
