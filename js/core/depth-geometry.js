export function normalizeDepth(values) {
  const samples = Array.from(values.filter((v, i) => i % 16 === 0 && Number.isFinite(v))).sort((a,b) => a-b);
  const min = samples[Math.floor(samples.length * .02)] ?? 0;
  const max = samples[Math.floor(samples.length * .98)] ?? min;
  return Float32Array.from(values, value => Number.isFinite(value) && max > min
    ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0);
}

export function smoothDepth(previous, current, weight) {
  if (previous?.length !== current.length) return current;
  let change = 0;
  for (let i = 0; i < current.length; i += 8) change += Math.abs(current[i] - previous[i]);
  if (change / Math.ceil(current.length / 8) > .16) return current;
  for (let i = 0; i < current.length; i++) {
    if (Math.abs(current[i] - previous[i]) < .18) current[i] += (previous[i] - current[i]) * weight;
  }
  return current;
}

export function unprojectVertex(u, v, depth, aspect, strength) {
  const z = 1 + (1 - depth) * strength;
  return [(u - .5) * z * aspect, (v - .5) * z, z];
}

export function projectVertex(u, v, depth, aspect, strength, yaw, pitch = 0) {
  const [x, y, z] = unprojectVertex(u, v, depth, aspect, strength);
  const pivot = 1 + strength / 2;
  const horizontal = x * Math.cos(yaw) + (z - pivot) * Math.sin(yaw);
  const rotated = (z - pivot) * Math.cos(yaw) - x * Math.sin(yaw);
  const vertical = y * Math.cos(pitch) - rotated * Math.sin(pitch);
  const distance = Math.max(.25, pivot + rotated * Math.cos(pitch) + y * Math.sin(pitch));
  return [.5 + horizontal / distance / aspect, .5 + vertical / distance, z];
}

export function meshCells(cols, rows, near, quads, emit) {
  const valid = (a, b) => Math.abs(near[a] - near[b]) <= .16;
  const triangle = (a, b, c) => {
    if (valid(a,b) && valid(b,c) && valid(a,c)) emit(a,b,c);
  };
  for (let y = 0; y < rows - 1; y++) {
    for (let x = 0; x < cols - 1; x++) {
      const a = y * cols + x;
      const b = a + 1, c = a + cols, d = c + 1;
      if (quads) {
        if (valid(a,b) && valid(b,d) && valid(d,c) && valid(c,a) && valid(a,d) && valid(b,c)) emit(a,b,d,c);
      } else if (Math.abs(near[a]-near[d]) <= Math.abs(near[b]-near[c])) {
        triangle(a,b,d); triangle(a,d,c);
      } else {
        triangle(a,b,c); triangle(b,d,c);
      }
    }
  }
}
