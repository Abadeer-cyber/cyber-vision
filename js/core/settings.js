import { cocoLabels } from './coco-labels.js';

export const colors = { green: [53, 255, 124], cyan: [54, 235, 255], blue: [61, 136, 255], red: [255, 72, 95], white: [255, 255, 255], purple: [197, 106, 255] };
export const qualities = { low: 480, standard: 640, high: 960 };
export const speeds = { auto: 20, eco: 10, standard: 20, fast: 30 };
export const defaults = Object.freeze({
  quality: 'standard', sensitivity: 50, brightness: 1, contrast: 1, opacity: 100,
  color: 'cyan', speed: 'auto', density: 60, fontSize: 12, mirror: true,
  performance: false, motionSensitivity: 50, motionArea: 12, aiThreshold: 50, aiKind: 'all', aiBoxes: true, aiText: true, aiNeon: false, overlay: false, glow: true
});
export const ranges = {
  sensitivity: [0, 100, 1], brightness: [0.5, 3, 0.1], contrast: [0.5, 2, 0.1],
  opacity: [0, 100, 1], density: [20, 120, 1], fontSize: [6, 24, 1], motionSensitivity: [0, 100, 1], motionArea: [4, 160, 1], aiThreshold: [15, 95, 1]
};
export const storageKey = 'cyber-vision.settings.v1';
const choices = { quality: qualities, color: colors, speed: speeds, aiKind: { all: true, ...cocoLabels } };
export function normalize(value) {
  const result = { ...defaults };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  for (const key of Object.keys(defaults)) {
    const item = value[key];
    if (ranges[key]) {
      const [min, max, step] = ranges[key];
      if (typeof item === 'number' && Number.isFinite(item) && item >= min && item <= max) {
        result[key] = Number((min + Math.round((item - min) / step) * step).toFixed(2));
      }
    } else if (choices[key]) {
      if (typeof item === 'string' && Object.hasOwn(choices[key], item)) result[key] = item;
    } else if (typeof item === 'boolean') result[key] = item;
  }
  return result;
}
export function loadSettings() {
  try { return normalize(JSON.parse(localStorage.getItem(storageKey))); }
  catch { return { ...defaults }; }
}
export function saveSettings(settings) {
  try { localStorage.setItem(storageKey, JSON.stringify(normalize(settings))); }
  catch { /* 設定は現在のページ内で引き続き使用できます。 */ }
}
