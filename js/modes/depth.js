import { createCanvas, createEdgeFilter } from '../utils/image-processing.js';
import { normalizeDepth, smoothDepth, projectVertex, meshCells } from '../core/depth-geometry.js';
import { colors } from '../core/settings.js';

const mean = [.485, .456, .406];
const std = [.229, .224, .225];

function createScene(kind) {
  const sample = createCanvas(), map = createCanvas(), layer = createCanvas();
  const sampler = sample.getContext('2d', { willReadFrequently: true });
  const paint = map.getContext('2d');
  const layerContext = layer.getContext('2d');
  const edges = createEdgeFilter();
  let worker, pending, depth, dw, dh, oldMirror, imageWidth, imageHeight;
  let next = 0, requestedAt, lastUpdate, rate, latency, cost, error = false;
  let near = new Float32Array(0), vertices = new Float32Array(0);
  let cachedEdges, nextEdge = 0, edgeKey;
  let cachedDepth, cacheKey = '', geometry;
  function reset() {
    clearTimeout(pending);
    pending = undefined;
    worker?.terminate();
    worker = depth = cachedDepth = undefined;
    next = 0;
    lastUpdate = undefined;
    error = false;
  }
  function infer(frame) {
    const { source, width, height } = frame;
    const scale = 224 / Math.max(width, height);
    const w = Math.max(14, Math.round(width * scale / 14) * 14);
    const h = Math.max(14, Math.round(height * scale / 14) * 14);
    if (sample.width !== w || sample.height !== h) { sample.width = w; sample.height = h; }
    sampler.drawImage(source, 0, 0, w, h);
    const rgba = sampler.getImageData(0, 0, w, h).data;
    const rgb = new Float32Array(w * h * 3);
    for (let c = 0; c < 3; c++) {
      for (let i = 0; i < w * h; i++) rgb[c * w * h + i] = (rgba[i * 4 + c] / 255 - mean[c]) / std[c];
    }
    if (!worker) worker = new Worker(new URL('../core/object-worker.js', import.meta.url), { type: 'module' });
    const current = worker;
    const fail = () => {
      if (worker !== current) return;
      reset();
      error = true;
    };
    current.onerror = fail;
    current.onmessage = ({ data }) => {
      if (worker !== current || frame.signal.aborted) return;
      if (data.error) { fail(); return; }
      clearTimeout(pending);
      pending = undefined;
      const now = performance.now();
      const fresh = normalizeDepth(data.pixels);
      depth = smoothDepth(dw === data.width && dh === data.height ? depth : undefined, fresh, frame.settings.depthSmooth / 100);
      dw = data.width;
      dh = data.height;
      rate = lastUpdate == null ? null : 1000 / (now - lastUpdate);
      lastUpdate = now;
      latency = now - requestedAt;
      cost = data.cost;
      next = now + Math.max(65, data.cost * .5);
    };
    requestedAt = performance.now();
    pending = setTimeout(fail, 60000);
    current.postMessage({ kind: 'depth', rgb, width: w, height: h }, [rgb.buffer]);
  }

  function prepare(settings, width, height) {
    const key = [width, height, settings.meshDensity, settings.depthStrength, settings.sceneView, settings.scenePitch,
      settings.sceneOverlay > 0, settings.sceneBackground, settings.sceneMesh, settings.depthStyle, settings.pointSize, settings.sceneLine, settings.sceneColor, settings.sceneGlow, settings.sceneFade].join(':');
    if (cachedDepth === depth && key === cacheKey) return;
    cachedDepth = depth;
    cacheKey = key;
    if (kind === 'depth') {
      if (map.width !== dw || map.height !== dh) { map.width = dw; map.height = dh; }
      const image = paint.createImageData(dw, dh);
      for (let i = 0; i < depth.length; i++) {
        const d = Math.min(1, Math.max(0, .5 + (depth[i] - .5) * settings.depthStrength / 50));
        const level = Math.round(d * 255), offset = i * 4;
        const contour = Math.abs(d * 12 - Math.round(d * 12)) < .085;
        if (settings.depthStyle === 'gray') image.data.set([level, level, level, 255], offset);
        else if (settings.depthStyle === 'contour') image.data.set(contour ? [82,219,255,255] : [4,17,43,255], offset);
        else image.data.set([Math.max(0, 510 * d - 255), 230 * d, 100 + 155 * (1-d), 255], offset);
      }
      paint.putImageData(image, 0, 0);
      return;
    }
    const cols = Math.min(Math.max(24, Math.round(width / 8)), { low: 30, medium: 48, high: 72 }[settings.meshDensity]);
    const rows = Math.max(8, Math.min(112, Math.round(cols * height / width)));
    if (near.length !== cols * rows) {
      near = new Float32Array(cols * rows);
      vertices = new Float32Array(near.length * 3);
    }
    const aligned = settings.sceneOverlay > 0 || settings.sceneBackground === 'video';
    const yaw = aligned ? 0 : settings.sceneView * Math.PI / 180;
    const pitch = aligned ? 0 : settings.scenePitch * Math.PI / 180;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const u = x / (cols-1), v = y / (rows-1);
        const i = y * cols + x;
        near[i] = depth[Math.round(v * (dh-1)) * dw + Math.round(u * (dw-1))];
        const [px, py, z] = projectVertex(u, v, near[i], width / height, settings.depthStrength / 12, yaw, pitch);
        vertices.set([px * width, py * height, z], i * 3);
      }
    }
    geometry = Array.from({length: 5}, () => new Path2D());
    const bucket = d => geometry[Math.min(4, Math.floor(d * 5))];
    if (kind === 'points') {
      for (let i = 0; i < near.length; i++) {
        const size = settings.pointSize * (.55 + near[i] * .55);
        bucket(near[i]).rect(vertices[i*3], vertices[i*3+1], size, size);
      }
    } else {
      meshCells(cols, rows, near, settings.sceneMesh === 'quads', (...indices) => {
        const path = bucket(near[indices[0]]);
        indices.forEach((index, i) => {
          if (i) path.lineTo(vertices[index*3], vertices[index*3+1]);
          else path.moveTo(vertices[index*3], vertices[index*3+1]);
        });
        path.closePath();
        // 遠い三角面は、近い面より細かく分割する。
        if (indices.length === 3 && indices.every(index => near[index] < .35)) {
          indices.forEach((a, i) => {
            const b = indices[(i + 1) % 3];
            const method = i ? 'lineTo' : 'moveTo';
            path[method]((vertices[a*3]+vertices[b*3])/2, (vertices[a*3+1]+vertices[b*3+1])/2);
          });
          path.closePath();
        }
      });
    }
    if (layer.width !== width || layer.height !== height) { layer.width = width; layer.height = height; }
    layerContext.clearRect(0, 0, width, height);
    const color = colors[settings.sceneColor];
    layerContext.lineWidth = settings.sceneLine;
    layerContext.strokeStyle = layerContext.fillStyle = `rgb(${color.join(',')})`;
    layerContext.shadowColor = layerContext.strokeStyle;
    layerContext.shadowBlur = settings.sceneGlow / 9;
    geometry.forEach((path, i) => {
      layerContext.globalAlpha = 1 - (1 - i / 4) * settings.sceneFade / 100;
      if (kind === 'points') layerContext.fill(path); else layerContext.stroke(path);
    });
    layerContext.globalAlpha = 1;
  }

  return {
    resize(width, height) {
      if (imageWidth && Math.abs(imageWidth / imageHeight - width / height) > .02) reset();
      imageWidth = width; imageHeight = height;
      edges.resize(width, height);
      cachedEdges = undefined;
      cacheKey = '';
    },
    processFrame(frame, settings) {
      const { source, context, width, height, now, mirror } = frame;
      if (oldMirror !== mirror) { reset(); oldMirror = mirror; }
      if (!pending && !error && now >= next) {
        try { infer({ ...frame, settings }); } catch { reset(); error = true; }
      }
      if (depth) {
        prepare(settings, width, height);
        if (kind === 'depth') context.drawImage(map, 0, 0, width, height);
        else {
          context.fillStyle = settings.sceneBackground === 'black' ? '#000' : '#020c25';
          context.fillRect(0, 0, width, height);
          const overlay = settings.sceneBackground === 'video' ? 1 : settings.sceneOverlay / 100;
          if (overlay) {
            context.globalAlpha = overlay;
            context.drawImage(source, 0, 0);
          }
          context.globalAlpha = 1;
          context.drawImage(layer, 0, 0);
          if (kind === 'wire' && settings.sceneEdges) {
            const key = `${settings.sceneColor}:${settings.sensitivity}`;
            if (!cachedEdges || now >= nextEdge || edgeKey !== key) {
              cachedEdges = edges.render(frame, settings.sensitivity, colors[settings.sceneColor]);
              nextEdge = now + 100;
              edgeKey = key;
            }
            context.globalAlpha = settings.sceneEdges / 100;
            context.drawImage(cachedEdges, 0, 0, imageWidth, imageHeight);
          }
          context.globalAlpha = 1;
        }
      } else context.drawImage(source, 0, 0);
      const status = error ? '深度モデル失敗。別モードに切り替えて再試行' : depth
        ? `相対奥行き · 推論 ${(1000 / cost).toFixed(1)} FPS · ${cost.toFixed(0)} ms / 遅延 ${latency.toFixed(0)} ms · 深度 ${rate?.toFixed(1) ?? '—'} FPS`
        : '相対奥行きモデルを読み込み中';
      context.font = '12px system-ui';
      context.fillStyle = '#020c25';
      context.fillRect(0, 0, width, 23);
      context.fillStyle = '#8ae9ff';
      context.fillText(status, 6, 16, Math.max(1, width - 12));
    },
    dispose() { reset(); edges.dispose(); sample.width = map.width = layer.width = 0; }
  };
}

const description = 'AI の相対奥行きと近似カメラを用いる表示です。距離と寸法の実測値は表示しません。';
export const depthModes = [
  { id: 'depth', label: 'AI奥行き推定', description, create: () => createScene('depth') },
  { id: 'points', label: '三次元点群', description, create: () => createScene('points') },
  { id: 'wire', label: '三次元ワイヤーフレーム', description, create: () => createScene('wire') }
];
