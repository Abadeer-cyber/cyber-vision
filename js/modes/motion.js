import { createCanvas, grayscale } from '../utils/image-processing.js';

const columns = 80;

export function motionRegions(previous, current, width, height, sensitivity, minArea) {
  const histogram = new Uint32Array(511);
  for (let i = 0; i < current.length; i++) histogram[current[i] - previous[i] + 255]++;
  let median = 0;
  let samples = histogram[0];
  while (samples < current.length / 2) samples += histogram[++median];
  const offset = median - 255;
  const threshold = 8 + (100 - sensitivity) * 0.42;
  const mask = new Uint8Array(current.length);
  let changed = 0;
  for (let i = 0; i < mask.length; i++) {
    if (Math.abs(current[i] - previous[i] - offset) >= threshold) {
      mask[i] = 1;
      changed++;
    }
  }
  // 画面全体が変わったフレームはカメラ移動・場面転換として抑制する。
  if (changed > mask.length * 0.4) return [];
  const regions = [];
  const queue = new Int32Array(mask.length);
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    let length = 1;
    queue[0] = start;
    mask[start] = 0;
    let left = width, top = height, right = 0, bottom = 0;
    for (let i = 0; i < length; i++) {
      const index = queue[i];
      const x = index % width;
      const y = Math.floor(index / width);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
      const neighbors = [x > 0 ? index - 1 : -1, x + 1 < width ? index + 1 : -1, index - width, index + width];
      for (const neighbor of neighbors) {
        if (!mask[neighbor]) continue;
        mask[neighbor] = 0;
        queue[length++] = neighbor;
      }
    }
    if (length >= minArea) regions.push([left, top, right - left + 1, bottom - top + 1]);
  }
  return regions;
}

export default {
  id: 'motion', label: '動体検知', description: 'フレーム間の変化領域を表示します。領域数は物体数とは異なります。',
  create() {
    const sample = createCanvas();
    const sampler = sample.getContext('2d', { willReadFrequently: true });
    let previous, current, lastSourceTime;
    return {
      resize(width, height) {
        sample.width = columns;
        sample.height = Math.max(1, Math.min(160, Math.round(columns * height / width)));
        current = new Uint8Array(sample.width * sample.height);
        previous = undefined;
        lastSourceTime = undefined;
      },
      processFrame({ source, context, width, height, now }, settings) {
        context.drawImage(source, 0, 0);
        const { width: sw, height: sh } = sample;
        sampler.drawImage(source, 0, 0, sw, sh);
        grayscale(sampler.getImageData(0, 0, sw, sh).data, current);
        const regions = previous && now - lastSourceTime < 400 ?
          motionRegions(previous, current, sw, sh, settings.motionSensitivity, settings.motionArea) : [];
        [previous, current] = [current, previous ?? new Uint8Array(current.length)];
        lastSourceTime = now;
        context.strokeStyle = '#35efc9';
        context.fillStyle = '#35efc930';
        context.lineWidth = 2;
        for (const [x, y, w, h] of regions) {
          context.fillRect(x * width / sw, y * height / sh, w * width / sw, h * height / sh);
          context.strokeRect(x * width / sw, y * height / sh, w * width / sw, h * height / sh);
        }
        context.font = 'bold 16px system-ui';
        const label = `変化領域 ${regions.length}`;
        context.fillStyle = '#050e14';
        context.fillRect(0, 0, context.measureText(label).width + 20, 30);
        context.fillStyle = '#35efc9';
        context.fillText(label, 10, 21);
      },
      dispose() { sample.width = sample.height = 0; previous = current = undefined; }
    };
  }
};
