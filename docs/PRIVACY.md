# プライバシー設計

カメラ映像は端末内で処理され、外部に送信されません。

- カメラ権限は開始操作後に要求されます。音声取得を常に無効にしています。位置情報、連絡先、利用者登録を要求する画面や処理はありません。
- カメラ映像はメモリー内の MediaStream、動画要素、Canvas を経由します。撮影結果は PNG としてメモリー内に生成し、プレビューを閉じるかページを離れると Blob URL を解放します。
- 保存・共有はユーザー操作で行います。共有ボタンは端末のシステム共有メニューを開き、ユーザーがそこで保存先や共有先を選択します。アプリから送る自動アップロードはありません。撮影ファイル名には端末の撮影時刻を使い、位置情報・元映像のメタデータを付与する処理はありません。
- LocalStorage の `cyber-vision.settings.v1` に画質や色などの UI 設定だけを保存します。映像、撮影画像、認証情報を保存する用途に使用しません。
- 配信元から HTML、CSS、JavaScript、アイコン、マニフェストを読み込みます。公開先の GitHub Pages が扱う通常のアクセスログはホスティングサービスの運用に従います。

## 通信と CSP

Ver.0.1.1 までの文書の meta CSP により、`default-src 'none'`、`connect-src 'none'`、`script-src 'self'`、`style-src 'self'`、`object-src 'none'`、`frame-src 'none'`、`form-action 'none'`、`base-uri 'none'` を指定します。画像とメディアについてはローカルなプレビューとカメラ表示の互換性のため `'self' blob:` を許可します。マニフェストは同一オリジンから読み込みます。インラインスクリプト、eval、外部フォント、広告、アクセス解析、追跡、Service Worker は使用しません。

Ver.0.1.1 までの実行時コードに外部通信・アップロード処理はありません。getUserMedia は端末の入力デバイスからの取得にだけ使います。[通信試験の記録](TEST_REPORT.md)

## Ver.0.2.0 の通信変更

CSP の `connect-src` と `worker-src` は同一オリジンを許可し、`script-src` に WASM の実行許可を追加した。AI モードを選択したときだけ、同一オリジンの `js/core/object-worker.js` と補助モジュール、`assets/ai/` の ONNX Runtime の JS・WASM・固定 ONNX モデルを GET する。カメラ映像の RGB バッファーはブラウザー内で Worker に転送し、解析結果もブラウザー内で受け取る。外部 CDN、外部推論、映像・解析結果のアップロードは使用しない。

## Ver.0.3.0 の深度モデル取得

選択時のみ、既存と同じ Worker と ONNX Runtime に加えて、同一オリジンの `assets/ai/depth-v2-small-q8.onnx`（27,258,801 B）を GET する。CSP の追加緩和は行わず、カメラフレームと推定深度はブラウザー内の Worker メッセージで扱う。深度結果や画像の外部送信は発生しない。
