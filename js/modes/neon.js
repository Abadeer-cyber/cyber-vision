import { createEdgeFilter } from '../utils/image-processing.js';
import { colors } from '../core/settings.js';

export default {
  id: 'neon', label: 'ネオン線画', description: '二次元の輪郭をネオン色で表示',
  create() {
    const filter = createEdgeFilter();
    return {
      resize: filter.resize,
      dispose: filter.dispose,
      processFrame(frame, settings) {
        const { context, source } = frame;
        const color = colors[settings.color];
        const edges = filter.render(frame, settings.sensitivity, color);
        if (settings.overlay) context.drawImage(source, 0, 0);
        context.save();
        if (settings.overlay) context.globalAlpha = settings.opacity / 100;
        if (settings.glow) {
          context.shadowColor = `rgb(${color.join(',')})`;
          context.shadowBlur = 5;
        }
        context.drawImage(edges, 0, 0);
        context.restore();
      }
    };
  }
};
