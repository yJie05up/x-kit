<div align="center">
  <img src="assets/logo.svg" width="68" height="68" alt="X Kit logo" />
  <h1>X Kit</h1>
  <p>ローカル完結・フローティングなしの統合 X（<code>x.com</code> / <code>twitter.com</code>）ユーザースクリプト</p>
  <p>
    <a href="https://github.com/yJie05up/x-kit/releases/tag/v1.2.1"><img src="https://img.shields.io/badge/version-1.2.1-0f1419?style=flat-square" alt="Version 1.2.1" /></a>
    <a href="https://github.com/yJie05up/x-kit/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/yJie05up/x-kit/ci.yml?branch=main&style=flat-square&label=CI" alt="CI status" /></a>
    <a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-0f1419?style=flat-square" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/JavaScript%20%26%20CSS-0f1419?style=flat-square" alt="JavaScript & CSS" />
    <img src="https://img.shields.io/badge/dependencies-0-0f1419?style=flat-square" alt="Zero dependencies" />
    <img src="https://img.shields.io/badge/Tampermonkey%20%7C%20ScriptCat-1d9bf0?style=flat-square" alt="Tampermonkey | ScriptCat" />
  </p>
  <p>
    <a href="https://raw.githubusercontent.com/yJie05up/x-kit/main/dist/x-kit.user.js"><img src="https://img.shields.io/badge/Install%20X%20Kit-One%20Click-0f1419?style=for-the-badge" alt="X Kit をワンクリックでインストール" /></a>
  </p>
  <p>
    <a href="../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <strong>日本語</strong> · <a href="README.ko.md">한국어</a>
  </p>
</div>

X Kit（v1.2.1）は、Tampermonkey と ScriptCat 向けのローカル完結型 X（`x.com` / `twitter.com`）ユーザースクリプトです。プロフィールとブックマークのランキング、ホームタイムラインの履歴、元画像・動画の保存、Markdown 書き出し、再生制御、任意の表示整理を、1 つの Shadow DOM ドロワー（`#xkit-ui`）にまとめています。画面の隅にフローティングボタンは置きません。

すべての機能で 1 つのネットワークフック（`fetch` / `XHR`）と 1 つの SPA ルート監視を共有し、外部 `@require` 依存はありません。

![ライトテーマの Top 投稿・ブックマーク画面](assets/preview-top-light.png)

## 主な機能

### Top 投稿・ブックマーク

- GraphQL レスポンス（`api.x.com` / `x.com`）から投稿を取得し、取得できない場合は 2 種類のレイアウトに対応した DOM フォールバックで補います。
- 自動スキャナーは HTTP 429 のレート制限を検知すると自動で停止します。
- プロフィールと複数著者の `/i/bookmarks`（フォルダーごとの独立キャッシュを含む）を、Heat（`いいね×1 + リポスト×3 + 引用×3.5 + ブックマーク×2.5 + 返信×2 + 表示×0.01`）、いいね、表示回数、リポスト、ブックマーク、返信、エンゲージメント率、新着順で並べ替えられます。
- 期間、メディア種別、リポスト・返信の除外、最小いいね数、キーワードで絞り込めるほか、古い投稿向けに X の詳細検索へ移動できます。
- CSV（ブックマークモードでは著者列を含む）、JSON、Markdown で出力でき、最大 30 投稿までの一括ダウンロード（5 / 10 / 20 件のプリセット付き）に対応しています。

### Home Timeline Rewind（ホーム履歴）

- `/home` でスクロールして通過した投稿を、オリジン単位の IndexedDB（`xkit-rewind-v1`、最大 3,000 件、フォールバックキー `xkit-rewind-items`）に自動で記録します。
- CJK テキストの空白差を無視する検索と、画像・動画・引用・リポストの絞り込みに対応しています。
- 閲覧セッションごとに固定見出しの区切りを表示し、各カードからメディア保存と Markdown 出力ができます。

![ダークテーマの Home Timeline Rewind 画面](assets/preview-rewind-dark.png)

### 元画像・動画ダウンローダー

- 画像は元解像度（`name=orig`）で保存し、動画・GIF は最高画質 MP4 または最小サイズ MP4 から選べます。
- 複数メディアを含む投稿は、内蔵の PKWARE STORE モードエンコーダーで ZIP にまとめます（外部ライブラリなし、上限 128 MB）。
- ブラウザーのダウンロードフォルダー配下のサブフォルダー（`GM_download`）と、File System Access API によるローカルフォルダーへの直接書き込み（`xmd-save-handles-v1`）の両方に対応しています。
- ファイル名テンプレートで `{user-name}`、`{user-id}`、`{date-time}`、`{status-id}`、`{file-type}`、`{index}` を使えます。

### Downloads タブ

- **All**、**Active**、**History**、**Failed** のフィルターと、ファイル名・著者・投稿 ID・保存先パスのライブ検索を備えています。
- 項目ごとに **Cancel**、**Retry**、**Remove**、**Re-download**（その 1 回だけ `skipSaved` を無視）を操作できます。
- **Clear records** は 2 段階確認で実行され、実行中のダウンロードは継続します。
- **Locate** / **Preview** モーダル：
  - 許可済みローカルフォルダー（`xmd-save-handles-v1`）：読み取り専用の存在確認、`URL.createObjectURL` による画像・動画プレビュー（閉じるときに解放）、フルパスのコピー、`explorer /select,"..."` コマンドのコピー（特殊文字を含むパスでは省略）。
  - ブラウザーのダウンロードサブフォルダー：相対パスのコピーと `Ctrl+J` の案内。
- ダウンロード履歴を Markdown、CSV、JSON で出力できます。

### スレッド・記事の Markdown 出力

- DraftJS 形式の X 記事や連続した自己スレッドを、`TweetDetail` GraphQL（DOM フォールバック併用）から Markdown に変換します。
- Top カード、Rewind カード、投稿アクションバーの `Copy MD` をクリックするとコピー、`Shift+Click` で `.md` ファイルとして保存します。

### 閲覧・再生設定

すべて既存のネットワークフックと差分監視だけで動作し、定期ポーリングは使いません。

| モジュール | 初期状態 | 内容 |
| --- | --- | --- |
| M1 正確なローカル日時 | オン | 相対時刻を 4 形式のいずれか（`26/12/28(Mo) 21:16`、`2026-12-28 21:16`、`2026-12-28 21:16:05`、`2026/12/28(Mo) 21:16`）に置き換え、ツールチップに `YYYY-MM-DD HH:MM:SS` を残します。 |
| M2 HLS 最大ビットレート | オン | `.m3u8` マスタープレイリストから最大 `BANDWIDTH`（同値なら高解像度）のみを残します。音声・字幕トラックは保持し、解析できない場合は元の内容を返します。 |
| M3 画像の切り抜き解除 | オフ | CSS `contain` を適用し、タイムラインの画像を全体表示します。 |
| M4 動画再生コントロール | オフ | 自動ループ無効化（JS による即時リプレイの停止を含む）と再生時の自動ミュート解除を個別に切り替えられます。手動ミュートは維持します。 |

### Clean Focus（任意）

初期状態ではすべてオフで、アカウント設定を変更せずに即座に反映されます。

- 広告投稿を非表示にする。
- トレンド、Grok（`grokImgGen` や Grok 操作ボタンを含む）、Premium 関連の表示を隠す。
- 右下の DM ドロワーを非表示にする。
- ライトテーマ限定で暖色の背景色（`#fdfdf5`）を適用する。
- 画面幅 `>=1280px` でタイムライン中央カラムを `680px` に広げる（ダイアログ内は `600px` のまま）。
- `/home` を開いたとき、1 回の訪問につき 1 度だけ「フォロー中」タブを選択する。

![ライトテーマの設定画面](assets/preview-settings-light.png)

## ページ内アンカーと UI

- **左ナビゲーションボタン（`#xkit-nav-btn`）**：X の「もっと見る」ボタンの上に配置します。ナビ幅に合わせてラベル表示とアイコン表示を切り替え、ダウンロード実行中はモノクロの件数バッジを出します。
- **プロフィールヘッダーボタン（`#xkit-profile-top-btn`）**：プロフィールページのみヘッダー操作欄の横に現れ、キャッシュ済みの取得件数を表示します。
- **フローティング要素なし**：画面下部の隅に常駐 UI を出しません。
- **テーマ連動**：X の `light`、`dim`、`dark` テーマをアンカーと `#xkit-ui` の両方に反映します。
- **言語切り替え**：既定は英語で、**Settings** から `English / 简体中文` を再読み込みなしで切り替えられます。

![X Kit の構成図](assets/architecture.png)

## キーボードショートカット

| ショートカット | 動作 |
| --- | --- |
| `Alt+T` | **Top** / **Bookmarks** タブを開く |
| `Alt+R` | **Rewind** タブを開く |
| `Alt+D` | **Downloads** タブを開く |
| `Alt+X` | 状況に応じた既定タブでドロワーを開閉 |
| `Esc` | モーダルまたはドロワーを閉じる |

X の入力欄や投稿エディターにフォーカスがあるときは反応しません。`#xkit-ui` 内のキー操作も X のショートカットへ伝播しません。

## インストール

Tampermonkey を推奨します。ScriptCat でも動作します。

1. **Microsoft Edge**（`edge://extensions/`）または **Google Chrome / Chromium**（`chrome://extensions/`）を開き、**デベロッパーモード**を有効にして、Tampermonkey（または ScriptCat）の詳細画面で**ユーザースクリプトを許可**をオンにします。
2. **[X Kit をインストール](https://raw.githubusercontent.com/yJie05up/x-kit/main/dist/x-kit.user.js)** を開くか、Tampermonkey の**ユーティリティ → ファイルからインポート**で `dist/x-kit.user.js` を読み込みます（ブラウザーへのドラッグ＆ドロップでも可）。
3. 許可済みローカルフォルダーではなくブラウザー既定のダウンロードサブフォルダーを使う場合は、Tampermonkey の**設定 → 設定モード: 上級者 → ダウンロード BETA → ダウンロードモード: Browser API** を選んで、テンプレートどおりのファイル名で保存されるようにします。
4. 確認ダイアログで `@connect` ホスト（`api.x.com`、`api.twitter.com`、`cdn.syndication.twimg.com`、`pbs.twimg.com`、`video.twimg.com`）を許可し、`x.com` を再読み込みします。

### ScriptCat と Tampermonkey 間の移行

1. 移行元の **X Kit → Settings → Migration & backup → Export backup** から `x-kit-backup.json`（`xkit-prefs`、`xmd-plus-settings`、`xmd-plus-history`）を保存します。
2. 移行先に `dist/x-kit.user.js` をインストールし、フックの重複を避けるため旧スクリプトを無効化または削除します。
3. `x.com` を再読み込みし、設定から **Import backup** を実行します。許可済みフォルダー（`xmd-save-handles-v1`）、Rewind（`xkit-rewind-v1`）、Top / Bookmarks キャッシュ（`xkit-top-v1`）は `x.com` の IndexedDB に残るため自動で引き継がれます。

## ストレージキー

| キー / ストア | 内容 |
| --- | --- |
| `xkit-prefs` | 言語、モジュール有効状態、閲覧・再生設定、日時形式、Clean Focus 設定、最後のタブ、Top 投稿の設定 |
| `xmd-plus-settings` | ファイル名テンプレート、同時実行数、動画画質、保存先、ZIP・履歴設定 |
| `xmd-plus-history` | 完了したダウンロード履歴（直近 2,000 件） |
| `xmd-plus-query` | キャッシュした GraphQL `TweetResultByRestId` / `TweetDetail` クエリテンプレート |
| `xmd-save-handles-v1`（IndexedDB） | 許可済み File System Access ディレクトリハンドル |
| `xkit-rewind-v1`（IndexedDB） | ホーム履歴（最大 3,000 件、フォールバックキー `xkit-rewind-items`） |
| `xkit-top-v1`（IndexedDB） | プロフィール、`__bookmarks__`、フォルダーごとの `__bookmarks__:<folderId>` キャッシュ（1 キーあたり最大 5,000 件、`sessionStorage` フォールバックは `xtp_cache_v1:*` で 200 件） |

## 開発と検証

**Node.js >= 20** が必要です（`npm install` は不要です）。

```bash
npm run verify   # build + test + bench をまとめて実行

# 個別実行
npm run build    # または: node tools/build.mjs
npm test         # または: node --test tests/*.test.cjs
npm run bench    # または: node tests/perf-bench.mjs
```

`node tools/build.mjs` は `dist/x-kit.user.js` を出力し、`vm.Script` で構文を確認します。

関連ドキュメント: [変更履歴](../CHANGELOG.md) · [コントリビュート](../CONTRIBUTING.md) · [セキュリティポリシー](../SECURITY.md)

## 免責事項

X Kit はローカルで動作する独立したブラウザーツールであり、X Corp. とは無関係で、同社の承認を受けたものではありません。保存、解析、ZIP 生成、書き出しはすべてブラウザー内で完結し、外部サーバーへデータを送信しません。著作権およびプラットフォームのレート制限は利用者の責任で遵守してください。

## ライセンス

MIT License — Copyright (c) 2026 yJie05up。[LICENSE](../LICENSE) を参照してください。
