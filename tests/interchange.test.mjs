// Timeline interchange: export to FCPXML / Premiere XML / OTIO / EDL and import back gives the same edit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const { newProject, newClip } = await import('../js/core/model.js');
const { exportInterchange } = await import('../js/engine/interchange.js');
const { parseTimeline, buildProject, assetLookup, fcpTime, tcFrames, fileName, parseXML } = await import('../js/engine/interchangeImport.js');

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} ≈ ${b}`);
function scene() {
  const p = newProject('Round trip');
  Object.assign(p.settings, { width: 1920, height: 1080, fps: 30 });
  const A = { id: 'a1', kind: 'video', name: 'interview.mp4', duration: 120, width: 1920, height: 1080, hasAudio: true };
  const B = { id: 'a2', kind: 'video', name: 'broll.mov', duration: 60, width: 3840, height: 2160, hasAudio: false };
  const M = { id: 'a3', kind: 'audio', name: 'music.wav', duration: 200, hasAudio: true };
  const I = { id: 'a4', kind: 'image', name: 'logo.png', duration: Infinity, width: 800, height: 800 };
  for (const a of [A, B, M, I]) p.assets[a.id] = a;
  const V1 = p.tracks.find((t) => t.name === 'V1'), V2 = p.tracks.find((t) => t.name === 'V2'), A1 = p.tracks.find((t) => t.name === 'A1');
  const add = (o) => { const c = newClip(o.type, o); p.clips[c.id] = c; return c; };
  add({ type: 'video', assetId: 'a1', trackId: V1.id, start: 0, duration: 5, in: 10, name: 'interview.mp4' });
  const c2 = add({ type: 'video', assetId: 'a1', trackId: V1.id, start: 5, duration: 4, in: 30, name: 'interview.mp4' }); c2.props.volume.v = -6;
  const c3 = add({ type: 'video', assetId: 'a2', trackId: V1.id, start: 9, duration: 3, in: 2, name: 'broll.mov' }); c3.props.speed.v = 2;
  const c4 = add({ type: 'video', assetId: 'a2', trackId: V2.id, start: 2, duration: 2, in: 20, name: 'broll.mov' }); c4.reverse = true;
  add({ type: 'image', assetId: 'a4', trackId: V2.id, start: 6, duration: 3, name: 'logo.png' });
  const m = add({ type: 'audio', assetId: 'a3', trackId: A1.id, start: 0, duration: 12, in: 15, name: 'music.wav' }); m.props.volume.v = -12;
  p.markers.push({ id: 'm1', time: 3, type: 'marker', label: 'Fix color', note: 'too warm' }, { id: 'm2', time: 9, type: 'chapter', label: 'Part 2' });
  return p;
}
const sig = (p) => {
  const visual = p.tracks.filter((t) => t.kind !== 'audio');
  const lane = (c) => { const t = p.tracks.find((x) => x.id === c.trackId); return t.kind === 'audio' ? 'A' + p.tracks.filter((x) => x.kind === 'audio').indexOf(t) : 'V' + (visual.length - 1 - visual.indexOf(t)); };
  return Object.values(p.clips).map((c) => ({ lane: lane(c), file: p.assets[c.assetId]?.name, start: c.start, dur: c.duration, in: c.type === 'image' ? 0 : c.in, speed: c.props.speed.v, rev: !!c.reverse, vol: c.props.volume.v, type: c.type }))
    .sort((a, b) => a.lane.localeCompare(b.lane) || a.start - b.start);
};
function roundTrip(format, opts = {}) {
  const src = scene();
  const { text, ext } = exportInterchange(src, format);
  const { ir } = parseTimeline(text, 'timeline.' + ext, opts);
  const out = buildProject(ir, assetLookup(Object.values(src.assets)));
  return { src, out, text };
}
const eps = 1 / 30 + 1e-6;

for (const format of ['fcpxml', 'xmeml', 'otio']) {
  test(`${format}: export → import keeps every clip, trim, speed, reverse, volume and marker`, () => {
    const { src, out } = roundTrip(format);
    assert.deepEqual(out.missing, [], 'all media matched by name');
    const a = sig(src), b = sig(out.project);
    assert.equal(b.length, a.length, `clip count\n${JSON.stringify(b, null, 1)}`);
    a.forEach((x, i) => {
      const y = b[i];
      assert.equal(y.lane, x.lane, `lane of ${x.file}@${x.start}`); assert.equal(y.file, x.file); assert.equal(y.type, x.type);
      near(y.start, x.start, eps, 'start'); near(y.dur, x.dur, eps, 'duration'); near(y.in, x.in, eps, `in of ${x.file}@${x.start}`);
      near(y.speed, x.speed, 1e-3, 'speed'); assert.equal(y.rev, x.rev, 'reverse');
      if (format !== 'xmeml' || x.type !== 'video') near(y.vol, x.vol, 0.05, `volume of ${x.file}@${x.start}`);
    });
    const labels = out.project.markers.map((m) => m.label).sort();
    assert.deepEqual(labels, ['Fix color', 'Part 2']);
    near(out.project.markers.find((m) => m.label === 'Fix color').time, 3, eps, 'marker time');
    assert.equal(out.project.settings.width, 1920); assert.equal(out.project.settings.fps, 30);
  });
}

test('edl: export → import keeps the main video track and the audio track', () => {
  const { src, out } = roundTrip('edl', { fps: 30 });
  const a = sig(src).filter((x) => x.lane === 'V0' || x.file === 'music.wav'), b = sig(out.project);
  assert.equal(b.length, a.length, JSON.stringify(b));
  a.forEach((x, i) => { near(b[i].start, x.start, eps, 'start'); near(b[i].dur, x.dur, eps, 'dur'); near(b[i].in, x.in, eps, 'in'); near(b[i].speed, x.speed, 1e-3, 'speed'); });
  assert.ok(out.project.markers.some((m) => m.label.startsWith('Fix color')));
});

test('media not in the app becomes offline assets that can be relinked', () => {
  const src = scene(); const { text } = exportInterchange(src, 'fcpxml');
  const { ir } = parseTimeline(text, 'x.fcpxml');
  const out = buildProject(ir, () => null);
  assert.deepEqual(out.missing.sort(), ['broll.mov', 'interview.mp4', 'logo.png', 'music.wav']);
  const kinds = Object.fromEntries(Object.values(out.project.assets).map((a) => [a.name, a.kind]));
  assert.deepEqual(kinds, { 'interview.mp4': 'video', 'broll.mov': 'video', 'music.wav': 'audio', 'logo.png': 'image' });
  assert.ok(Object.values(out.project.assets).every((a) => a.imported));
});

test('hand-written Premiere XML: transitions, linked audio and levels', () => {
  const xml = `<?xml version="1.0"?><xmeml version="4"><sequence><name>Edit 1</name><rate><timebase>24</timebase><ntsc>TRUE</ntsc></rate>
  <media><video><format><samplecharacteristics><width>1280</width><height>720</height></samplecharacteristics></format>
  <track>
    <clipitem id="c1"><name>A</name><start>0</start><end>48</end><in>0</in><out>48</out><file id="f1"><name>a.mov</name><pathurl>file://localhost/D%3a/Footage/a.mov</pathurl><rate><timebase>24</timebase><ntsc>TRUE</ntsc></rate><duration>480</duration><media><video/><audio/></media></file></clipitem>
    <transitionitem><start>36</start><end>60</end><alignment>center</alignment><effect><name>Cross Dissolve</name></effect></transitionitem>
    <clipitem id="c2"><name>B</name><start>-1</start><end>120</end><in>100</in><out>172</out><file id="f2"><name>b.mov</name><pathurl>file://localhost/D%3a/Footage/b.mov</pathurl><media><video/></media></file></clipitem>
  </track></video>
  <audio><track>
    <clipitem id="c3"><start>0</start><end>48</end><in>0</in><out>48</out><file id="f1"/><filter><effect><effectid>audiolevels</effectid><parameter><parameterid>level</parameterid><value>0.5</value></parameter></effect></filter></clipitem>
  </track><track>
    <clipitem id="c4"><start>0</start><end>120</end><in>0</in><out>120</out><file id="f3"><name>song.mp3</name><pathurl>file://localhost/D%3a/Music/song.mp3</pathurl><media><audio/></media></file><filter><effect><effectid>audiolevels</effectid><parameter><parameterid>level</parameterid><value>0.5</value></parameter></effect></filter></clipitem>
  </track></audio></media>
  <marker><name>Hi</name><in>24</in><out>-1</out></marker></sequence></xmeml>`;
  const { format, ir } = parseTimeline(xml, 'edit.xml');
  assert.equal(format, 'xmeml');
  const out = buildProject(ir);
  const clips = Object.values(out.project.clips).sort((a, b) => a.start - b.start);
  assert.equal(clips.length, 3, 'linked audio of a.mov is not duplicated');
  const fps = 24 / 1.001, b = clips.find((c) => c.name === 'B');
  near(b.start, 48 / fps, 1e-3, 'B starts at the centre of the dissolve');
  near(b.transitionIn.duration, 24 / fps, 1e-3, 'dissolve length');
  near(b.in, 100 / fps, 1e-3, 'B source in');
  const song = clips.find((c) => out.project.assets[c.assetId].name === 'song.mp3');
  near(song.props.volume.v, -6.02, 0.01, 'level 0.5 → −6 dB');
  assert.equal(out.project.settings.width, 1280);
  assert.equal(out.project.markers[0].label, 'Hi');
});

test('hand-written FCPXML (Resolve style): tcStart, connected clips, title and transition', () => {
  const x = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE fcpxml><fcpxml version="1.9"><resources>
    <format id="r0" frameDuration="1/25s" width="1920" height="1080"/>
    <asset id="r1" name="shot1" start="3600s" duration="20s" hasVideo="1" hasAudio="1" format="r0" src="file:///Volumes/Media/shot1.mov"/>
    <asset id="r2" name="shot2" start="0s" duration="10s" hasVideo="1" format="r0"><media-rep kind="original-media" src="file:///Volumes/Media/shot%202.mp4"/></asset>
    <effect id="r3" name="Basic Title" uid=".../Basic Title.moti"/></resources>
    <library><event><project name="Resolve cut"><sequence format="r0" tcStart="3600s" duration="10s"><spine>
      <asset-clip ref="r1" offset="3600s" start="3602s" duration="4s" name="shot1">
        <title ref="r3" lane="1" offset="3603s" duration="2s" name="Hello"><text><text-style ref="ts1">Hello world</text-style></text></title>
        <marker start="3603s" duration="1/25s" value="Note"/>
      </asset-clip>
      <transition name="Cross Dissolve" offset="3603s" duration="1s"/>
      <asset-clip ref="r2" offset="3604s" start="1s" duration="6s" name="shot2"/>
    </spine></sequence></project></event></library></fcpxml>`;
  const { ir } = parseTimeline(x, 'cut.fcpxml');
  const out = buildProject(ir);
  const c = Object.values(out.project.clips).sort((a, b) => a.start - b.start);
  const s1 = c.find((k) => k.name === 'shot1'), s2 = c.find((k) => k.name === 'shot2'), t = c.find((k) => k.type === 'text');
  near(s1.start, 0, 1e-6, 'tcStart removed'); near(s1.in, 2, 1e-6, 'asset start removed'); near(s1.duration, 4, 1e-6, 'dur');
  near(s2.start, 4, 1e-6, 'second clip'); near(s2.transitionIn.duration, 1, 1e-6, 'dissolve');
  assert.equal(out.project.assets[s2.assetId].name, 'shot 2.mp4');
  near(t.start, 1, 1e-6, 'connected title placed in parent time'); assert.equal(t.text.content, 'Hello world');
  near(out.project.markers[0].time, 1, 1e-6, 'clip marker on the timeline');
});

test('helpers: FCPXML times, drop-frame timecode, file names, XML entities', () => {
  near(fcpTime('1001/30000s'), 0.033367, 1e-6, 'rational'); assert.equal(fcpTime('5s'), 5); assert.equal(fcpTime(''), null);
  assert.equal(tcFrames('00:01:00;02', 30, true), 1800); // first frame number after the skip at 1 minute
  assert.equal(tcFrames('00:10:00;00', 30, true), 17982);
  assert.equal(fileName('file://localhost/C%3a/My%20Clips/a%20b.mov'), 'a b.mov');
  assert.equal(parseXML('<a x="1 &amp; 2">&lt;b&gt;<![CDATA[<c>]]></a>').kids[0].text, '<b><c>');
});
