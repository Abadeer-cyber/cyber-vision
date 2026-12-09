import { createEdgeFilter } from '../utils/image-processing.js';

export default {
  id: 'edge', label: '輪郭線', description: 'Sobelフィルターで白い輪郭を抽出',
  create() {
    const filter = createEdgeFilter();
    return {
      resize: filter.resize,
      dispose: filter.dispose,
      processFrame(frame, settings) {
        frame.context.drawImage(filter.render(frame, settings.sensitivity, [255, 255, 255]), 0, 0);
      }
    };
  }
};
