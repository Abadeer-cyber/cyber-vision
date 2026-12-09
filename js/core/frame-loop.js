const frameNotificationTimeout = 1000;

export class FrameLoop {
  #run;

  constructor(video, fps, process, fail) {
    this.video = video;
    this.fps = fps;
    this.process = process;
    this.fail = fail;
  }
  start() {
    if (this.#run) return;
    const video = this.video;
    const run = {
      native: typeof video.requestVideoFrameCallback === 'function',
      handle: null,
      watchdog: null
    };
    this.#run = run;
    let lastFrame;
    let nextTime;
    let lastFps;
    let lastNotification = performance.now();
    const schedule = () => {
      run.handle = run.native ? video.requestVideoFrameCallback(onVideoFrame) : requestAnimationFrame(tick);
    };
    const tick = (now, metadata) => {
      if (this.#run !== run) return;
      const frame = metadata?.mediaTime ?? video.currentTime;
      const fps = this.fps();
      if (lastFps !== fps) { nextTime = now; lastFps = fps; }
      if (video.readyState >= 2 && video.videoWidth && frame !== lastFrame && now + 0.5 >= nextTime) {
        lastFrame = frame;
        const interval = 1000 / fps;
        nextTime = Math.max(nextTime + interval, now + interval * 0.45);
        try { this.process(now); }
        catch (error) { this.fail(error); }
      }
      if (this.#run === run) schedule();
    };
    const onVideoFrame = (now, metadata) => {
      if (!run.native || this.#run !== run) return;
      lastNotification = performance.now();
      tick(now, metadata);
    };
    const checkNotifications = () => {
      if (this.#run !== run) return;
      const remaining = frameNotificationTimeout - (performance.now() - lastNotification);
      if (remaining > 0) {
        run.watchdog = setTimeout(checkNotifications, remaining);
        return;
      }
      video.cancelVideoFrameCallback?.(run.handle);
      run.native = false;
      // 動画通知が止まっても、再生時刻が進んでいる間は描画する。
      schedule();
    };
    if (run.native) run.watchdog = setTimeout(checkNotifications, frameNotificationTimeout);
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
