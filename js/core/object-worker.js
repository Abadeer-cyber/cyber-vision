import { decodeObjects } from './object-results.js';

const assets = new URL('../../assets/ai/', import.meta.url);
let model;

async function load() {
  const ort = await import(new URL('ort.wasm.min.mjs', assets).href);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = assets.href;
  const session = await ort.InferenceSession.create(new URL('ssd_mobilenet_v1_12.onnx', assets).href,
    { executionProviders: ['wasm'] });
  return { ort, session };
}

self.onmessage = async ({ data: { rgb, width, height } }) => {
  let input;
  let outputs;
  try {
    model ??= await load();
    const { ort, session } = model;
    const started = performance.now();
    input = new ort.Tensor('uint8', rgb, [1, height, width, 3]);
    outputs = await session.run({ [session.inputNames[0]]: input });
    self.postMessage({ results: decodeObjects(outputs), cost: performance.now() - started });
  } catch {
    self.postMessage({ error: true });
  } finally {
    input?.dispose();
    Object.values(outputs ?? {}).forEach(tensor => tensor.dispose());
  }
};
