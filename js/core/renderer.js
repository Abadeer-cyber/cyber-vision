import { createCanvas } from '../utils/image-processing.js';

export function fitSize(width, height, limit) {
  const scale = Math.min(1, limit / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

function drawVideo(context, video, width, height, mirror) {
  context.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? width : 0, 0);
  context.drawImage(video, 0, 0, width, height);
}

export function snapshotVideo(video, limit, mirror) {
  const canvas = createCanvas();
  [canvas.width, canvas.height] = fitSize(video.videoWidth, video.videoHeight, limit);
  drawVideo(canvas.getContext('2d', { alpha: false }), video, canvas.width, canvas.height, mirror);
  return canvas;
}

export class Renderer {
  #session;
  #job;

  constructor(output, onFrame, onError) {
    this.output = output;
    this.display = output.getContext('2d', { alpha: false });
    this.onFrame = onFrame;
    this.onError = onError;
  }
  activate(definition, settings) {
    this.stop();
    const source = createCanvas();
    const buffer = createCanvas();
    const session = {
      definition,
      source, input: source.getContext('2d', { willReadFrequently: true }),
      buffer, context: buffer.getContext('2d', { alpha: false }),
      mode: definition.create(), settings, controller: new AbortController(), width: 0, height: 0
    };
    this.#session = session;
    session.mode.init?.({ signal: session.controller.signal });
    session.mode.updateSettings?.(settings);
  }
  updateSettings(settings) {
    const session = this.#session;
    if (!session) return;
    if (this.#job?.session === session) {
      this.activate(session.definition, settings);
      return;
    }
    session.mode.updateSettings?.(settings);
    session.settings = settings;
  }
  stop() {
    const session = this.#session;
    this.#session = undefined;
    if (session) {
      session.controller.abort();
      // 非同期処理が参照しているCanvasは処理の終了後に解放する。
      if (this.#job?.session !== session) this.#dispose(session);
    }
    // 表示用 Canvas も停止中は最小サイズに戻し、古い画像と描画メモリーを解放する。
    this.output.width = this.output.height = 1;
  }
  #dispose(session) {
    session.mode.dispose?.();
    session.source.width = session.source.height = 0;
    session.buffer.width = session.buffer.height = 0;
  }
  render(video, limit, mirror) {
    const session = this.#session;
    if (!session || this.#job) return;
    const started = performance.now();
    const { source, input, buffer, context, mode, settings } = session;
    const [width, height] = fitSize(video.videoWidth, video.videoHeight, limit);
    if (session.width !== width || session.height !== height) {
      session.width = source.width = buffer.width = width;
      session.height = source.height = buffer.height = height;
      mode.resize?.(width, height);
    }
    drawVideo(input, video, width, height, mirror);
    context.fillStyle = '#000';
    context.fillRect(0, 0, width, height);
    let pixels;
    const frame = {
      width, height, source, context, now: started, mirror, signal: session.controller.signal,
      pixels: () => pixels ??= input.getImageData(0, 0, width, height)
    };
    const publish = () => {
      if (this.#session !== session) return;
      if (this.output.width !== width) this.output.width = width;
      if (this.output.height !== height) this.output.height = height;
      this.display.drawImage(buffer, 0, 0);
      this.onFrame(performance.now() - started, width, height);
    };
    const result = mode.processFrame(frame, settings);
    if (!result?.then) { publish(); return; }
    this.#job = { session };
    Promise.resolve(result).then(publish).catch((error) => {
      if (this.#session === session) this.onError(error);
    }).finally(() => {
      this.#job = undefined;
      if (this.#session !== session) this.#dispose(session);
    });
  }
}
