import normal from '../modes/normal.js';
import edge from '../modes/edge.js';
import neon from '../modes/neon.js';
import night from '../modes/night.js';
import matrix from '../modes/matrix.js';

export const modes = new Map([normal, edge, neon, night, matrix].map((mode) => [mode.id, {
  capabilities: ['canvas2d'], ...mode
}]));
