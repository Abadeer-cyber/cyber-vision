import { cocoById } from './coco-labels.js';

export function decodeObjects(outputs) {
  const tensor = name => outputs[name] ?? outputs[name + ':0'];
  const detection_boxes = tensor('detection_boxes');
  const detection_classes = tensor('detection_classes');
  const detection_scores = tensor('detection_scores');
  const num_detections = tensor('num_detections');
  const count = Math.min(Number(num_detections.data[0]), detection_scores.data.length);
  const detections = [];
  for (let i = 0; i < count; i++) {
    const label = cocoById.get(Number(detection_classes.data[i]));
    const score = detection_scores.data[i];
    const box = Array.from(detection_boxes.data.slice(i * 4, i * 4 + 4),
      value => Math.max(0, Math.min(1, value)));
    if (label && Number.isFinite(score) && box.length === 4 && box[2] > box[0] && box[3] > box[1]) {
      detections.push({ label, score, box });
    }
  }
  return detections;
}
