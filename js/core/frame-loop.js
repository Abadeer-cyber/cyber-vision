import { FrameRate } from './performance.js';

const notificationTimeout = 1000;
const probeInterval = 250;
const probeSize = 16;

export function videoHasFrame(video) {
  return video.readyState >= 2 && video.videoWidth > 0;
}

function pixelsChanged(run, video, now) {
  if (now < run.nextProbe) return false;
  run.nextProbe = now + probeInterval;
  if (!run.probe) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = probeSize;
    run.probe = canvas.getContext('2d', { willReadFrequently: true });
  }
  if (!run.probe) return false;
  // Safari の時計が止まっていても、小さな端末内サンプルで映像の変化を確認する。
  run.probe.drawImage(video, 0, 0, probeSize, probeSize);
  const { data } = run.probe.getImageData(0, 0, probeSize, probeSize);
  const previous = run.pixels;
  run.pixels = data;
  return !previous || data.some((value, index) => value !== previous[index]);
}

export class FrameLoop {
  #run;
  stats = null;

  constructor(video, fps, process, fail) {
    this.video = video;
    this.fps = fps;
    this.process = process;
    this.fail = fail;
  }
  start() {
    if (this.#run) return;
    const video = this.video;
    const startedAt = performance.now();
    const native = typeof video.requestVideoFrameCallback === 'function';
    const stats = {
      startedAt, updatedAt: null, time: video.currentTime, notifications: 0,
      method: native ? 'video' : 'animation', sourceRate: new FrameRate()
    };
    this.stats = stats;
    const run = { native, handle: null, watchdog: null, nextProbe: -Infinity };
    this.#run = run;
    let nextDraw = -Infinity;
    let lastFps;
    let lastNativeProgress = startedAt;

    const schedule = () => {
      run.handle = run.native ? video.requestVideoFrameCallback(onVideoFrame) : requestAnimationFrame(tick);
    };
    const tick = (now, metadata) => {
      if (this.#run !== run) return;
      const time = video.currentTime;
      const clockChanged = Number.isFinite(time) && time > stats.time;
      stats.time = time;
      if (videoHasFrame(video) && !video.paused) {
        try {
          let progress;
          let frameDelta = 0;
          if (run.native) {
            const presented = metadata?.presentedFrames;
            const mediaTime = metadata?.mediaTime;
            const newTime = Number.isFinite(mediaTime) && mediaTime !== run.mediaTime;
            if (Number.isFinite(presented) && presented > (run.presented ?? 0)) {
              frameDelta = run.presented == null ? 1 : presented - run.presented;
            } else if (newTime) frameDelta = 1;
            run.presented = presented;
            run.mediaTime = mediaTime;
            if (frameDelta) lastNativeProgress = now;
            progress = frameDelta > 0;
          } else {
            const quality = video.getVideoPlaybackQuality?.();
            const decoded = quality && quality.totalVideoFrames - (quality.droppedVideoFrames ?? 0);
            if (decoded > (run.decoded ?? 0)) frameDelta = run.decoded == null ? 1 : decoded - run.decoded;
            run.decoded = decoded;
            progress = frameDelta > 0 || (!(decoded > 0) && clockChanged) || pixelsChanged(run, video, now);
          }
          if (progress) stats.updatedAt = now;
          if (frameDelta) stats.sourceRate.record(now, frameDelta);

          // 通常モードは video を直接表示する。加工時だけ FPS 上限を適用する。
          const fps = this.fps();
          if (lastFps !== fps) { nextDraw = now; lastFps = fps; }
          if (fps > 0 && (!run.native || progress) && now + 0.5 >= nextDraw) {
            const interval = 1000 / fps;
            nextDraw = Math.max(nextDraw + interval, now + interval * 0.45);
            this.process();
          }
        } catch (error) {
          this.fail(error);
        }
      }
      if (this.#run === run) schedule();
    };
    const onVideoFrame = (now, metadata) => {
      if (!run.native || this.#run !== run) return;
      stats.notifications++;
      tick(now, metadata);
    };
    const checkNotifications = () => {
      if (this.#run !== run) return;
      const remaining = notificationTimeout - (performance.now() - lastNativeProgress);
      if (remaining > 0) {
        run.watchdog = setTimeout(checkNotifications, remaining);
        return;
      }
      video.cancelVideoFrameCallback?.(run.handle);
      run.native = false;
      stats.method = 'animation';
      stats.sourceRate.reset();
      schedule();
    };
    if (run.native) run.watchdog = setTimeout(checkNotifications, notificationTimeout);
    schedule();
  }
  stop() {
    const run = this.#run;
    this.#run = undefined;
    if (!run) return;
    clearTimeout(run.watchdog);
    if (run.native) this.video.cancelVideoFrameCallback?.(run.handle);
    else cancelAnimationFrame(run.handle);
  }
}
