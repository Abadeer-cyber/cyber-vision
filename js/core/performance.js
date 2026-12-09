import { qualities, speeds } from './settings.js';

export class PerformanceMonitor {
  reset() {
    this.samples = [];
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
    this.samples.push(now);
    while (this.samples.length > 1 && now - this.samples[0] > 1500) this.samples.shift();
    const elapsed = now - this.samples[0];
    this.fps = elapsed >= 350 ? (this.samples.length - 1) * 1000 / elapsed : null;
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
