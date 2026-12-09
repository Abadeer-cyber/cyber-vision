import { createCanvas, luminance } from '../utils/image-processing.js';

const glyphs = ' .·:+*09#@';
export default {
  id: 'matrix', label: 'マトリックス', description: '輝度を文字と記号に変換',
  create() {
    const sample = createCanvas();
    const sampler = sample.getContext('2d', { willReadFrequently: true });
    return {
      processFrame({ source, context, width, height }, { density, fontSize }) {
        const columns = Math.max(1, Math.min(width, density));
        const rows = Math.max(1, Math.round(height / width * columns * 0.62));
        if (sample.width !== columns || sample.height !== rows) {
          sample.width = columns;
          sample.height = rows;
        }
        sampler.drawImage(source, 0, 0, columns, rows);
        const { data } = sampler.getImageData(0, 0, columns, rows);
        const cellWidth = width / columns;
        const cellHeight = height / rows;
        context.font = `${fontSize}px monospace`;
        context.textBaseline = 'middle';
        context.textAlign = 'center';
        context.fillStyle = '#47ef82';
        for (let y = 0; y < rows; y++) {
          for (let x = 0; x < columns; x++) {
            const i = (y * columns + x) * 4;
            const light = luminance(data[i], data[i + 1], data[i + 2]);
            const glyph = glyphs[Math.floor(light * glyphs.length / 256)];
            if (glyph !== ' ') context.fillText(glyph, (x + 0.5) * cellWidth, (y + 0.5) * cellHeight, cellWidth);
          }
        }
      },
      dispose() { sample.width = sample.height = 0; }
    };
  }
};
