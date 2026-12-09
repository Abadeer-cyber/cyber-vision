import { qualities, speeds } from './settings.js';

export class FrameRate {
  constructor() { this.reset(); }
  reset() {
    this.frames = 0;
    this.samples = [];
  }
  record(now, count = 1) {
    this.frames += count;
    this.samples.push({ now, total: this.frames });
    while (this.samples.length > 1 && now - this.samples[0].now > 1500) this.samples.shift();
  }
  value(now) {
    const first = this.samples[0];
    const last = this.samples.at(-1);
    if (!first || now - last.now > 1500 || last.now - first.now < 350) return null;
    return (last.total - first.total) * 1000 / (last.now - first.now);
  }
}

export class PerformanceMonitor {
  reset() {
    this.rate = new FrameRate();
    this.overload = 0;
    this.headroom = 0;
    this.level = 0;
    this.fps = null;
    this.cost = null;
  }
  constructor() { this.reset(); }
  limits(settings) {
    const fps = speeds[settings.speed];
    const edge = qualities[settings.quality];
    return {
      fps: [fps, Math.max(8, fps * 0.8), Math.max(6, fps * 0.6)][this.level],
      edge: Math.round(edge * [1, 0.8, 0.65][this.level])
    };
  }
  record(now, milliseconds, targetFps, adaptive = false) {
    this.rate.record(now);
    this.fps = this.rate.value(now);
    this.cost = this.cost === null ? milliseconds : this.cost * 0.85 + milliseconds * 0.15;
    const budget = 1000 / targetFps;
    this.overload = this.cost > budget * (adaptive ? 0.62 : 0.78) ? this.overload + 1 : 0;
    this.headroom = this.cost < budget * 0.35 ? this.headroom + 1 : 0;
    if (this.overload >= 8 && this.level < 2) {
      this.level++;
      this.overload = 0;
    } else if (this.headroom >= (adaptive ? 120 : 90) && this.level > 0) {
      this.level--;
      this.headroom = 0;
    }
  }
}
