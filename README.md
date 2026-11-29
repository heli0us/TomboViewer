# TomboViewer

Tauri v2 + Rust 製の超高速マルチページ TIFF ビューワー＆エディターです。  
スキャン文書・FAX・マルチページ TIFF の快適な回覧から、並び替え・削除・回転・結合・分割・印刷までを軽量デスクトップアプリで完結できます。

## 主な特徴

- **体感 0ms の高速回覧**
  - **IFD 遅延スキャン**: ファイルを開いた瞬間に全ページのメタデータ（解像度・DPI・圧縮形式・色空間）のみを数ミリ秒で取得。
  - **ゼロ Base64・非同期カスタムプロトコル (`tiffimg://`)**: `rayon` スレッドプールで並列デコードし、バイナリ画像を WebView へ直接配信。
  - **並列先読み LRU キャッシュ**: 閲覧中ページの前後ページをバックグラウンド先読みし、ページ送りを瞬時に切り替え。
  - **幅広い TIFF 形式対応**: CCITT G3/G4（モノクロ 1-bit）・LZW・Deflate・PackBits・JPEG・Zstd・非圧縮、1/2/4/8/16-bit グレースケール・RGB・RGBA・CMYK・パレットカラーに対応。

- **非破壊・即時のマルチページ編集**
  - ドラッグ＆ドロップによるページ並び替え（単一・複数選択一括移動）
  - 90° 回転・複製・削除・全ページ順反転・Undo / Redo（最大 100 段）
  - 複数 TIFF ファイルの結合（末尾追加 / 任意ページ位置への挿入 / ウィンドウへの D&D）
  - 3 種類の分割出力（選択ページ抽出 / 指定ページ位置で 2 分割 / N ページごとの連番一括分割）
  - 一時ファイル経由のアトミック保存（Deflate / LZW / PackBits / 非圧縮、DPI 引き継ぎ対応）

- **快適なデスクトップ体験**
  - **3 つの表示モード**: 単頁（ズーム＆パン）・見開き（左綴じ / 右綴じ・表紙単独対応）・一覧編集（ライトテーブル）
  - **マルチページ印刷**: 全頁 / 現在頁 / 選択頁 / 範囲指定・用紙サイズ＆向き・余白設定・回転反映・macOS PDF 出力対応
  - **ネイティブ統合タイトルバー**（macOS Overlay 対応）・**ウィンドウサイズ＆位置記憶**・**ライト / ダーク / システム連動テーマ**

## 開発・起動方法

### 前提条件
- Node.js 18+
- Rust (Cargo)

### 開発モードで起動
```bash
npm install
npm run tauri dev
```

### プロダクションビルド
```bash
npm run tauri build
```

### テスト実行
```bash
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

## キーボードショートカット

| キー | 操作 |
| --- | --- |
| `→` / `↓` / `J` / `Space` | 次のページ |
| `←` / `↑` / `K` / `Shift + Space` | 前のページ |
| `Home` / `End` | 先頭 / 末尾ページへ移動 |
| `1` / `2` / `3` | 単頁 / 見開き / 一覧編集モード切替 |
| `+` / `-` / `0` / `W` | 拡大 / 縮小 / 全体フィット / 幅合わせ |
| `Cmd/Ctrl + ホイール` | スムーズズーム |
| `R` / `L` | 右 90° / 左 90° 回転 |
| `D` | 選択ページを複製 |
| `Delete` / `Backspace` | 選択ページを削除 |
| `Cmd/Ctrl + Z` / `Shift + Z` | 元に戻す / やり直す |
| `Cmd/Ctrl + O` / `M` | 開く / 別 TIFF を結合 |
| `Cmd/Ctrl + S` / `Shift + S` | 保存 / 分割・抽出メニュー |
| `Cmd/Ctrl + P` | 印刷 / PDF 保存 |
| `B` / `I` / `?` | サイドバー / 詳細情報パネル / ショートカット一覧 |

## リリースビルド＆自動アップデート配信（GitHub Actions）

GitHub Actions（`.github/workflows/release.yml`）により、`v*` タグのプッシュだけで macOS（Apple Silicon / Intel）と Windows 向けのインストーラー、署名ファイル、自動アップデート用 `latest.json` が GitHub Releases に自動公開されます。

### 初回セットアップ（GitHub Secrets 登録）
1. GitHub リポジトリの **Settings → Secrets and variables → Actions → New repository secret** を開く
2. 以下の Secret を登録する：
   - `TAURI_SIGNING_PRIVATE_KEY`: ローカルの `~/.tauri/tombo-viewer.key` の中身すべて
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: パスワードを設定した場合のみ（未設定なら不要）

### 新バージョンのリリース手順
1. `package.json`・`src-tauri/tauri.conf.json`・`src-tauri/Cargo.toml` の `version` を更新してコミット
2. タグを打ってプッシュ：
   ```bash
   git tag v0.1.0
   git push origin main --tags
   ```
3. GitHub Actions の完了後、アプリ側の起動時チェックまたは右下バージョン番号クリックで自動アップデートが配信されます。

## 技術スタック

- **Backend**: Rust, Tauri v2, `tiff`, `image`, `rayon`, `lru`, `parking_lot`
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
