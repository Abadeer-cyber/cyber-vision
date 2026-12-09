export default {
  id: 'normal', label: '通常', description: 'カメラの映像をそのまま表示',
  create: () => ({ processFrame: ({ source, context }) => context.drawImage(source, 0, 0) })
};
