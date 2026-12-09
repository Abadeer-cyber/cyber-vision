import { luminance } from '../utils/image-processing.js';

export function nightTone(luma, brightness, contrast) {
  const amplified = Math.min(1, 1 - (1 - luma) ** (1.35 * brightness));
  const adjusted = (amplified - 0.5) * contrast + 0.5;
  // 極端な値に緩やかな肩を作り、黒と白の両端に余裕を残す。
  const soft = adjusted < 0.12 ? 0.12 * Math.exp((adjusted - 0.12) / 0.12)
    : adjusted > 0.88 ? 1 - 0.12 * Math.exp((0.88 - adjusted) / 0.12) : adjusted;
  return Math.max(0, Math.min(255, Math.round(4 + soft * 246)));
}
export default {
  id: 'night', label: '暗視風', description: '緑色の映像加工です。赤外線暗視機能はありません。',
  create() {
    let table, output;
    return {
      resize() { output = undefined; },
      updateSettings({ brightness, contrast }) {
        table = Uint8Array.from({ length: 256 }, (_, i) => nightTone(i / 255, brightness, contrast));
      },
      processFrame(frame) {
        const { width, height, data } = frame.pixels();
        output ??= frame.context.createImageData(width, height);
        const result = output.data;
        for (let i = 0; i < data.length; i += 4) {
          const tone = table[luminance(data[i], data[i + 1], data[i + 2])];
          result[i] = tone * 0.24;
          result[i + 1] = tone;
          result[i + 2] = tone * 0.39;
          result[i + 3] = 255;
        }
        frame.context.putImageData(output, 0, 0);
      },
      dispose() { output = table = undefined; }
    };
  }
};
