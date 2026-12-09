export function cameraError(error) {
  switch (error?.name) {
    case 'NotAllowedError':
    case 'SecurityError': return 'カメラの使用が許可されていません。ブラウザーのサイト設定を確認してください。';
    case 'NotFoundError':
    case 'OverconstrainedError': return '選択した向きのカメラが見つかりません。カメラを切り替えてください。';
    case 'NotReadableError':
    case 'AbortError': return 'カメラを使用できません。カメラを使っている他のアプリを閉じてからお試しください。';
    default: return 'カメラの取得に失敗しました。もう一度お試しください。';
  }
}
const release = (stream) => stream?.getTracks().forEach((track) => track.stop());
const capturePreferences = { frameRate: { ideal: 30 }, width: { ideal: 1280 }, height: { ideal: 720 } };
const playbackTimeout = 8000;

export class Camera {
  #generation = 0;
  #stream;
  #cancelPlayback;
  #pending = false;
  #state = 'idle';

  constructor(video, acquire, notify) {
    this.video = video;
    this.acquire = acquire;
    this.notify = notify;
    this.lastError = '';
  }
  get state() { return this.#state; }
  get actualFacing() { return this.#stream?.getVideoTracks()[0]?.getSettings?.().facingMode || this.selectedFacing; }
  get pending() { return this.#pending; }
  #publish(state, message = '') {
    this.#state = state;
    this.notify(state, message);
  }
  #detach() {
    this.#cancelPlayback?.();
    release(this.#stream);
    this.#stream = undefined;
    this.selectedFacing = undefined;
    this.video.pause();
    this.video.srcObject = null;
  }
  async #play() {
    let timeout;
    try {
      await Promise.race([
        this.video.play(),
        new Promise((_, reject) => {
          this.#cancelPlayback = () => reject(new Error('Camera playback interrupted'));
          timeout = setTimeout(this.#cancelPlayback, playbackTimeout);
        })
      ]);
    } finally {
      clearTimeout(timeout);
      this.#cancelPlayback = undefined;
    }
  }
  stop(message = '') {
    ++this.#generation;
    this.#detach();
    this.#publish('idle', message);
  }
  fail(message, errorName) {
    ++this.#generation;
    this.lastError = `${errorName} · ${message}`;
    this.#detach();
    this.#publish('error', message);
  }
  async start(facing, { allowDefault = true } = {}) {
    if (this.#pending) return;
    this.#detach();
    const token = ++this.#generation;
    this.#pending = true;
    this.lastError = '';
    this.#publish('starting');
    let playing = false;
    try {
      const constraints = { audio: false, video: { ...capturePreferences, facingMode: { exact: facing } } };
      let stream;
      let selectedFacing = facing;
      try { stream = await this.acquire(constraints); }
      catch (error) {
        // 背面の指定に対応できない単一カメラ端末では既定の入力を使う。
        const unavailable = error?.name === 'OverconstrainedError' || error?.name === 'NotFoundError';
        if (!allowDefault || facing !== 'environment' || !unavailable || token !== this.#generation) throw error;
        selectedFacing = undefined;
        stream = await this.acquire({ audio: false, video: capturePreferences });
      }
      if (token !== this.#generation) { release(stream); return; }
      this.#stream = stream;
      this.selectedFacing = selectedFacing;
      for (const track of stream.getTracks()) {
        track.addEventListener('ended', () => {
          if (token === this.#generation) {
            this.lastError = 'カメラとの接続が切れました。';
            this.stop(this.lastError);
          }
        }, { once: true });
        if (track.readyState === 'ended') { this.stop('カメラとの接続が切れました。'); return; }
      }
      this.video.defaultMuted = true;
      this.video.muted = true;
      this.video.playsInline = true;
      this.video.autoplay = true;
      this.video.srcObject = stream;
      playing = true;
      await this.#play();
      if (token === this.#generation) this.#publish('active');
    } catch (error) {
      if (token === this.#generation) {
        this.fail(
          playing ? 'カメラ映像を再生できませんでした。もう一度お試しください。' : cameraError(error),
          error?.name || 'Error'
        );
      }
    } finally {
      this.#pending = false;
      this.notify(this.#state);
    }
  }
}
