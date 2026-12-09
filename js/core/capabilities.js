export function cameraUnavailable(secure = globalThis.isSecureContext, media = globalThis.navigator?.mediaDevices) {
  if (!secure) return 'カメラを使用するには HTTPS で開いてください。';
  if (!media?.getUserMedia) return 'このブラウザーはカメラ取得に対応していません。';
  return '';
}
export function canShareFile(file, device = globalThis.navigator) {
  try { return Boolean(device?.share && device.canShare?.({ files: [file] })); }
  catch { return false; }
}
