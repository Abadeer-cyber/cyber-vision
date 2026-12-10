import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDepth, smoothDepth, projectVertex, meshCells } from '../js/core/depth-geometry.js';

test('近いほど深度値が大きく、正面の座標は元画像と整合する', () => {
  const depth = normalizeDepth(Float32Array.from({length: 64}, (_, i) => i < 32 ? 1 : 8));
  assert.deepEqual([depth[0], depth[63]], [0,1]);
  const far = projectVertex(.25,.75,0,4/3,3,0);
  const near = projectVertex(.25,.75,1,4/3,3,0);
  assert.deepEqual(far,[.25,.75,4]);
  assert.deepEqual(near,[.25,.75,1]);
  assert.notEqual(projectVertex(.25,.75,0,4/3,3,.2)[0], projectVertex(.25,.75,1,4/3,3,.2)[0]);
});

test('平面・斜面を接続し、段差では手前と奥を接続しない', () => {
  for (const [depth, quads, expected] of [
    [[.5,.5,.5,.5],false,2], [[.2,.25,.3,.35],true,1], [[0,1,0,1],false,0],
    [[0,.01,.05,1],false,1], [[0,.01,.05,1],true,0]
  ]) {
    const faces = [];
    meshCells(2,2,depth,quads,(...vertices) => faces.push(vertices));
    assert.equal(faces.length,expected);
    assert.ok(faces.every(face => Math.max(...face.map(i=>depth[i])) - Math.min(...face.map(i=>depth[i])) <= .16));
  }
});

test('小さい揺らぎを平滑化し、場面転換を保持する', () => {
  const old = new Float32Array(24).fill(.2);
  assert.ok(Math.abs(smoothDepth(old,new Float32Array(24).fill(.25),.5)[0]-.225)<.001);
  assert.equal(smoothDepth(old,new Float32Array(24).fill(1),.8)[0],1);
});
