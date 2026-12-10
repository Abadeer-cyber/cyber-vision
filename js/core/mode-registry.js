import normal from '../modes/normal.js';
import edge from '../modes/edge.js';
import neon from '../modes/neon.js';
import night from '../modes/night.js';
import matrix from '../modes/matrix.js';
import motion from '../modes/motion.js';

import { objects, counts } from '../modes/objects.js';

import { depthModes } from '../modes/depth.js';

export const modes = new Map([normal, edge, neon, night, matrix, motion, objects, counts, ...depthModes].map((mode) => [mode.id, {
  capabilities: ['canvas2d'], ...mode
}]));
