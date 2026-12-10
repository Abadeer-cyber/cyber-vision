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

## Ver.0.3.0 の深度モデル

- [Depth Anything V2 Small の ONNX モデルカード](https://huggingface.co/onnx-community/depth-anything-v2-small/blob/4472b7362082ad9968fee890ca0f1e5aca36b93d/README.md) は Apache-2.0 と Small の原版を示す。配布ファイル `onnx/model_quantized.onnx` は同じリビジョンで固定し、無改変で `assets/ai/depth-v2-small-q8.onnx` に収録した。SHA-256 は `fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d`。同梱したカードと既存の Apache 2.0 全文を参照。
- 固定リビジョンの公開サイズは FP32 99,060,839 B、FP16 49,642,442 B、採用した量子化版 27,258,801 B、Q4F16 19,126,267 B。採用版は FP32 より約72%小さく、既存 ONNX Runtime Web 1.20.1 の WASM で実行した。Chromium の同形状 168 × 224・単一スレッド WASM で暖機後3回の中央値は量子化版324 ms、FP16 472 ms、Q4F16 513 ms。精度差は未測定。
- 深度用ランタイムの追加はない。1ファイル100 MiB の GitHub 上限、Pages の公開サイト1 GB 上限に対し、追加重みは約26 MiB。Git LFS や有料配信は不要。無料 Pages の帯域目安は月100 GB。[GitHub ファイル制限](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github) · [Pages の制限](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)
