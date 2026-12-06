// Transport: audio-clock-driven playback, J/K/L shuttle, frame stepping, looping.
import { store } from '../core/store.js';
import { projectDuration } from '../core/model.js';
import { audio } from './audio.js';
import { pauseAllVideos } from './media.js';
import { debounce, sleep } from '../core/util.js';
import { prefetchProject } from './longmedia.js';

class Transport {
  constructor() {
    this.rate = 1; this.raf = 0;
    store.on('project', debounce(() => { if (store.ui.playing && this.rate === 1 && !store.inGesture) this._restartAudio(); }, 120));
  }
  get playing() { return store.ui.playing; }

  async play(rate = 1) {
    const p = store.project;
    const end = this._end();
    if (store.ui.time >= end - 0.01 && rate > 0) store.setTime(store.ui.loop && p.inPoint != null ? p.inPoint : 0);
    this.rate = rate;
    await audio.resume();
    if (rate === 1) await Promise.race([prefetchProject(p, store.ui.time, store.ui.time + 4), sleep(700)]).catch(() => {}); // warm long-media audio
    store.ui.playing = true; store.emit('ui', { playing: true });
    this.t0 = store.ui.time;
    if (rate === 1) this.when = audio.start(p, this.t0); else { audio.stop(); this.when = audio.ctx.currentTime; }
    this.perf0 = performance.now();
    cancelAnimationFrame(this.raf);
    const tick = () => {
      if (!store.ui.playing) return;
      let t;
      if (this.rate === 1) t = this.t0 + Math.max(0, audio.ctx.currentTime - this.when);
      else t = this.t0 + ((performance.now() - this.perf0) / 1000) * this.rate;
      const e = this._end(), s = store.ui.loop && p.inPoint != null ? p.inPoint : 0;
      if (t >= e) {
        if (store.ui.loop) { store.setTime(s, 'play'); this.t0 = s; this.when = this.rate === 1 ? audio.start(store.project, s) : audio.ctx.currentTime; this.perf0 = performance.now(); this.raf = requestAnimationFrame(tick); return; }
        store.setTime(e, 'play'); this.pause(); return;
      }
      if (t < 0) { store.setTime(0); this.pause(); return; }
      store.ui.time = t; store.emit('time', 'play');
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
  _end() {
    const p = store.project, d = Math.max(0.04, projectDuration(p));
    return store.ui.loop && p.outPoint != null ? Math.min(p.outPoint, d) : d;
  }
  _restartAudio() { this.t0 = store.ui.time; this.when = audio.start(store.project, this.t0); }
  pause() {
    cancelAnimationFrame(this.raf);
    audio.stop(); pauseAllVideos();
    store.ui.playing = false; this.rate = 1;
    store.emit('ui', { playing: false });
    store.setTime(store.ui.time);
  }
  toggle() { if (this.playing) this.pause(); else this.play(1); }
  /** J/K/L: dir = -1 | 0 | 1. Repeated presses accelerate. */
  shuttle(dir) {
    if (dir === 0) { this.pause(); return; }
    let r = this.playing && Math.sign(this.rate) === dir ? Math.min(8, Math.abs(this.rate) * 2) : 1;
    if (this.playing) this.pause();
    this.play(r * dir);
  }
  step(frames) {
    if (this.playing) this.pause();
    store.setTime(store.ui.time + frames / store.project.settings.fps);
  }
  seek(t) { const was = this.playing && this.rate === 1; if (was) { this.pause(); } store.setTime(t); if (was) this.play(1); }
}
export const transport = new Transport();
