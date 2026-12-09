import { cameraUnavailable, canShareFile } from './core/capabilities.js';
import { Camera } from './core/camera.js';
import { FrameLoop } from './core/frame-loop.js';
import { PerformanceMonitor } from './core/performance.js';
import { Renderer } from './core/renderer.js';
import { modes } from './core/mode-registry.js';
import { defaults, ranges, normalize, loadSettings, saveSettings } from './core/settings.js';
import { encodePng, photoName } from './core/export.js';

const byId = (id) => document.getElementById(id);
const video = byId('video');
const output = byId('output');
const toggle = byId('toggle');
const flip = byId('flip');
const capture = byId('capture');
const status = byId('status');
const message = byId('message');
const performanceOutput = byId('performance');
const canvasAvailable = Boolean(output.getContext('2d', { alpha: false }));
const unsupported = cameraUnavailable() || (canvasAvailable ? '' : 'このブラウザーは Canvas 2D に対応していません。');

let settings = loadSettings();
let facing = 'environment';
let selected = modes.get('normal');
let ready = false;
let exporting = false;
let photoGeneration = 0;
let lastDisplay = -Infinity;
let dimensions = '';
let notice = unsupported;

const performanceMonitor = new PerformanceMonitor();
const failRendering = () => camera.stop('映像の処理に失敗しました。もう一度カメラを開始してください。');
const renderer = new Renderer(output, (cost, width, height) => {
  ready = true;
  dimensions = `${width} × ${height}`;
  const now = performance.now();
  performanceMonitor.record(now, cost, performanceMonitor.limits(settings).fps, settings.speed === 'auto');
  if (now - lastDisplay >= 250) {
    updatePerformance();
    lastDisplay = now;
  }
  capture.disabled = exporting;
}, failRendering);
const loop = new FrameLoop(video, () => performanceMonitor.limits(settings).fps, () => {
  renderer.render(video, performanceMonitor.limits(settings).edge, settings.mirror && activeFacing === 'user');
}, failRendering);
let activeFacing;
const camera = new Camera(video, (constraints) => navigator.mediaDevices.getUserMedia(constraints), (state, detail) => {
  if (detail !== undefined) notice = detail;
  if (detail === undefined) { updateControls(); return; }
  if (state === 'active') {
    activeFacing = camera.actualFacing;
    renderer.activate(selected, settings);
    loop.start();
  } else {
    resetDisplay();
    loop.stop();
    if (canvasAvailable) renderer.stop();
    ++photoGeneration;
  }
  updateControls();
});

function updatePerformance() {
  performanceOutput.hidden = !settings.performance;
  if (!settings.performance) return;
  const fps = performanceMonitor.fps;
  const cost = performanceMonitor.cost;
  const parts = [];
  if (video.videoWidth && camera.state === 'active') parts.push(`入力 ${video.videoWidth} × ${video.videoHeight}`);
  if (dimensions) parts.push(`処理 ${dimensions}`);
  if (fps !== null) parts.push(`${fps.toFixed(1)} FPS`);
  if (cost !== null) parts.push(`${cost.toFixed(1)} ms/フレーム`);
  performanceOutput.textContent = parts.join(' · ') || '計測待ち';
}
function resetDisplay() {
  ready = false;
  dimensions = '';
  lastDisplay = -Infinity;
  performanceMonitor.reset();
  updatePerformance();
}
function updateControls() {
  const { state, pending, actualFacing } = camera;
  const running = state === 'active' || state === 'starting';
  status.dataset.state = unsupported ? 'error' : state;
  status.textContent = unsupported ? '利用不可' : {
    idle: pending ? '取得の終了待ち' : '待機中', starting: '起動中', active: '動作中', error: '確認が必要'
  }[state];
  toggle.textContent = running ? '■ カメラ停止' : '▶ カメラ開始';
  toggle.disabled = Boolean(unsupported || (pending && !running));
  flip.disabled = Boolean(unsupported || pending);
  capture.disabled = !ready || exporting;
  byId('placeholder').hidden = state === 'active';
  byId('placeholder').querySelector('h2').textContent = state === 'starting' ? 'カメラを起動しています' : 'カメラは停止中';
  byId('placeholder').querySelector('p').textContent = state === 'starting' ? 'カメラの使用を許可してください。' : '「カメラ開始」を押すと映像を表示します。';
  byId('camera-label').textContent = state === 'active' && !actualFacing ? '既定のカメラ' :
    (actualFacing || facing) === 'user' ? '前面カメラ' : '背面カメラ';
  message.hidden = !notice;
  message.textContent = notice;
}
toggle.addEventListener('click', () => {
  if (camera.state === 'active' || camera.state === 'starting') camera.stop();
  else if (!unsupported && !document.hidden) void camera.start(facing);
});
flip.addEventListener('click', () => {
  if (unsupported || camera.pending) return;
  const current = camera.state === 'active' ? activeFacing ?? facing : facing;
  facing = current === 'environment' ? 'user' : 'environment';
  if (camera.state === 'active' && !document.hidden) void camera.start(facing, { allowDefault: false });
  else { notice = ''; updateControls(); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) camera.stop(); });
window.addEventListener('pagehide', () => {
  camera.stop();
  clearPhoto(true);
});

const modeButtons = new Map();
function refreshMode() {
  byId('mode-note').textContent = selected.description;
  for (const [id, button] of modeButtons) button.setAttribute('aria-pressed', String(id === selected.id));
}
for (const mode of modes.values()) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = mode.label;
  button.addEventListener('click', () => {
    if (selected === mode) return;
    selected = mode;
    refreshMode();
    if (camera.state === 'active') {
      resetDisplay();
      renderer.activate(selected, settings);
      updateControls();
    }
  });
  byId('modes').append(button);
  modeButtons.set(mode.id, button);
}
refreshMode();

const settingsDialog = byId('settings-dialog');
const photoDialog = byId('photo-dialog');
byId('settings').addEventListener('click', () => settingsDialog.showModal());
for (const dialog of [settingsDialog, photoDialog]) {
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
}
const schema = [
  ['quality', '画質・処理長辺上限', { low: '低 · 480 px', standard: '標準 · 640 px', high: '高 · 960 px' }],
  ['speed', '処理速度', { auto: '自動', eco: '省電力', standard: '標準', fast: '高速' }],
  ['sensitivity', '輪郭感度'],
  ['brightness', '暗視風の明るさ'],
  ['contrast', '暗視風のコントラスト'],
  ['color', 'ネオン色', { green: '緑', cyan: '水色', blue: '青', red: '赤', white: '白', purple: '紫' }],
  ['overlay', '元の映像にネオン線を重ねる'],
  ['opacity', '重ね合わせ強度（%）'],
  ['glow', 'ネオンの発光'],
  ['density', 'マトリックスの文字密度'],
  ['fontSize', 'マトリックスの文字サイズ（px）'],
  ['mirror', '前面カメラを鏡像表示'],
  ['performance', '性能情報を表示']
];
const settingsInputs = new Map();
for (const [key, label, options] of schema) {
  const field = document.createElement('label');
  field.className = 'field';
  const caption = document.createElement('span');
  const input = document.createElement(options ? 'select' : 'input');
  if (options) {
    for (const [value, title] of Object.entries(options)) input.add(new Option(title, value));
  } else if (ranges[key]) {
    input.type = 'range';
    [input.min, input.max, input.step] = ranges[key];
  } else input.type = 'checkbox';
  input.id = `setting-${key}`;
  input.setAttribute('aria-label', label);
  input.addEventListener('input', () => {
    const value = options ? input.value : ranges[key] ? input.valueAsNumber : input.checked;
    applySettings({ ...settings, [key]: value }, key === 'performance');
  });
  field.append(caption, input);
  byId('fields').append(field);
  settingsInputs.set(key, { caption, label, input });
}
function refreshSettings() {
  for (const [key, { caption, label, input }] of settingsInputs) {
    const value = settings[key];
    caption.textContent = ranges[key] ? `${label} · ${value}` : label;
    if (input.type === 'checkbox') input.checked = value;
    else input.value = value;
  }
  updatePerformance();
}
function applySettings(value, displayOnly = false) {
  const previous = settings;
  settings = normalize(value);
  saveSettings(settings);
  if (!displayOnly && camera.state === 'active') {
    if (settings.quality !== previous.quality || settings.speed !== previous.speed) resetDisplay();
    ready = false;
    renderer.updateSettings(settings);
    updateControls();
  }
  refreshSettings();
}
byId('reset').addEventListener('click', () => applySettings(defaults));

let photoFile;
let photoUrl;
const share = byId('share');
const download = byId('download');
function clearPhoto(close = false) {
  if (close && photoDialog.open) photoDialog.close();
  if (photoUrl) URL.revokeObjectURL(photoUrl);
  photoFile = photoUrl = undefined;
  byId('photo').removeAttribute('src');
  download.removeAttribute('href');
  share.hidden = true;
  share.disabled = false;
  byId('share-status').textContent = '';
}
photoDialog.addEventListener('close', () => {
  if (!photoDialog.open) clearPhoto();
});
capture.addEventListener('click', async () => {
  if (!ready || exporting) return;
  exporting = true;
  capture.disabled = true;
  const generation = photoGeneration;
  const takenAt = new Date();
  const filename = photoName(takenAt, selected.id);
  try {
    const blob = await encodePng(output);
    if (generation !== photoGeneration) return;
    clearPhoto();
    photoUrl = URL.createObjectURL(blob);
    byId('photo').src = photoUrl;
    download.href = photoUrl;
    download.download = filename;
    // Blob のプレビューとダウンロードは File コンストラクターが使えない場合も提供する。
    if (typeof File === 'function') {
      try { photoFile = new File([blob], filename, { type: blob.type, lastModified: takenAt.getTime() }); }
      catch { /* 保存リンクを使用できます。 */ }
    }
    share.hidden = !photoFile || !canShareFile(photoFile);
    photoDialog.showModal();
  } catch {
    if (generation === photoGeneration) {
      clearPhoto();
      notice = 'PNG画像を作成できませんでした。もう一度撮影してください。';
      updateControls();
    }
  } finally {
    exporting = false;
    updateControls();
  }
});
share.addEventListener('click', async () => {
  const file = photoFile;
  if (!file || !canShareFile(file)) return;
  share.disabled = true;
  byId('share-status').textContent = '';
  try { await navigator.share({ files: [file] }); }
  catch (error) {
    if (photoFile === file && error.name !== 'AbortError') {
      byId('share-status').textContent = '共有を開けませんでした。PNG保存または画像の長押しをお試しください。';
    }
  } finally {
    if (photoFile === file) share.disabled = false;
  }
});
updateControls();
refreshSettings();
