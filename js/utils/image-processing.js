export function luminance(r, g, b) {
  return (77 * r + 150 * g + 29 * b) >> 8;
}
export function grayscale(rgba, gray) {
  for (let i = 0; i < gray.length; i++) {
    const offset = i * 4;
    gray[i] = luminance(rgba[offset], rgba[offset + 1], rgba[offset + 2]);
  }
}
export function sobel(gray, width, height, sensitivity, edges) {
  // 参照範囲が画像外に出る一周の画素は常に黒。
  edges.fill(0);
  const threshold = 16 + (100 - sensitivity) * 3.6;
  const thresholdSquared = threshold ** 2;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const north = i - width;
      const south = i + width;
      const gx = gray[north + 1] + 2 * gray[i + 1] + gray[south + 1]
        - gray[north - 1] - 2 * gray[i - 1] - gray[south - 1];
      const gy = gray[south - 1] + 2 * gray[south] + gray[south + 1]
        - gray[north - 1] - 2 * gray[north] - gray[north + 1];
      const squared = gx * gx + gy * gy;
      if (squared >= thresholdSquared) edges[i] = Math.min(255, 64 + (Math.sqrt(squared) - threshold) * 0.55);
    }
  }
}

export function createCanvas() {
  return document.createElement('canvas');
}
export function createEdgeFilter() {
  const canvas = createCanvas();
  const context = canvas.getContext('2d');
  let gray, edges, result;
  return {
    resize(width, height) {
      canvas.width = width;
      canvas.height = height;
      gray = new Uint8Array(width * height);
      edges = new Uint8Array(width * height);
      result = context.createImageData(width, height);
    },
    render(frame, sensitivity, color) {
      const { width, height, data } = frame.pixels();
      grayscale(data, gray);
      sobel(gray, width, height, sensitivity, edges);
      const output = result.data;
      for (let i = 0; i < edges.length; i++) {
        const offset = i * 4;
        output[offset] = color[0];
        output[offset + 1] = color[1];
        output[offset + 2] = color[2];
        output[offset + 3] = edges[i];
      }
      context.putImageData(result, 0, 0);
      return canvas;
    },
    dispose() { canvas.width = canvas.height = 0; gray = edges = result = undefined; }
  };
}
