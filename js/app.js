import { cocoLabels } from './core/coco-labels.js';
import { cameraUnavailable, canShareFile } from './core/capabilities.js';
import { Camera } from './core/camera.js';
import { FrameLoop, videoHasFrame } from './core/frame-loop.js';
import { PerformanceMonitor } from './core/performance.js';
import { Renderer, snapshotVideo } from './core/renderer.js';
import { modes } from './core/mode-registry.js';
import { defaults, qualities, ranges, normalize, loadSettings, saveSettings } from './core/settings.js';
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
const diagnostics = byId('diagnostics');
const view = video.closest('.view');
const stallTimeout = 4000;
const canvasAvailable = Boolean(output.getContext('2d', { alpha: false }));
const unsupported = cameraUnavailable() || (canvasAvailable ? '' : 'このブラウザーは Canvas 2D に対応していません。');

let settings = loadSettings();
let facing = 'environment';
let selected = modes.get('normal');
let ready = false;
let exporting = false;
let photoGeneration = 0;
let dimensions = '';
let notice = unsupported;
let heartbeat;
let draws = 0;
let lastDrawAt = null;
let modeStartedAt;
const isProcessed = () => selected.id !== 'normal';
const isMirrored = () => settings.mirror && activeFacing === 'user';

const performanceMonitor = new PerformanceMonitor();
const failRendering = (error) => camera.fail(
  '映像の処理に失敗しました。「カメラ再開」を押してください。', error?.name || 'Error'
);
const renderer = new Renderer(output, (cost, width, height) => {
  ready = true;
  dimensions = `${width} × ${height}`;
  lastDrawAt = performance.now();
  draws++;
  performanceMonitor.record(lastDrawAt, cost, performanceMonitor.limits(settings).fps, settings.speed === 'auto');
  capture.disabled = exporting;
}, failRendering);
const loop = new FrameLoop(video, () => isProcessed() ? performanceMonitor.limits(settings).fps : 0, () => {
  renderer.render(video, performanceMonitor.limits(settings).edge, isMirrored());
}, failRendering);
let activeFacing;
const camera = new Camera(video, (constraints) => navigator.mediaDevices.getUserMedia(constraints), (state, detail) => {
  if (detail !== undefined) notice = detail;
  if (detail === undefined) { updateControls(); return; }
  if (state === 'active') {
    activeFacing = camera.actualFacing;
    draws = 0;
    lastDrawAt = null;
    activateView();
    loop.start();
    heartbeat = setInterval(checkVideo, 250);
    checkVideo();
  } else {
    clearInterval(heartbeat);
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
  const fps = displayedFps();
  const cost = isProcessed() ? performanceMonitor.cost : null;
  const parts = [];
  if (video.videoWidth && camera.state === 'active') parts.push(`入力 ${video.videoWidth} × ${video.videoHeight}`);
  if (dimensions) parts.push(`処理 ${dimensions}`);
  if (fps !== null) parts.push(`${fps.toFixed(1)} FPS`);
  if (cost !== null) parts.push(`${cost.toFixed(1)} ms/フレーム`);
  performanceOutput.textContent = parts.join(' · ') || '計測待ち';
}
function displayedFps(now = performance.now()) {
  if (camera.state !== 'active') return null;
  return isProcessed() ? performanceMonitor.rate.value(now) : loop.stats?.sourceRate.value(now) ?? null;
}
function updateDiagnostics(now = performance.now()) {
  if (!diagnostics.open) return;
  const stats = loop.stats;
  const method = stats?.method === 'video' ? '動画フレーム通知' : '描画フレーム通知（rAF）';
  const age = (at) => at == null ? '未計測' : `${(Math.max(0, now - at) / 1000).toFixed(1)} 秒`;
  const fps = displayedFps(now);
  const time = camera.state === 'active' ? video.currentTime : stats?.time;
  const values = {
    camera: status.textContent,
    video: !video.srcObject ? '停止中' : video.ended ? '終了' :
      video.paused ? '一時停止' : videoHasFrame(video) ? '再生中' : 'フレーム待ち',
    time: Number.isFinite(time) ? `${time.toFixed(2)} 秒` : '未計測',
    notifications: stats?.notifications ?? 0,
    draws,
    'source-age': age(stats?.updatedAt),
    'draw-age': age(lastDrawAt),
    method: !stats ? '未開始' : isProcessed() ? `Canvas · ${method}` : `video 直接表示 · 監視は${method}`,
    fps: fps == null ? '未計測' : `${fps.toFixed(1)} FPS`,
    error: camera.lastError || notice || 'なし'
  };
  for (const [key, value] of Object.entries(values)) byId(`diag-${key}`).textContent = value;
}
function checkVideo() {
  const now = performance.now();
  const stats = loop.stats;
  if (now - (stats.updatedAt ?? stats.startedAt) >= stallTimeout) {
    camera.fail('元のカメラ映像の更新を確認できません。「カメラ再開」を押してください。', '入力更新タイムアウト');
    return;
  }
  if (isProcessed() && now - Math.max(lastDrawAt ?? 0, modeStartedAt) >= stallTimeout) {
    camera.fail('加工映像の描画が止まりました。「カメラ再開」を押してください。', '加工描画タイムアウト');
    return;
  }
  if (!isProcessed()) {
    ready = videoHasFrame(video) && !video.paused;
    capture.disabled = !ready || exporting;
  }
  updatePerformance();
  updateDiagnostics(now);
}
function resetDisplay() {
  ready = false;
  dimensions = '';
  performanceMonitor.reset();
  updatePerformance();
}
function activateView() {
  resetDisplay();
  modeStartedAt = performance.now();
  view.toggleAttribute('data-processed', isProcessed());
  output.hidden = !isProcessed();
  video.classList.toggle('mirrored', isMirrored());
  if (isProcessed()) renderer.activate(selected, settings);
  else {
    renderer.stop();
    ready = videoHasFrame(video) && !video.paused;
  }
}
function updateControls() {
  const { state, pending, actualFacing } = camera;
  const running = state === 'active' || state === 'starting';
  status.dataset.state = unsupported ? 'error' : state;
  status.textContent = unsupported ? '利用不可' : {
    idle: pending ? '取得の終了待ち' : '待機中', starting: '起動中', active: '動作中', error: '確認が必要'
  }[state];
  toggle.textContent = running ? '■ カメラ停止' : state === 'error' ? '▶ カメラ再開' : '▶ カメラ開始';
  toggle.disabled = Boolean(unsupported || (pending && !running));
  flip.disabled = Boolean(unsupported || pending);
  capture.disabled = !ready || exporting;
  byId('placeholder').hidden = state === 'active';
  byId('placeholder').querySelector('h2').textContent = state === 'starting' ? 'カメラを起動しています' : 'カメラは停止中';
  byId('placeholder').querySelector('p').textContent = {
    starting: 'カメラの使用を許可してください。',
    error: '「カメラ再開」を押すともう一度接続します。'
  }[state] || '「カメラ開始」を押すと映像を表示します。';
  byId('camera-label').textContent = state === 'active' && !actualFacing ? '既定のカメラ' :
    (actualFacing || facing) === 'user' ? '前面カメラ' : '背面カメラ';
  message.hidden = !notice;
  message.textContent = notice;
  updateDiagnostics();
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
    if (camera.state === 'active') activateView();
    updateControls();
  });
  byId('modes').append(button);
  modeButtons.set(mode.id, button);
}
refreshMode();

const settingsDialog = byId('settings-dialog');
const photoDialog = byId('photo-dialog');
byId('settings').addEventListener('click', () => {
  settingsDialog.showModal();
  updateDiagnostics();
});
diagnostics.addEventListener('toggle', () => updateDiagnostics());
for (const dialog of [settingsDialog, photoDialog]) {
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
}
const schema = [
  ['quality', '画質・処理長辺上限', { low: '低 · 480 px', standard: '標準 · 640 px', high: '高 · 960 px' }],
  ['speed', '処理速度', { auto: '自動', eco: '省電力', standard: '標準', fast: '高速' }],
  ['sensitivity', '輪郭感度'],
  ['depthStyle', '奥行き表示', {color:'カラー', gray:'グレースケール', contour:'等深度線'}],
  ['meshDensity', '三次元表示の密度', {low:'低',medium:'中',high:'高'}],
  ['sceneMesh', 'メッシュ形状', {triangles:'三角形',quads:'四角形'}],
  ['sceneBackground', '三次元表示の背景', {navy:'濃紺',black:'黒',video:'元映像'}],
  ['sceneColor', '三次元表示の色', {blue:'青',cyan:'水色',green:'緑',red:'赤',white:'白',purple:'紫'}],
  ['depthStrength', '奥行き強調（%）'],
  ['depthSmooth', '時間方向の平滑化（%）'],
  ['sceneGlow', '発光強度（%）'],
  ['sceneEdges', '輪郭線強度（%）'],
  ['sceneOverlay', '元映像の重ね合わせ・背景透過（%）'],
  ['sceneFade', '遠距離フェード（%）'],
  ['sceneLine', 'メッシュ線の太さ'],
  ['sceneView', '視点の左右回転（度）'],
  ['scenePitch', '視点の上下回転（度）'],
  ['pointSize', '点群の点のサイズ'],
  ['motionSensitivity', '動体検知の感度'],
  ['aiThreshold', 'AI 認識感度（最低信頼度 %）'],
  ['aiKind', 'AI 認識対象', { all: 'すべて', ...cocoLabels }],
  ['aiBoxes', 'AI 検出枠を表示'],
  ['aiText', 'AI 検出ラベルを表示'],
  ['aiNeon', 'AI にネオン線を重ねる'],
  ['motionArea', '動体検知の最小面積（解析画素）'],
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
    video.classList.toggle('mirrored', isMirrored());
    if (isProcessed()) {
      ready = false;
      renderer.updateSettings(settings);
    } else ready = videoHasFrame(video) && !video.paused;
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
  let snapshot;
  try {
    if (!isProcessed()) snapshot = snapshotVideo(video, qualities[settings.quality], isMirrored());
    const blob = await encodePng(snapshot ?? output);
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
    if (snapshot) snapshot.width = snapshot.height = 0;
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
