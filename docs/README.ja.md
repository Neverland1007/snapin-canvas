<h1 align="center"><img src="../assets/project-logo-still.svg" width="46" align="absmiddle" alt=""> Snapin Canvas</h1>

<p align="center"><a href="../README.md">简体中文</a> &nbsp;·&nbsp; <a href="README.en.md">English</a> &nbsp;·&nbsp; <strong>日本語</strong></p>

<p align="center">Snapin Canvas は、複数の AI チャットをひとつの無限キャンバスで管理できる Codex プラグインです。<br>やり取りごとの成果物を一覧でき、気に入った素材をライブラリに保存して、別のプロジェクトでも再利用できます。チャットを何度も切り替えずに制作を進められます。</p>

<p align="center"><a href="#クイックスタート">はじめに</a> · <a href="#機能紹介">機能紹介</a> · <a href="#ai-コーチ">AI コーチ</a> · <a href="#データと権限利用量">データ</a> · <a href="#開発とテスト">開発</a></p>

<p align="center">
  <img src="media/conversations.png" width="608" alt="複数の会話と制作の分岐を表示したキャンバス">
</p>

## クイックスタート

### macOS にインストール

[Releases](https://github.com/Neverland1007/snapin-canvas/releases/latest) から ZIP をダウンロードします。「この Mac について」でチップを確認し、Apple シリコンなら **arm64**、Intel なら **x64** を選びます。解凍後に `Install Snapin Canvas.command` をダブルクリックすると、インストールが完了してブラウザが開きます。次回からは `~/Applications/Snapin Canvas.command` で起動できます。

Node.js と実行時の依存パッケージは同梱済みで、管理者権限は不要です。使用中はターミナルを開いたままにし、終了するには `Ctrl+C` を押します。インストーラは Apple の公証を受けていません。起動がブロックされたらリリースの SHA-256 を確認するか、以下の手順でソースから実行してください。

### ソースから実行

このリポジトリには、Snapin Canvas をローカルで実行するためのソースコードが含まれています。推奨環境は macOS、Node.js 24（npm を含む）、Chrome です。サンプルの閲覧に Codex へのログインは不要です。自分の会話の読み込み、画像生成、コーチによる分析には、このコンピュータで [Codex CLI](https://developers.openai.com/codex/cli/) にログインし、対象モデルを利用できるアカウントを使用してください。

```sh
git clone https://github.com/Neverland1007/snapin-canvas.git
cd snapin-canvas
npm ci
node server.mjs
```

[http://127.0.0.1:46287](http://127.0.0.1:46287) を開きます。使用中はターミナルを開いたままにしてください。停止するには `Ctrl+C` を押します。Mac では初回の依存パッケージのインストール後、`打开画布.command` をダブルクリックして起動することもできます。フロントエンドはビルド済みです。

### ローカルの Codex に接続する

Snapin Canvas は `codex app-server` を通じて会話を読み書きします。macOS では、標準で ChatGPT アプリに付属する Codex を使用します。CLI を別途インストールした場合は、プロジェクトのディレクトリで次のコマンドを実行し、ログイン状態を確認してから、その CLI を指定して起動します。

```sh
codex login status
BOARD_CODEX="$(command -v codex)" node server.mjs
```

ポートが使用中の場合は `BOARD_PORT=46288 node server.mjs` で起動し、ターミナルに表示されるアドレスを開いてください。

## 機能紹介

### 複数の会話と、そこから分岐した案を見渡す

ノードをつなぐ線をたどると、どんな依頼や参考画像からその結果が生まれたのかを振り返れます。長い会話の中にある素材も、チャットをひとつずつ開かずに探せます。

Codex や ChatGPT の会話を読み込む。「画像のみ」（只看图片）を選ぶと、会話のテキストを隠して画像だけを表示できます。

<p align="center">
  <img src="media/import-chat.png" width="342" alt="Codex の会話や ChatGPT の共有リンクを読み込む画面">
  <img src="media/images-only.png" width="263" alt="会話のテキストを非表示にしたキャンバス">
</p>

#### プロジェクトごとに会話をまとめる

各プロジェクトにどの会話を紐づけるかは自由に選べます。関連する会話と成果物をプロジェクト単位で管理できます。

<p align="center">
  <img src="media/projects.png" width="237" alt="プロジェクトと会話の一覧">
  <img src="media/new-project.png" width="235" alt="新しいキャンバスプロジェクトを作成">
</p>

#### 進捗を確認して目的のノードに移動する

左下のボットがタスクの進捗を知らせます。左上のプルダウンメニューからは、各会話の最新ノードに移動できます。

<p align="center">
  <img src="media/task-status.png" width="192" alt="タスクの進捗を確認">
  <img src="media/task-list.png" width="203" alt="会話の最新ノードに移動">
</p>

#### Codex の内容をノードで確認する

さまざまな形式のファイル、要件を確認するための質問、スキルなどを、内容に応じたレイアウトで表示できます。

<p align="center">
  <img src="media/node-types.png" width="442" alt="ファイルや確認の質問、スキルを表示するノード">
</p>

### 別々の会話から素材を組み合わせる

ある会話で決めたキャラクター、別の会話で作った背景や参考画像、さらに別の会話で使ったプロンプトをまとめて参照し、次の制作に取りかかれます。ウィンドウを行き来して、テキストを打ち直したりファイルをコピーしたりする手間が省けます。

即梦（Jimeng）のように @ で素材を指定する。

<p align="center">
  <img src="media/cross-chat.png" width="336" alt="複数の会話にある素材をひとつのプロンプトから参照">
  <img src="media/mention.png" width="271" alt="@ を入力して参考画像を指定">
</p>

#### ノードからドラッグして会話を続ける、または分岐させる

別のアイデアを試したくなったら、キャンバスを離れずに、そのノードから新しいチャットに分岐できます。

<p align="center">
  <img src="media/branch.png" width="420" alt="会話を続けるか、新しいチャットに分岐するかを選ぶ画面">
</p>

### 素材を呼び出して保存する

プロジェクトの成果物やお気に入りのプロンプトをサイドバーから呼び出したり、ライブラリに保存したりできます。サイドバーで Pinterest を開き、参考画像をそのままキャンバスに追加できます。

<p align="center">
  <img src="media/assets.png" width="310" alt="サイドバーでプロジェクトの素材を探す">
  <img src="media/pinterest.png" width="298" alt="キャンバスの横で Pinterest を開く">
</p>

#### プロンプトの挿入・分類・保存

入力欄から保存済みのプロンプトを呼び出し、ワンクリックで挿入できます。独自のカテゴリーを作成したり、プロンプトを追加・削除したりすることもできます。

<p align="center">
  <img src="media/prompts.png" width="268" alt="保存したプロンプトを入力欄に挿入">
  <img src="media/manage-prompts.png" width="335" alt="プロンプトとカテゴリーの管理画面">
</p>

ノードで使ったプロンプトも、ワンクリックでライブラリに保存できます。

<p align="center">
  <img src="media/save-prompt.png" width="440" alt="ノードのプロンプトを保存">
</p>

### 過去の生成結果を編集し直す

会話を長くせずにやり直したいときは、成果物のノードで「再編集」（重新编辑）を選びます。そのときのプロンプトと参考素材が入力欄に戻ります。元の会話でその後の結果を置き換えることも、別の会話に分岐して元の案と比較することもできます。

<p align="center">
  <img src="media/edit-again.png" width="324" alt="元のプロンプトと参考素材を使って再編集">
  <img src="media/compare.png" width="283" alt="画像の比較画面">
</p>

#### 画像や動画を編集・比較する

複数の画像ノードを選択し、右クリックして「画像を比較」（比对图片）を選びます。画像を並べて作風を見比べたり、画面を分割して比較したり、画像を重ねて不透明度を調整したりできます。

画像の切り抜きや動画のトリミングをキャンバス上で行えます。

<p align="center">
  <img src="media/crop-image.png" width="201" alt="画像の切り抜き">
  <img src="media/trim-video.png" width="252" alt="動画のトリミング">
</p>

#### 重要な成果物に印を付けてまとめる

成果物が増えてきたら、採用したものに色付きの枠を付けて目立たせます。「一括整理」（一键整理）を実行すると、同じ色の枠を付けた素材が自動的にグループ化されます。

<p align="center">
  <img src="media/mark.png" width="300" alt="枠の色で成果物に印を付ける">
  <img src="media/group.png" width="215" alt="同じ色でまとめた素材グループ">
</p>

### AI コーチ

コーチノート（教练笔记）には、AI エージェントとどのように制作を進めてきたかが記録されます。複数のプロジェクトでの経験を、次の 4 つの観点から振り返れます。

- **繰り返し起きる課題**　どこでつまずきやすく、何に気をつけるとよいか。
- **最近の成長**　どんな点が改善し、今後も続けたい習慣は何か。
- **エージェントへの伝え方**　意図をより正確に理解し、実行してもらうにはどうすればよいか。
- **効果のあった方法**　何度試しても役に立ち、次回も使える方法は何か。

「成長の振り返り」（成长回顾）では、最近の変化をひと目で確認できます。「すべてのノート」（全部笔记）では、具体的な事例や方法をたどり、次の制作に活かせます。

https://github.com/user-attachments/assets/bc842836-1076-4f17-8ee8-d00f526c87c3

[元の動画をダウンロード（MP4、8.02 MB）](https://github.com/Neverland1007/snapin-canvas/raw/refs/heads/main/docs/media/coach.mp4)

## データと権限、利用量

- **ローカル保存**　ソース版の個人モードでは、プロジェクトを `画布资料/工程`、アップロードした画像を `画布资料/上传图片`、コーチの記録を `画布资料/创作洞察` に保存します。これらは Git の管理対象外です。バックアップの際は、元のファイルや関連する Codex の会話、生成画像も別途保存してください。
- **Codex への送信**　リクエストを送ると、Codex がプロンプトと参照した内容を処理し、利用枠を消費する場合があります。サーバーは `127.0.0.1` でのみ接続を受け付け、ローカルの会話やファイルにアクセスできます。ポートを外部に公開したり、第三者に転送したりしないでください。
- **コーチの自動分析は初期設定でオフです。** 「蕉你做事」→「分析设置」→「同意并开启」で現在のプロジェクトだけに許可します。初回の同意後に時刻が記録された会話のみが対象です。自動マスキングしたテキスト、提案やフィードバックの要約を Codex に送って分析・確認し、ほかの有効なプロジェクトで得た一般的な手法も参考にします。プロジェクトごとに 1 日最大 12 回、利用枠を消費します。画像や添付ファイルは送信しません。固有名詞が残る場合があります。再開時は一時停止中の会話も対象になります。
- **画面の読み取り**　macOS 26 以降の個人モードでは、画面収録の権限を使い、Codex ウィンドウに表示されている入力候補を読み取ることができます。無効にするには `BOARD_PREDICTIONS=0 node server.mjs` で起動してください。

### オプション機能と追加の依存関係

| 機能 | 必要な環境 |
| --- | --- |
| ChatGPT の共有ページの読み込み、Pinterest サイドバー | Google Chrome のインストールが必要です。共有ページは一般にアクセスできる状態にしてください。読み込まれるのはその時点の内容のみで、ChatGPT アカウントの全履歴が同期されることはありません。 |
| ローカルでの背景除去 | macOS 14 以降、Swift、システム標準の Vision フレームワーク。 |
| 画像の拡張 | Python 3、Pillow、NumPy、OpenCV。ローカルでマスク領域を補完する場合は ONNX Runtime も必要です。`python3 scripts/install-expansion-model.py` で LaMa モデルをダウンロードし、検証できます。 |
| ローカルでの 2 倍・4 倍の高解像度化 | Python 3、Pillow、Real-ESRGAN x4plus モデルを含む Upscayl。Upscayl は `/Applications` にインストールしてください。 |
| 音声入力 | 専用のローカル Python 環境、pywhispercpp、OpenCC、Whisper モデル。パスは [server.mjs](../src/backend/server.mjs) の `voiceDir` を参照してください。 |

## よくある質問

**ログインせずに試せますか？**

サンプルの閲覧やローカルでの絞り込みは可能です。実際の会話と生成には Codex へのログインとモデルの利用権限が必要です。

**画面が開かない、または Codex に接続できない場合は？**

ターミナルが開いているか確認してください。既定のポートはソース版が `46287`、インストール版が `46289` です。競合する場合は古いサービスを停止するか `BOARD_PORT` を変更します。別途 CLI を入れた場合は `codex login status` を確認し、`BOARD_CODEX="$(command -v codex)" "$HOME/Applications/Snapin Canvas.command"` で起動できます。

**以前のプロジェクトはどこにありますか？**

インストール版は `~/Library/Application Support/Snapin Canvas/Data/` を使い、ソース版の `画布资料/` は移行しません。サービスを停止してデータフォルダと元の素材をバックアップし、以前の起動方法で開いてください。

**自動分析を使わない場合は？**

オフのままにするか、設定で「暂停主动分析」を選びます。コピーや旧版からの更新時には再度同意が必要です。許可したプロジェクトには機密情報を入力しないでください。

## 開発とテスト

起動用の `server.mjs` はリポジトリのルートにあります。

| ディレクトリ | 内容 |
| --- | --- |
| [src/frontend](../src/frontend) · [src/components](../src/components) | キャンバスの画面、操作、共通コンポーネント。[デザインガイド](design.md)も参照してください。 |
| [src/backend](../src/backend) | ローカルサーバー、プロジェクトの保存、会話の処理 |
| [src/editor](../src/editor) · [scripts](../scripts) | 画像・動画の編集、ローカル処理用スクリプト、ビルドツール |
| [src/coach](../src/coach) · [src/prediction](../src/prediction) | AI コーチと入力候補。[コーチの仕様](coach.md)も参照してください。 |
| [src/integrations](../src/integrations) | Codex、ChatGPT、Pinterest との連携 |
| [assets](../assets) · [docs](./) · [tests](../tests) | 静的リソース、ドキュメント、自動テスト |

リポジトリのルートで次のテストを実行できます。実際の生成リクエストは送信しません。Python のテストをすべて実行するには、Pillow、NumPy、OpenCV、ONNX Runtime、LaMa モデルが必要です。

```sh
npm test
# 画像処理の依存パッケージをインストールした場合のみ実行
python3 scripts/install-expansion-model.py
PYTHONPATH=scripts python3 -B -m unittest discover -s tests -p '*_test.py'
```

ビルド対象のコンポーネントを変更したら、該当するコマンドを実行してください。

```sh
npm run build:reply      # Markdown の返信
npm run build:pin-video  # Pinterest の動画再生
npm run build:clip       # 動画のトリミング
npm run build:bot        # アシスタントのアバターと入力欄のアニメーション
```

不具合を報告する際は、macOS、Node.js、Codex のバージョン、再現手順、期待する結果を記載してください。スクリーンショットやログからは、非公開の会話、ファイルパス、ログイン情報を取り除いてください。セキュリティに関する問題は[セキュリティとプライバシー](../SECURITY.md)を参照してください。

## ライセンス

Snapin Canvas のオリジナルコードには [MIT ライセンス](../LICENSE)を適用しています。ブランドロゴ、サンプル画像、キャラクターイラスト、デモ動画などの素材はコードのライセンス対象外です。第三者のコンポーネントやフォントにはそれぞれのライセンスが適用されます。詳しくは[第三者のライセンスと素材について](../THIRD_PARTY_NOTICES.md)をご覧ください。
