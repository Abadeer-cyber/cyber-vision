"""検証専用。Python Playwright とローカルの Chromium が必要。"""
import argparse
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import os
import re
import statistics
from threading import Thread
from time import monotonic

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class ProjectHandler(SimpleHTTPRequestHandler):
    """Pages のプロジェクトURLを模擬し、実行時アセットだけを配信する。"""
    def send_head(self):
        path = self.path.split("?", 1)[0]
        if path == "/cyber-vision/":
            self.path = "/index.html"
        elif re.fullmatch(
            r"/cyber-vision/(manifest\.webmanifest|assets/ai/[\w.-]+\.(?:mjs|wasm|onnx)|assets/icons/[\w-]+\.svg|css/[\w-]+\.css|js(?:/[\w-]+)?/[\w-]+\.js)",
            path,
        ):
            self.path = path.removeprefix("/cyber-vision")
        else:
            self.send_error(404)
            return None
        return super().send_head()

    def log_message(self, *_args):
        pass


INIT = """
const acquire = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
window.streams = [];
window.requests = [];
window.cameraCase = '';
Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async (constraints) => {
  window.requests.push(constraints);
  if (window.cameraCase === 'deny') throw new DOMException('', 'NotAllowedError');
  const requestedFacing = constraints.video.facingMode?.exact;
  if (window.cameraCase === 'no-back' && requestedFacing === 'environment') {
    throw new DOMException('', 'OverconstrainedError');
  }
  const stream = await acquire({audio:false, video:{ width:640, height:480, frameRate:30 }});
  const [track] = stream.getVideoTracks();
  const original = track.getSettings.bind(track);
  track.getSettings = () => ({ ...original(), facingMode: requestedFacing ?? 'user' });
  window.streams.push(stream);
  if (window.cameraCase === 'delay') await new Promise(resolve => { window.finishAcquire = resolve; });
  return stream;
}});
window.setBackground = (hidden) => {
  Object.defineProperty(document, 'hidden', {configurable:true, value:hidden});
  document.dispatchEvent(new Event('visibilitychange'));
};
Object.defineProperty(navigator, 'canShare', {configurable:true, value: () => false});
"""

MOVING_INPUT = """
window.streams = [];
window.inputs = { notification: 'live', fixedClock: false, frozen: false, acquisitions: 0 };
const prototype = HTMLVideoElement.prototype;
const nativeRequest = prototype.requestVideoFrameCallback;
const currentTime = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
const nativeQuality = prototype.getVideoPlaybackQuality;
Object.defineProperty(prototype, 'currentTime', {
  configurable: true,
  get() { return inputs.fixedClock ? 0 : currentTime.get.call(this); },
  set(value) { currentTime.set.call(this, value); }
});
prototype.getVideoPlaybackQuality = function () {
  return inputs.fixedClock ? { totalVideoFrames: 0, droppedVideoFrames: 0 } : nativeQuality?.call(this);
};
if (nativeRequest) {
  prototype.requestVideoFrameCallback = function (callback) {
    return nativeRequest.call(this, (now, metadata) => {
      if (inputs.notification === 'off') return;
      callback(now, inputs.notification === 'fixed' ? { presentedFrames: 1, mediaTime: 0 } : metadata);
    });
  };
}
Object.defineProperty(MediaDevices.prototype, 'getUserMedia', { value: async ({ video, audio }) => {
  inputs.acquisitions++;
  if (audio !== false) throw new Error('Audio must remain disabled');
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  const context = canvas.getContext('2d');
  const stream = canvas.captureStream(30);
  const [track] = stream.getVideoTracks();
  track.getSettings = () => ({ facingMode: video.facingMode.exact });
  let frame = 0;
  const paint = () => {
    context.fillStyle = '#07101e';
    context.fillRect(0, 0, 640, 480);
    context.fillStyle = frame % 2 ? '#fff' : '#40d3b0';
    context.fillRect(32 + (frame % 8) * 58, 46, 140, 344);
    context.fillStyle = '#c87732';
    context.fillRect(29, 390 - (frame % 5) * 54, 84, 65);
    frame++;
  };
  paint();
  const timer = setInterval(() => {
    if (track.readyState === 'ended') clearInterval(timer);
    else if (!inputs.frozen) paint();
  }, 110);
  streams.push(stream);
  return stream;
}});
Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false });
"""


def capture(page, suffix):
    page.locator("#capture").click()
    expect(page.locator("#photo-dialog")).to_be_visible()
    assert re.fullmatch(rf"cyber-vision_\d{{8}}_\d{{6}}_{suffix}\.png", page.locator("#download").get_attribute("download"))
    assert page.locator("#photo").evaluate("""async img => {
      await img.decode();
      return img.naturalWidth === 640 && img.naturalHeight === 480;
    }""")
    expect(page.locator("#share")).to_be_hidden()
    with page.expect_download() as event:
        page.locator("#download").click()
    download = event.value
    assert download.failure() is None
    assert download.path().read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
    url = page.locator("#photo").get_attribute("src")
    page.locator("#photo-dialog [data-close]").click()
    expect(page.locator("#photo")).not_to_have_attribute("src", url)
    assert page.evaluate("(url) => revokedPhotoUrls.includes(url)", url)


def start(page):
    page.locator("#toggle").click()
    expect(page.locator("#status")).to_have_text("動作中")
    expect(page.locator("#capture")).to_be_enabled()


def perf_sample(page):
    result = page.locator("#performance").inner_text()
    fps, cost = re.search(r"([\d.]+) FPS(?: · ([\d.]+) ms)?", result).groups()
    return float(fps), float(cost) if cost else None


def set_perf(page):
    page.locator("#settings").click()
    page.locator("#setting-performance").check()
    page.locator("#settings-dialog [data-close]").click()


def smoke(browser, url):
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True,
                                  has_touch=True, permissions=["camera"])
    page = context.new_page()
    page.add_init_script(INIT)
    page.add_init_script("""
      window.revokedPhotoUrls = [];
      const revoke = URL.revokeObjectURL;
      URL.revokeObjectURL = (url) => { revokedPhotoUrls.push(url); revoke.call(URL, url); };
    """)
    requests, bad, errors, sockets = [], [], [], []
    page.on("request", lambda item: requests.append((item.method, item.url)))
    page.on("websocket", lambda socket: sockets.append(socket.url))
    page.on("response", lambda item: bad.append((item.status, item.url)) if item.status >= 400 else None)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    page.goto(url, wait_until="networkidle")
    expect(page.get_by_role("heading", name="CYBER VISION")).to_be_visible()
    expect(page.locator("#status")).to_have_text("待機中")
    expect(page.locator("footer")).to_have_text("カメラ映像は端末内で処理され、外部に送信されません。")
    assert page.evaluate("requests.length") == 0
    baseline = len(requests)
    start(page)
    assert page.evaluate("requests[0].audio === false && requests[0].video.facingMode.exact === 'environment'")
    set_perf(page)
    for label, suffix in [("通常", "normal"), ("輪郭線", "edge"), ("ネオン線画", "neon"),
                          ("暗視風", "night"), ("マトリックス", "matrix"), ("動体検知", "motion")]:
        page.get_by_role("button", name=label, exact=True).click()
        expect(page.locator("#capture")).to_be_enabled()
        layer = page.locator("#video" if suffix == "normal" else "#output")
        assert layer.evaluate("""source => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 40;
          const context = canvas.getContext('2d');
          context.drawImage(source, 0, 0, 40, 40);
          const data = context.getImageData(0, 0, 40, 40).data;
          return data.some((value, index) => index % 4 !== 3 && value > 0);
        }""")
        if suffix == "night":
            expect(page.locator("#mode-note")).to_contain_text("赤外線")
        capture(page, suffix)
    page.get_by_role("button", name="マトリックス", exact=True).click()
    expect(page.locator("#capture")).to_be_enabled()
    page.evaluate("""() => {
      window.shareCalls = 0;
      Object.defineProperty(navigator, 'canShare', {configurable:true, value: ({files}) => files[0].type === 'image/png'});
      Object.defineProperty(navigator, 'share', {configurable:true, value: async () => {
        window.shareCalls++;
        throw new DOMException('', 'AbortError');
      }});
    }""")
    page.locator("#capture").click()
    expect(page.locator("#share")).to_be_visible()
    assert page.evaluate("shareCalls") == 0
    page.locator("#share").click()
    assert page.evaluate("shareCalls") == 1
    expect(page.locator("#share-status")).to_be_empty()
    expect(page.locator("#photo-dialog")).to_be_visible()
    page.locator("#photo-dialog [data-close]").click()
    page.evaluate("window.File = undefined")
    capture(page, "matrix")
    assert page.evaluate("""Object.entries(localStorage).every(([key, value]) =>
      key === 'cyber-vision.settings.v1' && !value.includes('blob:'))""")
    page.locator("#settings").click()
    page.locator("#setting-quality").select_option("low")
    page.locator("#setting-speed").select_option("eco")
    page.locator("#settings-dialog [data-close]").click()
    expect(page.locator("#performance")).to_contain_text("処理 480 × 360")
    expect(page.locator("#performance")).to_contain_text("FPS")
    eco_fps, _ = perf_sample(page)
    assert 8 <= eco_fps <= 11, eco_fps
    print(f"低画質・省電力: 480 × 360、{eco_fps:.1f} FPS", flush=True)
    page.locator("#settings").click()
    page.locator("#setting-quality").select_option("standard")
    page.locator("#setting-speed").select_option("auto")
    page.locator("#settings-dialog [data-close]").click()
    for viewport in [{"width": 844, "height": 390}, {"width": 320, "height": 640}, {"width": 1440, "height": 900}]:
        page.set_viewport_size(viewport)
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
        assert page.locator("#output").evaluate("c => getComputedStyle(c).objectFit === 'contain'")
        assert page.locator("footer").evaluate("footer => footer.getBoundingClientRect().bottom <= innerHeight")
        for button in page.locator(".capture-controls button").all():
            box = button.bounding_box()
            assert box["width"] >= 44 and box["height"] >= 44, box
    page.locator("#flip").click()
    expect(page.locator("#camera-label")).to_have_text("前面カメラ")
    expect(page.locator("#capture")).to_be_enabled()
    assert page.evaluate("streams[0].getTracks().every(t => t.readyState === 'ended')")
    page.evaluate("""() => {
      const flip = document.querySelector('#flip');
      flip.click(); flip.click(); flip.click();
      const buttons = [...document.querySelectorAll('#modes button')].slice(0, 6);
      for (let i = 0; i < 40; i++) buttons[i % buttons.length].click();
    }""")
    expect(page.locator("#capture")).to_be_enabled()
    assert page.evaluate("requests.length === 3 && streams.slice(0, -1).every(s => s.getTracks().every(t => t.readyState === 'ended'))")
    page.evaluate("setBackground(true)")
    expect(page.locator("#status")).to_have_text("待機中")
    assert page.evaluate("streams.every(s => s.getTracks().every(t => t.readyState === 'ended'))")
    page.evaluate("setBackground(false)")
    expect(page.locator("#status")).to_have_text("待機中")
    assert page.evaluate("requests.length") == 3
    start(page)
    page.locator("#toggle").click()
    expect(page.locator("#status")).to_have_text("待機中")
    assert page.evaluate("streams.every(s => s.getTracks().every(t => t.readyState === 'ended'))")
    page.evaluate("cameraCase = 'delay'")
    page.locator("#toggle").click()
    deadline = monotonic() + 5
    while not page.evaluate("Boolean(window.finishAcquire)") and monotonic() < deadline:
        page.wait_for_timeout(50)
    assert page.evaluate("Boolean(window.finishAcquire)")
    page.locator("#toggle").click()
    expect(page.locator("#status")).to_have_text("取得の終了待ち")
    page.evaluate("finishAcquire()")
    expect(page.locator("#toggle")).to_be_enabled()
    assert page.evaluate("streams.at(-1).getTracks().every(t => t.readyState === 'ended')")
    page.evaluate("cameraCase = 'deny'")
    page.locator("#toggle").click()
    expect(page.locator("#message")).to_contain_text("許可されていません")
    assert all(method == "GET" and (target.startswith(url) or target.startswith("blob:")) for method, target in requests)
    assert sum(not target.startswith("blob:") for _, target in requests) == baseline, requests
    assert not errors and not bad and not sockets, (errors, bad, sockets)
    print(f"機能・通信: 初期同一オリジンGET {baseline}件、操作時HTTP要求0件、ページエラー・HTTPエラー0件", flush=True)
    page.locator("#settings").click()
    page.locator("#setting-quality").select_option("high")
    page.locator("#setting-color").select_option("purple")
    page.locator("#setting-mirror").uncheck()
    page.reload()
    page.locator("#settings").click()
    expect(page.locator("#setting-quality")).to_have_value("high")
    expect(page.locator("#setting-color")).to_have_value("purple")
    expect(page.locator("#setting-mirror")).not_to_be_checked()
    page.locator("#reset").click()
    expect(page.locator("#setting-quality")).to_have_value("standard")
    expect(page.locator("#setting-color")).to_have_value("cyan")
    expect(page.locator("#setting-mirror")).to_be_checked()
    page.evaluate("localStorage.setItem('cyber-vision.settings.v1', '{broken')")
    page.reload()
    page.locator("#settings").click()
    expect(page.locator("#setting-quality")).to_have_value("standard")
    expect(page.locator("#setting-sensitivity")).to_have_value("50")
    context.close()
    for key, text in [("isSecureContext", "HTTPS"), ("mediaDevices", "対応していません")]:
        context = browser.new_context()
        page = context.new_page()
        target = "window" if key == "isSecureContext" else "navigator"
        value = "false" if key == "isSecureContext" else "undefined"
        page.add_init_script(f"Object.defineProperty({target}, '{key}', {{value:{value}}})")
        page.goto(url)
        expect(page.locator("#message")).to_contain_text(text)
        expect(page.locator("#toggle")).to_be_disabled()
        context.close()
    print("設定保存・初期化・破損復帰・非対応表示: 確認済み", flush=True)


def interrupted_video_and_csp(browser, url):
    context = browser.new_context(permissions=["camera"])
    page = context.new_page()
    try:
        page.add_init_script(INIT)
        page.add_init_script("""
          window.canceledFrame = false;
          HTMLVideoElement.prototype.requestVideoFrameCallback = () => 123;
          HTMLVideoElement.prototype.cancelVideoFrameCallback = (id) => { canceledFrame = id === 123; };
        """)
        page.goto(url)
        page.evaluate("cameraCase = 'no-back'")
        start(page)
        page.locator("#settings").click()
        page.locator("#diagnostics summary").click()
        expect(page.locator("#diag-method")).to_contain_text("rAF")
        assert page.evaluate("canceledFrame")
        page.locator("#settings-dialog [data-close]").click()
        expect(page.locator("#camera-label")).to_have_text("前面カメラ")
        assert page.evaluate("requests.length === 2 && !requests[1].video.facingMode")
        page.locator("#flip").click()
        expect(page.locator("#message")).to_contain_text("選択した向き")
        assert page.evaluate("""requests.length === 3 && requests[2].video.facingMode.exact === 'environment'
          && streams[0].getTracks().every(t => t.readyState === 'ended')""")
        page.locator("#flip").click()
        start(page)
        page.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide'))")
        expect(page.locator("#status")).to_have_text("待機中")
        assert page.evaluate("""streams.every(s => s.getTracks().every(t => t.readyState === 'ended'))
          && document.querySelector('#output').width === 1""")
        assert page.evaluate("""async () => {
          const violation = new Promise(resolve => document.addEventListener(
            'securitypolicyviolation', event => resolve(event.effectiveDirective), { once: true }
          ));
          try { await fetch('https://example.invalid/csp-test'); }
          catch (error) {
            return error instanceof TypeError && await Promise.race([
              violation, new Promise(resolve => setTimeout(() => resolve('timeout'), 500))
            ]) === 'connect-src';
          }
          return false;
        }""")
    finally:
        context.close()
    print("動画フレーム通知停止時の復帰、ページ離脱時の解放、CSPによる接続拒否: 確認済み", flush=True)


def assert_moving_pixels(page, selector, minimum=3, samples=7, skip_top=0):
    frames = page.locator(selector).evaluate("""async (source, { samples, skipTop }) => {
      const canvas = document.createElement('canvas');
      canvas.width = source.videoWidth || source.width;
      canvas.height = source.videoHeight || source.height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const signatures = new Set();
      for (let i = 0; i < samples; i++) {
        context.drawImage(source, 0, 0);
        const pixels = context.getImageData(0, skipTop, canvas.width, canvas.height - skipTop).data;
        let hash = 2166136261;
        let nonzero = false;
        for (let i = 0; i < pixels.length; i += 12) {
          const rgb = (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2];
          hash = Math.imul(hash ^ rgb, 16777619);
          nonzero ||= rgb !== 0;
        }
        if (nonzero) signatures.add(hash);
        await new Promise(resolve => setTimeout(resolve, 135));
      }
      return signatures.size;
    }""", {"samples": samples, "skipTop": skip_top})
    assert frames >= minimum, (selector, frames)


def open_diagnostics(page):
    page.locator("#settings").click()
    if not page.locator("#diagnostics").evaluate("element => element.open"):
        page.locator("#diagnostics summary").click()


def moving_video(browser, url):
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page = context.new_page()
    errors, requests, sockets = [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: requests.append((request.method, request.url)))
    page.on("websocket", lambda socket: sockets.append(socket.url))
    page.add_init_script(MOVING_INPUT)
    try:
        page.goto(url, wait_until="networkidle")
        initial = len(requests)
        start(page)
        expect(page.locator("#video")).to_be_visible()
        expect(page.locator("#output")).to_be_hidden()
        assert page.locator("#video").evaluate("v => v.autoplay && v.muted && v.playsInline")
        assert_moving_pixels(page, "#video")
        first = page.locator("#video").screenshot()
        page.wait_for_timeout(240)
        assert page.locator("#video").screenshot() != first
        page.locator("#capture").click()
        expect(page.locator("#photo-dialog")).to_be_visible()
        assert page.locator("#photo").evaluate("""async image => {
          await image.decode();
          return image.naturalWidth === 640 && image.naturalHeight === 480;
        }""")
        page.locator("#photo-dialog [data-close]").click()
        for label in ["輪郭線", "ネオン線画", "暗視風", "マトリックス", "動体検知"]:
            page.get_by_role("button", name=label, exact=True).click()
            expect(page.locator("#capture")).to_be_enabled()
            assert_moving_pixels(page, "#output")
            print(f"{label}: 出力画素の変化を確認", flush=True)
            assert page.locator("#video").evaluate("""v => {
              const rect = v.getBoundingClientRect();
              return rect.width > 50 && rect.height > 50 && getComputedStyle(v).opacity === '1' && !v.paused;
            }""")
        page.locator("#flip").click()
        expect(page.locator("#camera-label")).to_have_text("前面カメラ")
        expect(page.locator("#status")).to_have_text("動作中")
        expect(page.locator("#capture")).to_be_enabled()
        assert page.evaluate("streams.length === 2 && streams[0].getTracks()[0].readyState === 'ended'")
        assert_moving_pixels(page, "#output")

        page.evaluate("inputs.notification = 'off'")
        open_diagnostics(page)
        expect(page.locator("#diag-method")).to_contain_text("rAF")
        page.locator("#settings-dialog [data-close]").click()
        assert_moving_pixels(page, "#output")
        # Native notifications keep arriving in this new stream, but their metadata and both video clocks are fixed.
        page.evaluate("() => { inputs.notification = 'fixed'; inputs.fixedClock = true; }")
        page.locator("#flip").click()
        expect(page.locator("#camera-label")).to_have_text("背面カメラ")
        expect(page.locator("#capture")).to_be_enabled()
        open_diagnostics(page)
        expect(page.locator("#diag-method")).to_contain_text("rAF")
        expect(page.locator("#diag-time")).to_have_text("0.00 秒")
        assert int(page.locator("#diag-notifications").inner_text()) > 0
        page.locator("#settings-dialog [data-close]").click()
        for _ in range(5):
            assert_moving_pixels(page, "#output")
        expect(page.locator("#status")).to_have_text("動作中")

        page.evaluate("inputs.frozen = true")
        expect(page.locator("#message")).to_contain_text("元のカメラ映像の更新を確認できません", timeout=7000)
        expect(page.locator("#toggle")).to_contain_text("カメラ再開")
        assert page.evaluate("streams.length === 3 && streams.every(s => s.getTracks()[0].readyState === 'ended')")
        open_diagnostics(page)
        expect(page.locator("#diag-error")).to_contain_text("入力更新タイムアウト")
        page.locator("#settings-dialog [data-close]").click()
        page.evaluate("() => { inputs.frozen = false; inputs.fixedClock = false; inputs.notification = 'live'; }")
        start(page)
        assert_moving_pixels(page, "#output")
        assert page.evaluate("streams.length === 4")

        page.evaluate("""async () => {
          const { Renderer } = await import('./js/core/renderer.js');
          const draw = Renderer.prototype.render;
          Renderer.prototype.render = () => {};
          window.restoreDraw = () => { Renderer.prototype.render = draw; };
        }""")
        assert_moving_pixels(page, "#video")
        expect(page.locator("#message")).to_contain_text("加工映像の描画が止まりました", timeout=7000)
        assert page.evaluate("streams.length === 4 && streams.every(s => s.getTracks()[0].readyState === 'ended')")
        page.evaluate("restoreDraw()")
        start(page)
        assert_moving_pixels(page, "#output")
        page.locator("#toggle").click()
        assert not errors and not sockets, (errors, sockets)
        assert len([target for method, target in requests if not target.startswith("blob:")]) == initial
        print("動く模擬映像: 既存5モードと動体検知で画素更新、切替・通知停止・時刻停止・両種の停止検知と手動再開・追加通信0件", flush=True)
    except Exception:
        print(page.evaluate("""() => {
          const v = document.querySelector('#video');
          return {
            status: document.querySelector('#status').textContent,
            message: document.querySelector('#message').textContent,
            video: { paused: v.paused, readyState: v.readyState, width: v.videoWidth, time: v.currentTime },
            acquisitions: inputs.acquisitions,
            tracks: streams.map(s => s.getTracks().map(t => t.readyState))
          };
        }"""), flush=True)
        raise
    finally:
        context.close()


def ai_modes(browser, url, fixture, duration=0):
    context = browser.new_context()
    page = context.new_page()
    page.add_init_script(MOVING_INPUT.replace("}, 110);", "}, 33);"))
    data = base64.b64encode(Path(fixture).read_bytes()).decode()
    requests = []
    context.on("request", lambda r: requests.append((r.method, r.url)))
    payload = json.dumps(data)
    page.add_init_script("""
      const objectImage = new Image();
      const original = HTMLCanvasElement.prototype.captureStream;
      HTMLCanvasElement.prototype.captureStream = function (...args) {
        const ctx = this.getContext('2d');
        const fill = ctx.fillRect.bind(ctx);
        ctx.fillRect = (...coordinates) => {
          fill(...coordinates);
          if (objectImage.complete && objectImage.naturalWidth) {
            ctx.drawImage(objectImage, 0, 0, this.width, this.height);
          }
        };
        return original.apply(this, args);
      };
      const text = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (value, ...values) {
        if (this.canvas !== document.querySelector('#output') && typeof value === 'string') {
          (window.renderedText ??= []).push(value);
          if (window.renderedText.length > 1000) window.renderedText.shift();
        }
        return text.call(this, value, ...values);
      };
    """ + "objectImage.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(" + payload + "), c => c.charCodeAt(0))], {type: 'image/jpeg'}));")
    try:
        page.goto(url)
        start(page)
        assert not any("/assets/ai/" in target for _, target in requests)
        context.route("**/*.onnx", lambda route: route.abort())
        page.get_by_role("button", name="AI物体認識", exact=True).click()
        page.wait_for_function("() => window.renderedText?.some(v => v.includes('推論失敗'))", timeout=30000)
        expect(page.locator("#capture")).to_be_enabled()
        context.unroute("**/*.onnx")
        page.get_by_role("button", name="AI物体カウント", exact=True).click()
        page.wait_for_function("() => window.renderedText?.some(v => /^検出 [1-9] 件 · 推論/.test(v))", timeout=45000)
        assert page.evaluate("window.renderedText.some(v => /猫.*件/.test(v))")
        page.wait_for_function("() => window.renderedText?.some(v => /推論 .* FPS/.test(v))")
        page.locator("#capture").click()
        expect(page.locator("#photo-dialog")).to_be_visible()
        expect(page.locator("#download")).to_have_attribute("download", re.compile(r"_counts\.png$"))
        assert page.locator("#photo").evaluate("""async image => {
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const context = canvas.getContext('2d');
          context.drawImage(image, 0, 0);
          const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
          return data.some((v, i) => i % 4 === 0 && v < 90 && data[i + 1] > 210 && data[i + 2] > 165);
        }""")
        page.locator("#photo-dialog [data-close]").click()
        page.locator("#settings").click()
        page.locator("#setting-performance").check()
        page.locator("#settings-dialog [data-close]").click()
        print("AI perf:",page.evaluate("window.renderedText.filter(v => /推論 .* FPS/.test(v)).at(-1)"),
              page.locator("#performance").inner_text(),flush=True)
        end = monotonic() + duration
        while monotonic() < end:
            page.evaluate("window.renderedText.length = 0")
            page.wait_for_timeout(min(20000, max(1, int((end - monotonic()) * 1000) + 1)))
            expect(page.locator("#status")).to_have_text("動作中")
            page.wait_for_function("() => window.renderedText.some(v => /推論 .* FPS/.test(v))")
        if duration:
            print(f"AI 連続動作 {duration} 秒確認",flush=True)
        else:
            page.set_viewport_size({"width": 844, "height": 390})
            page.get_by_role("button", name="AI物体認識", exact=True).click()
            page.locator("#flip").click()
            expect(page.locator("#camera-label")).to_have_text("前面カメラ")
            page.evaluate("window.renderedText.length = 0")
            page.wait_for_function("() => window.renderedText.some(v => /^猫 [0-9]+%$/.test(v))", timeout=45000)
            assert page.locator("#video").evaluate("v => v.classList.contains('mirrored')")
            assert page.evaluate("streams[0].getTracks().every(t => t.readyState === 'ended')")
        assert all(method == "GET" and (target.startswith(url) or target.startswith("blob:"))
                   for method, target in requests), requests
        page.locator("#toggle").click()
        assert page.evaluate("streams.every(s => s.getTracks().every(t => t.readyState === 'ended'))")
        print("AI 2モード: 遅延取得、失敗時の映像保持、モード切替後の実推論・集計・同一オリジン GET を確認", flush=True)
    except Exception:
        print(page.evaluate("window.renderedText?.slice(-5)"), requests, flush=True)
        raise
    finally:
        context.close()


def depth_modes(browser, url, duration=0):
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = context.new_page()
    page.add_init_script(MOVING_INPUT.replace("}, 110);", "}, 33);"))
    requests, statuses = [], []
    context.on("request", lambda r: requests.append((r.method, r.url)))
    page.add_init_script("""
      window.depthLabels = [];
      const draw = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function(text, ...args) {
        if (text.startsWith('相対奥行き') || text.startsWith('深度モデル失敗')) {
          depthLabels.push(text);
          if (depthLabels.length > 240) depthLabels.shift();
        }
        return draw.call(this, text, ...args);
      };
    """)
    try:
        page.goto(url)
        start(page)
        assert not any("/assets/ai/" in target for _, target in requests)
        context.route("**/depth-v2-small-q8.onnx", lambda route: route.abort())
        page.get_by_role("button", name="AI奥行き推定", exact=True).click()
        page.wait_for_function("() => depthLabels.some(t => t.startsWith('深度モデル失敗'))", timeout=60000)
        expect(page.locator("#capture")).to_be_enabled()
        context.unroute("**/depth-v2-small-q8.onnx")
        set_perf(page)
        for label, suffix in [("三次元点群", "points"), ("AI奥行き推定", "depth"),
                              ("三次元ワイヤーフレーム", "wire")]:
            page.get_by_role("button", name=label, exact=True).click()
            page.evaluate("depthLabels.length = 0")
            page.wait_for_function("() => depthLabels.some(t => /深度 [0-9.]+ FPS/.test(t))", timeout=90000)
            assert_moving_pixels(page, "#output", minimum=2, samples=20, skip_top=24)
            statuses.append((label, page.evaluate("depthLabels.filter(t => /深度 [0-9.]+ FPS/.test(t)).at(-1)"),
                             page.locator("#performance").inner_text()))
            page.locator("#capture").click()
            expect(page.locator("#photo-dialog")).to_be_visible()
            expect(page.locator("#download")).to_have_attribute("download", re.compile(f"_{suffix}\\.png$"))
            assert page.locator("#photo").evaluate("""async image => {
              await image.decode();
              return image.naturalWidth > 100 && image.naturalHeight > 100;
            }""")
            page.locator("#photo-dialog [data-close]").click()
        page.set_viewport_size({"width": 844, "height": 390})
        page.locator("#flip").click()
        expect(page.locator("#camera-label")).to_have_text("前面カメラ")
        assert page.evaluate("streams[0].getTracks().every(t => t.readyState === 'ended')")
        page.wait_for_function("() => document.querySelector('#video').classList.contains('mirrored')")
        page.evaluate("depthLabels.length = 0")
        page.wait_for_function("() => depthLabels.some(t => /深度 [0-9.]+ FPS/.test(t))", timeout=90000)
        print("実モデル3モード:", statuses, flush=True)
        memory = context.new_cdp_session(page) if duration and browser.browser_type.name == "chromium" else None
        def heap():
            if memory:
                memory.send("HeapProfiler.collectGarbage")
                return memory.send("Runtime.getHeapUsage")
            return None
        initial_heap = heap()
        end = monotonic() + duration
        while monotonic() < end:
            page.evaluate("depthLabels.length = 0")
            page.wait_for_timeout(min(20000, max(1, int((end - monotonic()) * 1000) + 1)))
            expect(page.locator("#status")).to_have_text("動作中")
            page.wait_for_function("() => depthLabels.some(t => /深度 [0-9.]+ FPS/.test(t))")
        if duration:
            print(f"深度ワイヤーフレーム連続 {duration} 秒", initial_heap, heap(), flush=True)
        page.locator("#toggle").click()
        assert page.evaluate("streams.every(s => s.getTracks().every(t => t.readyState === 'ended'))")
        assert all(method == "GET" and (target.startswith(url) or target.startswith("blob:"))
                   for method, target in requests), requests
    except Exception:
        print(page.evaluate("depthLabels.slice(-4)"), requests, flush=True)
        raise
    finally:
        context.close()


def pixels_and_manifest(browser, url):
    page = browser.new_page()
    try:
        page.goto(url)
        assert page.evaluate("""async () => {
          const { Renderer } = await import('./js/core/renderer.js');
          const { modes } = await import('./js/core/mode-registry.js');
          const { defaults, colors } = await import('./js/core/settings.js');
          const source = document.createElement('canvas');
          source.width = source.videoWidth = 32;
          source.height = source.videoHeight = 24;
          const input = source.getContext('2d');
          input.fillStyle = 'black';
          input.fillRect(0, 0, 32, 24);
          input.fillStyle = 'white';
          input.fillRect(16, 0, 16, 24);
          const output = document.createElement('canvas');
          const renderer = new Renderer(output, () => {}, (error) => { throw error; });
          const pixel = (x, y) => [...output.getContext('2d').getImageData(x, y, 1, 1).data.slice(0, 3)];
          const equals = (a, b) => a.every((value, index) => value === b[index]);
          const render = (id, settings, mirror = false) => {
            renderer.activate(modes.get(id), { ...defaults, ...settings });
            renderer.render(source, 640, mirror);
          };
          render('normal', {}, true);
          if (pixel(0, 0)[0] !== 255 || pixel(31, 0)[0] !== 0) return false;
          render('edge', {});
          if (!equals(pixel(15, 10), [255, 255, 255]) || pixel(15, 0)[0] !== 0) return false;
          for (const [color, rgb] of Object.entries(colors)) {
            render('neon', { color, glow:false });
            if (!equals(pixel(15, 10), rgb) || !equals(pixel(25, 10), [0, 0, 0])) return false;
          }
          render('neon', { overlay:true, opacity:0, glow:false });
          if (!equals(pixel(15, 10), [0, 0, 0]) || pixel(25, 10)[0] !== 255) return false;
          render('neon', { overlay:true, opacity:50, glow:false });
          if (pixel(15, 10)[1] < 110 || pixel(15, 10)[1] > 130) return false;
          render('neon', { overlay:false, glow:true });
          if (pixel(12, 10)[1] === 0) return false;
          render('night', {});
          const dark = pixel(5, 8);
          const light = pixel(25, 8);
          renderer.stop();
          return dark[1] > 0 && light[1] < 255 && light[1] > light[2] && light[2] > light[0];
        }""")
        session = page.context.new_cdp_session(page)
        result = session.send("Page.getAppManifest")
        assert result["url"] == url + "manifest.webmanifest" and not result["errors"], result
        manifest = json.loads(result["data"])
        assert manifest["scope"] == "./" and manifest["start_url"] == "./"
        icon = page.request.get(url + manifest["icons"][0]["src"].removeprefix("./"))
        assert icon.ok and icon.headers["content-type"] == "image/svg+xml"
    finally:
        page.context.close()
    print("合成映像の鏡像・輪郭境界・ネオン6色・合成強度・発光・暗視トーン、マニフェスト: 確認済み", flush=True)


def measure(browser, url, duration):
    context = browser.new_context(permissions=["camera"])
    page = context.new_page()
    page.add_init_script(INIT)
    page.goto(url)
    start(page)
    set_perf(page)
    for label in ["通常", "輪郭線", "ネオン線画", "暗視風", "マトリックス"]:
        page.get_by_role("button", name=label, exact=True).click()
        expect(page.locator("#performance")).to_contain_text("FPS")
        samples = []
        for _ in range(4):
            page.wait_for_timeout(500)
            samples.append(perf_sample(page))
        costs = [ms for _, ms in samples if ms is not None]
        cost_label = f" / {statistics.median(costs):.1f} ms/frame" if costs else ""
        print(f"{label}: {statistics.median(fps for fps, _ in samples):.1f} FPS{cost_label}", flush=True)
    if duration:
        page.get_by_role("button", name="ネオン線画", exact=True).click()
        session = context.new_cdp_session(page)
        expect(page.locator("#performance")).to_contain_text("FPS")
        def heap():
            session.send("HeapProfiler.collectGarbage")
            return session.send("Runtime.getHeapUsage")
        initial = heap()
        page.evaluate("""() => {
          window.measurementUpdates = 0;
          new MutationObserver(() => { measurementUpdates++; })
            .observe(document.querySelector('#performance'), { childList: true });
        }""")
        last_update = 0
        until = monotonic() + duration
        while monotonic() < until:
            page.wait_for_timeout(min(20000, max(1, int((until - monotonic()) * 1000) + 1)))
            expect(page.locator("#status")).to_have_text("動作中")
            assert perf_sample(page)[0] > 0
            updates = page.evaluate("measurementUpdates")
            assert updates > last_update
            last_update = updates
        final = heap()
        print(json.dumps({"seconds": duration, "initial": initial, "final": final}), flush=True)
    page.locator("#toggle").click()
    assert page.evaluate("streams.every(s => s.getTracks().every(t => t.readyState === 'ended'))")
    context.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--duration", type=int, default=0, help="ネオン線画の連続動作検証秒数")
    parser.add_argument("--engine", choices=["chromium", "webkit"], default="chromium")
    parser.add_argument("--ai-fixture", help="AI 試験に使うローカル COCO 画像（000000039769.jpg）")
    parser.add_argument("--ai-duration", type=int, default=0)
    parser.add_argument("--depth-duration", type=int, default=0)
    args = parser.parse_args()
    handler = partial(ProjectHandler, directory=ROOT)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        url = f"http://127.0.0.1:{server.server_port}/cyber-vision/"
        try:
            with sync_playwright() as playwright:
                if args.engine == "webkit":
                    with playwright.webkit.launch() as browser:
                        moving_video(browser, url)
                        if args.ai_fixture: ai_modes(browser, url, args.ai_fixture, args.ai_duration)
                        depth_modes(browser, url, args.depth_duration)
                    return
                browser = playwright.chromium.launch(
                    executable_path=os.getenv("CHROMIUM", "/usr/bin/chromium"),
                    args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
                )
                moving_video(browser, url)
                if args.ai_fixture: ai_modes(browser, url, args.ai_fixture, args.ai_duration)
                depth_modes(browser, url, args.depth_duration)
                smoke(browser, url)
                interrupted_video_and_csp(browser, url)
                pixels_and_manifest(browser, url)
                measure(browser, url, args.duration)
                browser.close()
        finally:
            server.shutdown()


if __name__ == "__main__":
    main()
