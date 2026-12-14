<img width="100%" alt="HERMES DESKTOP" src="assets/header.webp" />

<br/>
<p align="center">
  <a href="https://discord.gg/HtZNeyJjJ"><img src="https://img.shields.io/badge/Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white" alt="Discord"></a>
  <a href="https://github.com/fathah/hermes-desktop/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-green?style=for-the-badge" alt="License: MIT"></a>
  <a href="https://hermesone.org"><img src="https://img.shields.io/badge/Download-Releases-FF6600?style=for-the-badge" alt="Releases"></a>
<a href="https://github.com/fathah/hermes-desktop/stargazers">
  <img src="https://img.shields.io/github/stars/fathah/hermes-desktop?style=for-the-badge&color=FFD700&label=Stars" alt="Stars">
</a>
  <a href="https://github.com/fathah/hermes-desktop/releases/">
  <img src="https://img.shields.io/github/downloads/fathah/hermes-desktop/total?style=for-the-badge&color=00B496&label=Total%20Downloads" alt="Downloads">
</a>
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ja-JP.md">日本語</a> ·
  <a href="README.es-LATAM.md">Español (LATAM)</a>
</p>

<p align="center">
 <a href="https://www.star-history.com/fathah/hermes-desktop">
  <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/badge?repo=fathah/hermes-desktop&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/badge?repo=fathah/hermes-desktop" />
   <img alt="Star History Rank" src="https://api.star-history.com/badge?repo=fathah/hermes-desktop" />
  </picture>
 </a>
</p>

> **本プロジェクトは現在も活発に開発中です。** 機能は変更される可能性があり、一部が動作しなくなることもあります。問題に遭遇した場合や、アイデアがある場合は[Issue を作成してください](https://github.com/fathah/hermes-desktop/issues)。コントリビューションも歓迎しています！

Hermes One は、[Hermes Agent](https://github.com/NousResearch/hermes-agent)（ツール使用、マルチプラットフォームメッセージング、クローズドな学習ループを備えた、自己改善型 AI アシスタント）のインストール・設定・チャットを行うための、コミュニティがメンテナンスするネイティブデスクトップアプリです。

CLI を手作業で管理する代わりに、本アプリではインストール、プロバイダのセットアップ、日常的な利用までを一箇所でガイドします。公式の Hermes インストールスクリプトを使用し、Hermes を `~/.hermes` に保存し、チャット、セッション、プロファイル、メモリ、スキル、ツール、スケジューリング、メッセージングゲートウェイなどを GUI で操作できます。

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/D1D41ZEKFO)

## スポンサー

> [ここに掲載をご希望の方はこちら](mailto:fathah@hermesone.org)

<details open>
<summary>クリックで折りたたむ</summary>
<br/>
<table>

<tr>
<td width="180"><a href="https://www.greptile.com/?utm_source=hermes-desktop"><img src="assets/partners/greptile.webp" alt="Greptile" width=""></a></td>
<td> <a href="https://www.greptile.com/?utm_source=hermes-desktop">Greptile</a> は AI コードレビューツールです。コードベース全体のコンテキストを踏まえてプルリクエストをレビュー・テストし、バグの検出やリグレッションの指摘を行い、すべての PR に自動でインラインレビューコメントを残します。 </td>
</tr>

</table>

</details>

## インストール

<a href="https://hermesone.org"><img width="380" alt="Download Now" src="previews/download.webp" /></a>

お使いの OS 向けのデスクトップアプリを [hermesone.org](https://hermesone.org) または [GitHub Releases](https://github.com/fathah/hermes-desktop/releases) からダウンロードしてください。`npm install hermes-desktop` はデスクトップアプリのインストール方法としてサポートされていません。

開発モードでアプリを実行するには、このリポジトリをクローンし、[コントリビューションガイド](CONTRIBUTING.md#getting-started)に従ってください。そこに記載されている `npm install` の手順は、ソースのチェックアウト内に依存関係をインストールするためのものです。

<details>
<summary>Windows</summary>
<br/>

> **Windows ユーザーへ:** インストーラはコード署名されていません。初回起動時に Windows SmartScreen の警告が表示されます。「詳細情報」→「実行」をクリックしてください。

> **WSL ユーザーへ:** インストーラが `Switching to root user to install dependencies...` で停止する場合、Playwright が sudo パスワードを待っていますが、読み取るための TTY がありません。インストール中だけパスワードなしの sudo を許可し、完了後に元へ戻してください。
>
> ```bash
> echo "$USER ALL=(ALL) NOPASSWD: ALL" | sudo tee /etc/sudoers.d/hermes-install
> # …インストーラを再実行し、完了したら:
> sudo rm /etc/sudoers.d/hermes-install
> ```
>
> [#109](https://github.com/fathah/hermes-desktop/issues/109) で追跡しています。

</details>

<details>
<summary>Fedora (RPM)</summary>
<br/>

```bash
sudo dnf install ./hermes-desktop-<version>.rpm
```

> **Fedora ユーザーへ:** `.rpm` は GPG 署名されていません。署名検証を強制する設定の場合は、インストールコマンドに `--nogpgcheck` を追加してください。`.rpm` ビルドは自動アップデートに対応していません（`electron-updater` の制約）。アップデートする場合は新しい `.rpm` を再インストールしてください。

</details>

## プレビュー

<table>
<tr>
<td width="50%" align="center"><b>Chat</b><br/><img width="100%" alt="Chat" src="previews/chat.png" /></td>
<td width="50%" align="center"><b>Profiles</b><br/><img width="100%" alt="Profiles" src="previews/profiles.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>Models</b><br/><img width="100%" alt="Models" src="previews/models.png" /></td>
<td width="50%" align="center"><b>Providers</b><br/><img width="100%" alt="Providers" src="previews/providers.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>Tools</b><br/><img width="100%" alt="Tools" src="previews/tools.png" /></td>
<td width="50%" align="center"><b>Discover</b><br/><img width="100%" alt="Skills" src="previews/discover.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>Schedules</b><br/><img width="100%" alt="Schedules" src="previews/schedules.png" /></td>
<td width="50%" align="center"><b>Gateway</b><br/><img width="100%" alt="Gateway" src="previews/gateway.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>Persona</b><br/><img width="100%" alt="Persona" src="previews/persona.png" /></td>
<td width="50%" align="center"><b>Kanban</b><br/><img width="100%" alt="Kanban" src="previews/kanban.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>Office</b><br/><img width="100%" alt="Office" src="previews/office.png" /></td>
<td width="50%" align="center"><b>Settings</b><br/><img width="100%" alt="Settings" src="previews/settings.png" /></td>
</tr>
</table>

## 機能

- **初回起動時のガイド付きインストール** — Hermes Agent のインストールを進捗表示と依存関係解決付きで案内します
- **ローカル / リモートバックエンド** — Hermes をローカル (`127.0.0.1:8642`) で実行するか、URL + API キーを使ってリモートの Hermes API サーバーに接続できます
- **マルチプロバイダ対応** — OpenRouter, Anthropic, OpenAI, Google (Gemini), xAI (Grok), Nous Portal, Qwen, MiniMax, Hugging Face, Groq、そしてローカルの OpenAI 互換エンドポイント (LM Studio, Atomic Chat, Rapid-MLX, Ollama, vLLM, llama.cpp)
- **ストリーミングチャット UI** — SSE ストリーミング、ツール進捗インジケータ、Markdown レンダリング、シンタックスハイライト対応
- **トークン使用量のトラッキング** — プロンプト / 出力トークン数とコストをチャットフッターにリアルタイム表示。`/usage` スラッシュコマンドも利用可能
- **22 種類のスラッシュコマンド** — `/new`, `/clear`, `/fast`, `/web`, `/image`, `/browse`, `/code`, `/shell`, `/usage`, `/help`, `/tools`, `/skills`, `/model`, `/memory`, `/persona`, `/version`, `/compact`, `/compress`, `/undo`, `/retry`, `/debug`, `/status` など
- **セッション管理** — 全文検索 (SQLite FTS5)、日付別の履歴表示、会話の再開と横断検索
- **プロファイル切り替え** — Hermes 環境を分離した状態で作成・削除・切り替え可能
- **14 のツールセット** — Web、ブラウザ、ターミナル、ファイル、コード実行、ビジョン、画像生成、TTS、スキル、メモリ、セッション検索、Clarify、Delegation、MoA、タスクプランニング
- **メモリシステム** — メモリエントリの閲覧 / 編集、ユーザープロファイルメモリ、容量トラッキング、検出可能なメモリプロバイダ (Honcho, Hindsight, Mem0, RetainDB, Supermemory, ByteRover) に対応
- **ペルソナエディタ** — エージェントの SOUL.md パーソナリティを編集・リセット可能
- **保存済みモデル** — プロバイダごとのモデル設定を CRUD で管理
- **スケジュールタスク** — 分単位 / 時間単位 / 日単位 / 週単位 / カスタム cron に対応する cron ジョブビルダー（15 種類の配信先）
- **16 種類のメッセージングゲートウェイ** — Telegram, Discord, Slack, WhatsApp, Signal, Matrix, Mattermost, Email (IMAP/SMTP), SMS (Twilio/Vonage), iMessage (BlueBubbles), DingTalk, Feishu/Lark, WeCom, WeChat (iLink Bot), Webhooks, Home Assistant
- **Hermes Office (Claw3d)** — ビジュアルな 3D インターフェース。開発サーバーとアダプタの管理機能を備える
- **バックアップ、インポート、デバッグダンプ** — 設定画面からデータの完全なバックアップ / リストアとシステム診断が可能
- **ログビューア** — ゲートウェイとエージェントのログを設定画面から直接閲覧
- **自動アップデーター** — electron-updater を使ったアップデートチェックとインストール
- **i18n 対応** — 全画面に対応する英語ロケールを含む国際化フレームワーク。コミュニティ翻訳の受け入れ準備済み
- **テストスイート** — SSE パーサ、IPC ハンドラ、preload API サーフェス、インストーラユーティリティ、定数バリデーションを Vitest で検証

## 動作の仕組み

初回起動時、アプリは次の手順で動作します。

1. Hermes を**ローカル**で動かすか、**リモート**の Hermes API サーバーに接続するかを尋ねます。
2. **ローカルモード:** `~/.hermes` に Hermes が既にインストールされているかを確認します。なければ、依存関係 (Git, uv, Python 3.11+) を解決しつつ公式インストーラを実行します。
3. **リモートモード:** リモート API の URL と API キーを入力させ、接続を検証し、ローカルインストールをスキップします。
4. API プロバイダまたはローカルモデルのエンドポイントを尋ねます。
5. プロバイダ設定と API キーを Hermes の設定ファイルに保存します。
6. セットアップが完了するとメインのワークスペースを起動します。

ローカルモードでは、チャットリクエストは `http://127.0.0.1:8642` 経由で SSE ストリーミングされます。リモートモードでは、設定したリモート URL に対して同じストリーミングプロトコルで通信します。デスクトップアプリはストリームをリアルタイムで解析し、ツール進捗、Markdown コンテンツ、トークン使用量を順次レンダリングします。

## 画面構成

| 画面          | 説明                                                                                          |
| ------------- | --------------------------------------------------------------------------------------------- |
| **Chat**      | ストリーミング会話 UI。スラッシュコマンド、ツール進捗、トークントラッキングに対応             |
| **Sessions**  | 過去の会話の閲覧、検索、再開                                                                  |
| **Agents**    | Hermes プロファイルの作成、削除、切り替え                                                     |
| **Skills**    | バンドル済み / インストール済みスキルの閲覧、インストール、管理                               |
| **Models**    | プロバイダごとに保存されたモデル設定の管理                                                    |
| **Memory**    | メモリエントリとユーザープロファイルの閲覧 / 編集、メモリプロバイダの設定                     |
| **Soul**      | アクティブなプロファイルのペルソナ (SOUL.md) を編集                                           |
| **Tools**     | 個別のツールセットを有効化 / 無効化                                                           |
| **Schedules** | 配信先付きの cron ジョブを作成・管理                                                          |
| **Gateway**   | メッセージングプラットフォーム統合の設定と制御                                                |
| **Office**    | Claw3d ビジュアルインターフェースのセットアップと管理                                         |
| **Settings**  | プロバイダ設定、認証情報プール、バックアップ / インポート、ログビューア、ネットワーク、テーマ |

## 対応プロバイダ

### スポンサー

| プロバイダ      | 備考                                                                                                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Atlas Cloud** | OpenAI 互換ゲートウェイ — DeepSeek、Qwen、GLM、Kimi、MiniMax など ([atlascloud.ai](https://www.atlascloud.ai/?utm_source=github&utm_medium=link&utm_campaign=hermes-desktop)) |

### LLM プロバイダ

| プロバイダ          | 備考                                           |
| ------------------- | ---------------------------------------------- |
| **OpenRouter**      | 単一 API で 200 以上のモデルを利用可能（推奨） |
| **Anthropic**       | Claude に直接アクセス                          |
| **OpenAI**          | GPT に直接アクセス                             |
| **Google (Gemini)** | Google AI Studio                               |
| **xAI (Grok)**      | Grok モデル                                    |
| **Nous Portal**     | 無料枠あり                                     |
| **Qwen**            | QwenAI モデル                                  |
| **MiniMax**         | グローバル / 中国向けエンドポイント            |
| **Hugging Face**    | HF Inference 経由で 20 以上のオープンモデル    |
| **Groq**            | 高速推論 (Voice/STT)                           |
| **Local/Custom**    | 任意の OpenAI 互換エンドポイント               |

LM Studio、Atomic Chat、Rapid-MLX、Ollama、vLLM、llama.cpp 用のローカルプリセットが付属しています。

### メッセージングプラットフォーム

Telegram、Discord、Slack、WhatsApp、Signal、Matrix/Element、Mattermost、Email (IMAP/SMTP)、SMS (Twilio & Vonage)、iMessage (BlueBubbles)、DingTalk、Feishu/Lark、WeCom、WeChat (iLink Bot)、Webhooks、Home Assistant。

### ツール統合

Exa Search、Parallel API、Tavily、Firecrawl、FAL.ai (画像生成)、Honcho、Browserbase、Weights & Biases、Tinker。

## 初回セットアップ

アプリを初めて開くと、既存の Hermes インストールを検出するか、インストールを提案します。

UI でサポートされているセットアップパス:

- `OpenRouter`
- `Anthropic`
- `OpenAI`
- OpenAI 互換 base URL を使った `Local LLM`

以下のローカルプリセットが付属しています。

- LM Studio
- Atomic Chat
- Rapid-MLX
- Ollama
- vLLM
- llama.cpp

Hermes のファイルは以下の場所で管理されます。

- `~/.hermes`
- `~/.hermes/.env`
- `~/.hermes/config.yaml`
- `~/.hermes/hermes-agent`
- `~/.hermes/profiles/` — 名前付きプロファイルディレクトリ
- `~/.hermes/state.db` — セッション履歴データベース
- `~/.hermes/cron/jobs.json` — スケジュールタスク

## シークレットプロバイダ

デフォルトでは、API キーは `~/.hermes/.env` に保存されます（**env** プロバイダ）。設定は不要です。これは従来の動作とバイト単位で同一であり、何も変わりません。

キーを平文の `.env` に置きたくない場合は、オプトインの **command** プロバイダを使うと、設定したヘルパーコマンドを実行してキーを解決できます。

- MiniMax の音声機能などでキーを直接取得する場合は、最初に `process.env`、次に設定済みのプロバイダを参照します。**env** プロバイダはプロファイルの `.env` を読み取り、**command** プロバイダはヘルパーの出力を読み取ります。
- ローカルゲートウェイと TUI ゲートウェイのモデルキーでは、プロファイルの `.env` に値があればプロセス環境変数より優先されます。CLI フォールバックでは、プロセス環境変数、プロファイルの `.env` の順に参照します。いずれも不足するキーはヘルパーの dotenv 出力で補います。

キーごとのヘルパーは直接取得に使います。要求されたキー名は `$HERMES_SECRET_KEY` として渡されます。

```yaml
# ~/.hermes/config.yaml
secrets:
  provider: command
  command: secret-tool lookup hermes "$HERMES_SECRET_KEY"
```

ゲートウェイ起動時や CLI フォールバックでモデルキーを渡すには、`HERMES_SECRET_KEY` が空のときにヘルパーが `KEY=VALUE` 形式の行を出力する必要があります。たとえば、vault から dotenv ファイルを tmpfs に展開できます。

```yaml
secrets:
  provider: command
  command: "cat /run/user/1000/hermes-secrets.env"
```

直接取得の際は、ヘルパーの標準出力に単一の値または `KEY=VALUE` 形式の行を含められます。同じヘルパーで直接取得とリストモードの両方に対応できます。

### Vault / シークレットマネージャーとの連携（TPM 不要）

`command` プロバイダは **vault に依存しません**。設定されたヘルパーを実行し、その標準出力を読み取るだけです。シークレットストアとやり取りする必要があるのはヘルパーだけです。TPM で保護されたキーファイルがなくても、以下のいずれも Hermes のコードを変更せずに利用できます。

- **KeePassXC（パスワードのみの DB、キーファイルなし）:** `secrets.command` に小さな `kpxc-export.sh` スクリプトを指定します。このスクリプトで `keepassxc-cli ls ~/secrets/hermes.kdbx <<<"$KPXC_PASSWORD"` を実行し、該当グループを dotenv 形式で出力します。マスターパスワードはセッションごとに一度ユーザーに尋ねます。
- **パスフレーズで保護された鍵を使う GnuPG。** Hermes はヘルパーの標準入力にデータを渡しません。`secrets.command` には、安全な保存先からパスフレーズを取得して GnuPG にパイプで渡す非対話型のラッパーを指定します。次の例では、ロック解除済みの libsecret キーリングに `hermes=gpg-passphrase` として保存したパスフレーズを使います。パスフレーズはコマンドライン引数に含めず、復号後のファイルは dotenv 形式にしてください。

  ```sh
  #!/bin/sh
  secret-tool lookup hermes gpg-passphrase |
    gpg --batch --pinentry-mode loopback --passphrase-fd 0 \
      --decrypt "$HOME/.keys/api-keys.gpg"
  ```
- **`pass`（標準的な Unix パスワードマネージャー）:** キーごとのヘルパーなら `command: "pass show hermes/$HERMES_SECRET_KEY"`、dotenv ダンプなら小さなラッパースクリプトを使います。
- **`secret-tool`（libsecret / GNOME Keyring）:** `secret-tool lookup hermes "$HERMES_SECRET_KEY"`（上記のキーごとの例と同じです）。
- **Bitwarden CLI:** `bw get item "$HERMES_SECRET_KEY" | jq -r .notes`（セッション内で `bw unlock` を実行した後）。
- **1Password CLI:** `op read "op://vault/$HERMES_SECRET_KEY/credential"`。
- **ユーザーが権限を管理するプレーンな env ファイル:** `command: "cat ~/.config/hermes/secrets.env"`。ファイルは `chmod 600` にし、自分のユーザーが所有するようにします。vault ほど安全ではありませんが、誰でも読める `.env` よりは安全です。

プロバイダは TPM、FIDO2、スマートカード、プラットフォームのキーチェーンに依存しません。

セキュリティモデル:

- コマンド文字列はユーザー自身の設定であり、`.env` と同じ信頼レベルです。`/bin/sh -c` 経由で実行されるため、command プロバイダは POSIX 環境（Linux / macOS）専用です。Windows では env プロバイダのままです。
- ヘルパーはプロセスの環境変数と `HERMES_SECRET_KEY` を継承します。キー名はデータとして渡され、シェル文字列に埋め込まれることはありません。
- 3 秒の厳格なタイムアウト（解決はメインプロセス上で同期的に行われるため、ヘルパーは高速かつ非対話的にしてください）、1 MiB の出力上限があり、標準エラー出力は破棄されます。
- 解決された値がログに記録されたりディスクに書き込まれたりすることはありません。失敗した場合は「キー未設定」として扱われ、終了コード / シグナルのみがログに記録されます。
- ゲートウェイ起動時のブロードキャストでは、キーごとのヘルパーをループで呼び出すのではなく、`list()` を 1 回だけ呼び出します。

実装の正: [`src/main/secrets/`](src/main/secrets/)。

## 補足

- 本デスクトップアプリはエージェントの動作やツール実行を上流の Hermes Agent プロジェクトに依存しています。
- 内蔵インストーラは公式の Hermes インストールスクリプトを `--skip-setup` 付きで実行し、その後 GUI でプロバイダ設定を完了します。
- ローカルモデルプロバイダには API キーは不要ですが、互換サーバーが事前に起動している必要があります。
- コントリビューションガイドに記載されている npm コマンドは、ソースのチェックアウトにおける依存関係と開発ワークフロー向けのものです。

## コントリビューション

コントリビューションを歓迎します！始め方は[コントリビューションガイド](CONTRIBUTING.md)をご覧ください。どこから手を付ければよいか分からない場合は、[Open Issues](https://github.com/fathah/hermes-desktop/issues) を確認してください。バグを見つけた、または機能要望がある場合は [Issue を作成してください](https://github.com/fathah/hermes-desktop/issues/new)。

## 関連プロジェクト

このリポジトリは **Nous Research** とは無関係です。コミュニティがメンテナンスするプロジェクトです。

コアエージェント、ドキュメント、CLI ワークフローについては、Hermes Agent 本体のリポジトリを参照してください。

- https://github.com/NousResearch/hermes-agent
