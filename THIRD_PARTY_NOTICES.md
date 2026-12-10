# 第三者著作物・ライセンス確認

## 自作部分と Ver.0.1.1 までの配布物

- アプリのソース、UI、SVG アイコンはこのプロジェクト用に作成しました。第三者からコピーしたソース、画像、フォント、モデル、重みファイルは同梱していません。Sobel は一般的な畳み込み演算を実装しました。
- 実行時の外部ライブラリー、CDN、配信フォントはありません。Chromium、Python Playwright、Node.js は開発・検証環境のツールで、公開アプリに同梱しません。
- 自作部分の公開ライセンスは MIT です。著作権表示とライセンス全文は [LICENSE](LICENSE) に記載しています。

## Ver.0.2.0 の AI モード

- ONNX Runtime Web **1.20.1** の WASM ビルドを npm の固定版から取得。Microsoft の MIT ライセンスと第三者通知を `assets/ai/ORT-LICENSE.txt`、`assets/ai/ORT-NOTICES.txt` に収録した。
- ONNX Model Zoo の **SSD-MobileNetV1-12** をコミット `019281f3fcb151a90e491f3b2f0273f9f31bd6be` で固定した。同コミットのモデルカードは対象重み `ssd_mobilenet_v1_12.onnx` を Apache-2.0 と表示している。モデルファイルは無改変で、ライセンス全文と出典カードを同梱した。検証用 COCO 写真はリポジトリに含めていない。
- モデル SHA-256 は `b8fba5e404077d4048d27fcd1667e85e27e192eb9bf51e696c46a3acd7d21058`。WASM SHA-256 は `207d02be4591c156b0a98f024f3d58005b5b04c92274d759fb390338c63559ea`。
- 第一候補の TensorFlow.js / COCO-SSD は、[実装](https://github.com/tensorflow/tfjs-models/tree/master/coco-ssd)で既定の lite_mobilenet_v2、80分類、GCS の重み配信を確認した。ソースリポジトリの Apache 2.0 表記を確認したが、別配信の当該重みに対する再配布条件を確定できなかったため採用を保留した。[採用したモデルの固定カード](https://huggingface.co/onnxmodelzoo/ssd_mobilenet_v1_12/blob/019281f3fcb151a90e491f3b2f0273f9f31bd6be/README.md)
