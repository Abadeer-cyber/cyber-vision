import assert from 'node:assert/strict';
import test from 'node:test';
import { motionRegions } from '../js/modes/motion.js';
import { cocoLabels } from '../js/core/coco-labels.js';

test('照明差を補正して領域を抽出し、最小面積未満の点を除外する', () => {
  const before = new Uint8Array(100).fill(30);
  const after = new Uint8Array(100).fill(50);
  for (const index of [22, 23, 32, 33, 77]) after[index] = 140;
  assert.deepEqual(motionRegions(before, after, 10, 10, 50, 4), [[2, 2, 2, 2]]);
  assert.deepEqual(motionRegions(before, after, 10, 10, 50, 5), []);
  assert.deepEqual(motionRegions(before, new Uint8Array(100).fill(80), 10, 10, 50, 4), []);
});

test('広域変化を抑制し、行末と次行の先頭を別領域として扱う', () => {
  const before = new Uint8Array(100).fill(90);
  const after = before.map((_, i) => i % 2 ? 0 : 180);
  assert.deepEqual(motionRegions(before, after, 10, 10, 50, 1), []);
  before.set([200, 200], 9);
  assert.deepEqual(motionRegions(new Uint8Array(100).fill(90), before, 10, 10, 50, 1),
    [[9, 0, 1, 1], [0, 1, 1, 1]]);
});

test('80クラスの日本語表示が重複なく存在する', () => {
  assert.equal(Object.keys(cocoLabels).length, 80);
  assert.equal(new Set(Object.values(cocoLabels)).size, 80);
  assert.ok(Object.values(cocoLabels).every(label => /[ぁ-んァ-ン一-龠]/u.test(label)));
});

test('認識枠を正規化し、未知のカテゴリと無効な枠を除く', async () => {
  const { decodeObjects } = await import('../js/core/object-results.js');
  const tensor = data => ({ data });
  assert.deepEqual(decodeObjects({
    'num_detections:0': tensor([3]),
    'detection_classes:0': tensor([17, 12, 1]),
    'detection_scores:0': tensor([0.9, 0.8, 0.7]),
    'detection_boxes:0': tensor([-1, .2, .8, 2, 0, 0, 1, 1, .8, .2, .1, .4])
  }), [{ label: 'cat', score: 0.9, box: [0, .2, .8, 1] }]);
});
