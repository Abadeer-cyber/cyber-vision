import assert from 'node:assert/strict';
import test from 'node:test';
import { Camera } from '../js/core/camera.js';
import { cameraUnavailable, canShareFile } from '../js/core/capabilities.js';
import { photoName } from '../js/core/export.js';
import { FrameLoop } from '../js/core/frame-loop.js';
import { PerformanceMonitor } from '../js/core/performance.js';
import { Renderer, fitSize } from '../js/core/renderer.js';
import { defaults, normalize, ranges } from '../js/core/settings.js';
import { nightTone } from '../js/modes/night.js';
import { grayscale, sobel } from '../js/utils/image-processing.js';

function source(facing) {
  const track = Object.assign(new EventTarget(), {
    readyState: 'live', stops: 0, getSettings: () => ({ facingMode: facing }),
    stop() { this.stops++; this.readyState = 'ended'; }
  });
  const extra = { ...track, addEventListener() {} };
  return { track, extra, getTracks: () => [track, extra], getVideoTracks: () => [track] };
}
const videoMock = () => ({ pause() {}, async play() {}, srcObject: null });
const namedError = (name) => Object.assign(new Error(name), { name });

test('カメラ停止後に完了した取得と全トラックを解放し、二重取得を防ぐ', async () => {
  let deliver;
  let calls = 0;
  const video = videoMock();
  const stream = source('environment');
  const camera = new Camera(video, (constraints) => {
    calls++;
    assert.equal(constraints.audio, false);
    assert.deepEqual(constraints.video.facingMode, { exact: 'environment' });
    assert.equal(constraints.video.frameRate.ideal, 30);
    return new Promise((resolve) => { deliver = resolve; });
  }, () => {});
  const request = camera.start('environment');
  await camera.start('user');
  camera.stop();
  await camera.start('environment');
  deliver(stream);
  await request;
  assert.equal(calls, 1);
  assert.equal(camera.state, 'idle');
  assert.equal(camera.pending, false);
  assert.equal(video.srcObject, null);
  assert.equal(stream.track.stops, 1);
  assert.equal(stream.extra.stops, 1);
});

test('カメラ切替は旧トラックを取得前に停止し、endedも全トラックを解放する', async () => {
  const back = source('environment');
  const front = source('user');
  const video = videoMock();
  const camera = new Camera(video, async ({ video }) => {
    if (video.facingMode.exact === 'environment') return back;
    assert.equal(back.track.readyState, 'ended');
    assert.equal(back.extra.readyState, 'ended');
    return front;
  }, () => {});
  await camera.start('environment');
  assert.equal(video.muted, true);
  assert.equal(video.playsInline, true);
  await camera.start('user');
  assert.equal(camera.actualFacing, 'user');
  front.track.dispatchEvent(new Event('ended'));
  assert.equal(camera.state, 'idle');
  assert.equal(front.extra.readyState, 'ended');
});

test('インライン再生の属性をセットしてからストリームを接続し、playを呼ぶ', async () => {
  const stream = source('environment');
  let attached;
  const video = {
    pause() {},
    set srcObject(value) {
      if (value) assert.ok(this.autoplay && this.defaultMuted && this.muted && this.playsInline);
      attached = value;
    },
    async play() { assert.equal(attached, stream); }
  };
  const camera = new Camera(video, async () => stream, () => {});
  await camera.start('environment');
  assert.equal(camera.state, 'active');
  camera.stop();
});

test('背面が指定できない端末は初回に既定入力を使い、明示的な切替は指定方向を維持する', async () => {
  const front = source('user');
  let calls = 0;
  const camera = new Camera(videoMock(), async ({ video, audio }) => {
    calls++;
    assert.equal(audio, false);
    if (video.facingMode) throw namedError('OverconstrainedError');
    return front;
  }, () => {});
  await camera.start('environment');
  assert.equal(camera.state, 'active');
  assert.equal(camera.actualFacing, 'user');
  assert.equal(calls, 2);
  await camera.start('environment', { allowDefault: false });
  assert.equal(camera.state, 'error');
  assert.equal(calls, 3);
  assert.equal(front.track.readyState, 'ended');
});

test('再生失敗、ストリーム割当て中の停止、権限拒否、カメラ使用中を処理する', async () => {
  const video = videoMock();
  let notice;
  let stream = source();
  let acquisitionError;
  const camera = new Camera(video, async () => {
    if (acquisitionError) throw acquisitionError;
    return stream;
  }, (_, message) => { if (message !== undefined) notice = message; });
  video.play = async () => { throw namedError('NotAllowedError'); };
  await camera.start('environment');
  assert.match(notice, /再生/);
  assert.equal(stream.track.readyState, 'ended');
  assert.equal(video.srcObject, null);
  stream = source();
  let finish;
  video.play = () => new Promise((resolve) => { finish = resolve; });
  const start = camera.start('environment');
  await Promise.resolve();
  camera.stop();
  await start;
  assert.equal(camera.pending, false);
  finish();
  await Promise.resolve();
  assert.equal(stream.track.readyState, 'ended');
  assert.equal(camera.state, 'idle');
  for (const [name, expected] of [['NotAllowedError', /許可/], ['NotReadableError', /他のアプリ/]]) {
    acquisitionError = namedError(name);
    await camera.start('environment');
    assert.match(notice, expected);
  }
});

test('動画再生を8秒で打ち切り、取得済みトラックを解放する', async (t) => {
  const video = videoMock();
  video.play = () => new Promise(() => {});
  const stream = source('environment');
  let notice;
  const camera = new Camera(video, async () => stream, (_, message) => {
    if (message !== undefined) notice = message;
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const start = camera.start('environment');
  await Promise.resolve();
  t.mock.timers.tick(8000);
  await start;
  assert.equal(camera.pending, false);
  assert.equal(camera.state, 'error');
  assert.match(notice, /再生/);
  assert.equal(video.srcObject, null);
  assert.equal(stream.track.readyState, 'ended');
  assert.equal(stream.extra.readyState, 'ended');
});

test('安全な実行元とファイル共有可否を検出する', () => {
  assert.match(cameraUnavailable(false, {}), /HTTPS/);
  assert.match(cameraUnavailable(true, {}), /対応/);
  assert.equal(cameraUnavailable(true, { getUserMedia() {} }), '');
  assert.equal(canShareFile({}, { share() {}, canShare: () => true }), true);
  assert.equal(canShareFile({}, { share() {}, canShare() { throw new Error(); } }), false);
});

test('設定の境界・破損値・型違い・未知の項目を検証する', () => {
  for (const [key, [min, max]] of Object.entries(ranges)) {
    assert.equal(normalize({ [key]: min })[key], min);
    assert.equal(normalize({ [key]: max })[key], max);
    for (const invalid of [min - 1, max + 1, NaN, String(min)]) {
      assert.equal(normalize({ [key]: invalid })[key], defaults[key]);
    }
  }
  assert.deepEqual(normalize(null), defaults);
  assert.deepEqual(normalize({ quality: 'constructor', color: 'no', speed: 'no', mirror: 'false', image: 'ignore' }), defaults);
});

test('Sobelの水平・垂直勾配、一定輝度、境界、感度の単調性', () => {
  const width = 5;
  const height = 5;
  for (const horizontal of [true, false]) {
    const gray = Uint8Array.from({ length: width * height }, (_, i) =>
      (horizontal ? i % width : Math.floor(i / width)) >= 2 ? 40 : 0);
    const low = new Uint8Array(gray.length);
    const high = new Uint8Array(gray.length);
    sobel(gray, width, height, 0, low);
    sobel(gray, width, height, 100, high);
    assert.equal(low.filter(Boolean).length, 0);
    assert.equal(high.filter(Boolean).length, 6);
    for (let i = 0; i < high.length; i++) {
      if (i < width || i >= width * (height - 1) || i % width === 0 || i % width === width - 1) assert.equal(high[i], 0);
    }
    sobel(gray.fill(127), width, height, 100, high);
    assert.equal(high.some(Boolean), false);
  }
  const gray = new Uint8Array(2);
  grayscale([255, 255, 255, 255, 0, 0, 0, 255], gray);
  assert.deepEqual([...gray], [255, 0]);
});

test('暗視トーンは有効範囲内で単調、明るさ増加で中間調を増幅する', () => {
  for (const brightness of [0.5, 1, 3]) {
    for (const contrast of [0.5, 1, 2]) {
      let previous = 0;
      for (let i = 0; i <= 255; i++) {
        const value = nightTone(i / 255, brightness, contrast);
        assert.ok(value >= previous && value >= 4 && value <= 250);
        previous = value;
      }
    }
  }
  assert.ok(nightTone(0.2, 3, 1) > nightTone(0.2, 1, 1));
});

test('縦横比・長辺上限・撮影日時・FPSを検証する', () => {
  assert.deepEqual(fitSize(1920, 1080, 640), [640, 360]);
  assert.deepEqual(fitSize(1080, 1920, 480), [270, 480]);
  assert.equal(photoName(new Date(2026, 11, 9, 22, 5, 30), 'neon'), 'cyber-vision_20261209_220530_neon.png');
  const monitor = new PerformanceMonitor();
  for (let now = 0; now <= 2000; now += 50) monitor.record(now, 5, 20);
  assert.equal(monitor.fps, 20);
  assert.equal(monitor.cost, 5);
  for (let now = 2100; now <= 10000; now += 100) monitor.record(now, 85, 20);
  assert.ok(monitor.limits(defaults).edge < 640);
  assert.ok(monitor.limits(defaults).fps < 20);
});

test('動画フレームの多重起動と重複処理を抑止する', () => {
  let next;
  let count = 0;
  const video = {
    readyState: 2, videoWidth: 640,
    requestVideoFrameCallback(callback) { next = callback; return 1; }
  };
  const loop = new FrameLoop(video, () => 20, () => { count++; });
  loop.start();
  const first = next;
  loop.start();
  assert.equal(next, first);
  next(0, { mediaTime: 1 });
  next(50, { mediaTime: 1 });
  next(100, { mediaTime: 2 });
  assert.equal(count, 2);
  loop.stop();
  next(150, { mediaTime: 3 });
  assert.equal(count, 2);
});

test('非同期モードを直列化し、切替前の結果とCanvasを破棄する', async (t) => {
  const canvas = () => ({
    getContext: () => ({ setTransform() {}, drawImage() {}, clearRect() {}, fillRect() {} })
  });
  globalThis.document = { createElement: canvas };
  t.after(() => { delete globalThis.document; });
  let drawn = 0;
  let finish;
  let oldFrame;
  let disposal = 0;
  let errors = 0;
  const renderer = new Renderer(canvas(), () => { drawn++; }, () => { errors++; });
  const mockVideo = { videoWidth: 640, videoHeight: 480 };
  renderer.activate({ create: () => ({
    processFrame(frame) { oldFrame = frame; return new Promise((resolve) => { finish = resolve; }); },
    dispose() { disposal++; }
  }) }, defaults);
  renderer.render(mockVideo, 640, false);
  renderer.activate({ create: () => ({ processFrame() {} }) }, defaults);
  assert.equal(oldFrame.signal.aborted, true);
  renderer.render(mockVideo, 640, false);
  assert.equal(drawn, 0);
  assert.equal(disposal, 0);
  finish();
  await new Promise(setImmediate);
  assert.equal(drawn, 0);
  assert.equal(disposal, 1);
  renderer.render(mockVideo, 640, false);
  assert.equal(drawn, 1);
  assert.equal(errors, 0);
});

test('同期モードの設定変更は Canvas を維持し、停止時に表示バッファーを解放する', (t) => {
  const canvas = () => ({
    getContext: () => ({ setTransform() {}, drawImage() {}, fillRect() {} })
  });
  let allocations = 0;
  globalThis.document = { createElement() { allocations++; return canvas(); } };
  t.after(() => { delete globalThis.document; });
  const output = canvas();
  const renderer = new Renderer(output, () => {}, assert.fail);
  const values = [];
  const definition = {
    create: () => ({ processFrame(_, settings) { values.push(settings.sensitivity); } })
  };
  const input = { videoWidth: 640, videoHeight: 480 };
  renderer.activate(definition, defaults);
  renderer.render(input, 640, false);
  renderer.updateSettings({ ...defaults, sensitivity: 90 });
  renderer.render(input, 640, false);
  assert.deepEqual(values, [50, 90]);
  assert.equal(allocations, 2);
  assert.equal(output.width, 640);
  renderer.stop();
  assert.equal(output.width, 1);
  assert.equal(output.height, 1);
});

test('rAFフォールバックは動画再生時刻が止まっても FPS 上限を守って再描画する', (t) => {
  let callback;
  let canceled;
  let frames = 0;
  const previousSchedule = globalThis.requestAnimationFrame;
  const previousCancel = globalThis.cancelAnimationFrame;
  const previousDocument = globalThis.document;
  globalThis.requestAnimationFrame = (next) => { callback = next; return 42; };
  globalThis.cancelAnimationFrame = (handle) => { canceled = handle; };
  t.after(() => {
    globalThis.requestAnimationFrame = previousSchedule;
    globalThis.cancelAnimationFrame = previousCancel;
    if (previousDocument) globalThis.document = previousDocument;
    else delete globalThis.document;
  });
  globalThis.document = { createElement: () => ({
    getContext: () => ({ drawImage() {}, getImageData: () => ({ data: Uint8Array.of(1) }) })
  }) };
  const video = { readyState: 2, videoWidth: 640, currentTime: 0 };
  const loop = new FrameLoop(video, () => 20, () => { frames++; });
  loop.start();
  callback(0);
  callback(9);
  assert.equal(frames, 1);
  callback(100);
  assert.equal(frames, 2);
  assert.equal(loop.stats.updatedAt, 0);
  video.currentTime = 1;
  callback(150);
  assert.equal(frames, 3);
  assert.equal(loop.stats.updatedAt, 150);
  loop.stop();
  assert.equal(canceled, 42);
  callback(200);
  assert.equal(frames, 3);
});
