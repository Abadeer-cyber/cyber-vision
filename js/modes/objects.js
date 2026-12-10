import { cocoLabels } from '../core/coco-labels.js';
import { createCanvas, createEdgeFilter } from '../utils/image-processing.js';

let running = false;
let worker;
let users = 0;
let cancelWork;

function releaseModel() {
  if (users || !worker) return;
  worker.terminate();
  worker = undefined;
  cancelWork?.();
}

function infer(rgb, width, height) {
  worker ??= new Worker(new URL('../core/object-worker.js', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      worker?.terminate();
      worker = undefined;
      finish(reject, new Error('Inference timeout'));
    }, 20000);
    function finish(complete, value) {
      clearTimeout(timeout);
      cancelWork = undefined;
      complete(value);
    }
    cancelWork = () => finish(reject, new Error('Inference canceled'));
    worker.onmessage = ({ data }) => data.error ? finish(reject, new Error('Inference failed')) : finish(resolve, data);
    worker.onerror = () => {
      worker?.terminate();
      worker = undefined;
      finish(reject, new Error('Worker failed'));
    };
    try { worker.postMessage({ rgb, width, height }, [rgb.buffer]); }
    catch (error) { finish(reject, error); }
  });
}

function overlap(a, b) {
  const intersection = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  return intersection / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - intersection);
}

function createDetector(countMode) {
  const sample = createCanvas();
  const sampler = sample.getContext('2d', { willReadFrequently: true });
  const edges = createEdgeFilter();
  let results = [];
  let resultAt = -Infinity;
  let nextRun = 0;
  let status = 'モデルの読み込み待ち';
  let revision = 0;
  let mirrored;
  users++;

  async function detect(source, signal, epoch) {
    running = true;
    const start = performance.now();
    try {
      status = worker ? '解析中' : 'モデル読み込み中';
      const width = Math.max(1, Math.round(source.width * 300 / Math.max(source.width, source.height)));
      const height = Math.max(1, Math.round(source.height * 300 / Math.max(source.width, source.height)));
      if (sample.width !== width || sample.height !== height) {
        sample.width = width;
        sample.height = height;
      }
      sampler.drawImage(source, 0, 0, width, height);
      const { data } = sampler.getImageData(0, 0, width, height);
      const rgb = new Uint8Array(width * height * 3);
      for (let i = 0, j = 0; i < data.length; i += 4) {
        rgb[j++] = data[i];
        rgb[j++] = data[i + 1];
        rgb[j++] = data[i + 2];
      }
      const { results: detected, cost } = await infer(rgb, width, height);
      if (signal.aborted || epoch !== revision) return;
      const now = performance.now();
      const interval = now - resultAt;
      const prior = now - resultAt < 1000 ? results : [];
      const claimed = new Set();
      results = detected.map(item => {
        const match = prior.find(old => !claimed.has(old) && old.label === item.label && overlap(old.box, item.box) > 0.4);
        if (!match) return item;
        claimed.add(match);
        return { ...item, box: item.box.map((edge, i) => 0.65 * edge + 0.35 * match.box[i]) };
      });
      resultAt = now;
      const cycle = now - start;
      nextRun = now + Math.max(30, 200 - cycle, cost * 0.6);
      const rate = Number.isFinite(interval) && interval > 0 ? ` / ${(1000 / interval).toFixed(1)} FPS` : '';
      status = `推論 ${Math.round(cost)} ms${rate}`;
    } catch {
      if (!signal.aborted && epoch === revision) {
        status = 'AI 読み込み・推論失敗。別モードへ切り替えてから再試行してください。';
        nextRun = Infinity;
      }
    } finally {
      running = false;
      releaseModel();
    }
  }

  return {
    resize(width, height) {
      revision++;
      resultAt = -Infinity;
      edges.resize(width, height);
    },
    processFrame(frame, settings) {
      const { source, context, width, height, now, signal, mirror } = frame;
      if (mirrored !== mirror) {
        mirrored = mirror;
        revision++;
        resultAt = -Infinity;
      }
      if (!running && now >= nextRun) void detect(source, signal, revision);
      context.drawImage(source, 0, 0);
      if (settings.aiNeon) {
        context.globalAlpha = 0.7;
        context.drawImage(edges.render(frame, settings.sensitivity, [53, 239, 201]), 0, 0);
        context.globalAlpha = 1;
      }
      context.font = '14px system-ui';
      context.lineWidth = 2;
      const visible = now - resultAt < 1200 ? results.filter(item =>
        item.score >= settings.aiThreshold / 100 &&
        (settings.aiKind === 'all' || item.label === settings.aiKind)) : [];
      const counts = new Map();
      for (const { label, score, box: [top, left, bottom, right] } of visible) {
        counts.set(label, (counts.get(label) ?? 0) + 1);
        const x = left * width;
        const y = top * height;
        context.strokeStyle = '#35efc9';
        if (settings.aiBoxes) context.strokeRect(x, y, (right - left) * width, (bottom - top) * height);
        if (settings.aiText) write(context, `${cocoLabels[label]} ${Math.round(score * 100)}%`, x, Math.max(18, y));
      }
      write(context, `検出 ${visible.length} 件 · ${status}`, 0, 19);
      if (countMode) Array.from(counts).slice(0, Math.max(0, Math.floor((height - 28) / 20)))
        .forEach(([label, count], i) => write(context, `${cocoLabels[label]} ${count} 件`, 0, 39 + i * 20));
    },
    dispose() {
      users--;
      revision++;
      sample.width = sample.height = 0;
      edges.dispose();
      releaseModel();
    }
  };
}

function write(context, text, x, y) {
  const width = context.measureText(text).width + 10;
  context.fillStyle = '#050e14';
  context.fillRect(x, y - 16, width, 20);
  context.fillStyle = '#35efc9';
  context.fillText(text, x + 5, y);
}

const description = 'COCO の80分類を端末内で推定します。個人の氏名は識別しません。表示数は推定した検出件数です。';
export const objects = { id: 'objects', label: 'AI物体認識', description, create: () => createDetector(false) };
export const counts = { id: 'counts', label: 'AI物体カウント', description, create: () => createDetector(true) };
