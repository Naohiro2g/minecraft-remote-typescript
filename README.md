# Minecraft Remote for TypeScript

**🌐 Languages:** **日本語 (SSOT)** | [English](./README_L10N/README.en.md)

> [!NOTE]
> **🌐 言語方針について / Language Policy**
> 本プロジェクトは設計の一次情報（SSOT）と各リポジトリ直下の正本 `README.md` を日本語で維持する一方、公開ホームページ・アプリ・クライアント・各リポジトリの翻訳版 README（`README_L10N/README.<locale>.md`）は英語を基準に多言語展開を順次進めています。方針の詳細や Issue/PR での多言語参加については [言語方針 / Language Policy](https://github.com/Naohiro2g/mc-remote-knowledge/blob/main/LANGUAGE_POLICY.md) をご覧ください。
> *Japanese remains the Single Source of Truth (SSOT) for system design and the canonical root `README.md`, while public surfaces, Apps, Clients, and localized READMEs (`README_L10N/README.<locale>.md`) are rolling out multi-language editions anchored on reviewed English. Multi-language contributions are welcome — see our [Language Policy](https://github.com/Naohiro2g/mc-remote-knowledge/blob/main/LANGUAGE_POLICY.md).*

[マイクラリモコン](https://mc-remote.com/)（Minecraft Remote / mc-remote）のための公式・一般用途 TypeScript クライアントライブラリ（`@mc-remote/client`、Scratch Client とは別の成果物）です。TypeScript や Jupyter Notebook から、最新のマインクラフトや箱庭サーバーの世界を対話的にプログラミング・自動建築できます。

---

## はじめて試す（`starter/` ＋ Jupyter Notebook）

**`npm install` やビルドは不要**です。リポジトリを `git clone`（または GitHub から ZIP ダウンロードして展開）すれば、接続設定（`src/param.ts`）とサーバー由来の型付き定数（`src/mc_constants.ts`）を分離して学べる [`starter/`](starter/README.md) をすぐ動かせます。

### 1. Deno と Jupyter カーネルを入れる（初回のみ）

単一バイナリの **Deno** を入れると、TypeScript の実行環境と `deno jupyter --install` による Jupyter カーネル登録が利用できます（macOS / Linux と詳しい案内は [`starter/README.md`](starter/README.md)）：

```powershell
irm https://deno.land/install.ps1 | iex
deno jupyter --install
```

### 2. 接続設定を用意する

```sh
cd starter
cp src/param.template.ts src/param.ts   # 既定は Paper (25575)。.NET 箱庭 / Python 箱庭や公開サーバーはコメント切替
```

### 3. Jupyter Notebook またはコマンドで動かす

- **Jupyter Notebook（おすすめ）**: VS Code（Jupyter 拡張＋Deno 拡張）で [`starter/notebooks/playground.ipynb`](starter/notebooks/playground.ipynb) を開き、右上のカーネル選択から **`Jupyter Kernel...` → `Deno`** を選んで 1 セルずつ実行します。1 度ペアリングした `mc` を保ったまま、ブロック設置や `mc_constants.ts` の型補完を対話的に試せます。
- **コマンドラインから直接実行**:
  ```sh
  deno run -A src/hello.ts          # 初回接続 & mc_constants.ts を生成（詳細版は hello2.ts）
  deno run -A src/with_constants.ts # 型付き定数補完で建築（Python 移植スタイル / TS 流を並記）
  ```

---

## 現在地

直接 TCP 接続で `hello`・ペアリング・ブロック操作・チャット送信・建築モード切替・カタログ取得と型付き定数生成・`close` まで動作します。

- 対象 protocol は `24.0.0` です。
- 対応メソッド: `world.setBlock`（`DEBUG` / `TRACE` / `FAST`）、`world.getBlock`、`world.setBlocks`（`DEBUG` / `TRACE` / `FAST`）、`world.getBlocks`、`chat.post`（`postToChat`）、`build.setDimension`、`build.setOrigin`、`connection.flush`（`flush`）、`catalog.get`（`getCatalog`）
- `@mc-remote/client/node` の `CatalogCache` で PC グローバルキャッシュ（`$MCREMOTE_CACHE_DIR` → `$XDG_CACHE_HOME/mcremote` → `~/.cache/mcremote`）を Python・Rust クライアントと共有し、`writeTypeScriptConstants` / `syncConstants` で型付き `mc_constants.ts`（`blockSpec()` による state 補完・型検査つき、`dimension` 一覧＋`world_info.OVERWORLD` 形式）を生成できます。
- 受信アイドルタイムアウト（既定 15 分）・TCP keepalive 生存確認・自動再接続に対応しています。
- npm にはまだ公開していません（package 名 `@mc-remote/client` は仮置き、`private: true`）。
- ブラウザ / WebSocket（Bridge 経由）やイベント購読・プレイヤー・エンティティ操作などは今後の実装です。
- **検証済み範囲と実機未確認事項**:
  - 検証済み（`ubuntu-24.04`）: `npm run check`（ESLint・`tsc`・共有 fixture・決定論的ユニットテスト）および `deno check`（`starter/`・`examples/`）。
  - 実機未確認: VS Code 上の `deno jupyter` 対話実行（Ubuntu / Windows 11）、および実サーバー（McRemote・`.NET` 箱庭・`Python` 箱庭）に対する `catalog.get`（`catalogHash`）照合と live pulse（今回の API 拡張分・`starter/` 導線）。

---

## ライブラリとして直接使う（最小コード）

TypeScript のソース（`src/index.ts`）をそのまま Deno 2 や Node.js 24 から import できます。

```ts
import { connect, memoryCredentialStore } from './src/index.ts';

const mc = await connect({
  host: '127.0.0.1',
  port: 25575,
  credentials: memoryCredentialStore(),
  onPairing: ({ command }) => console.log(`Minecraftの中で実行してください: ${command}`),
});

await mc.postToChat('Hello from TypeScript!');
await mc.setBlock(0, 65, 0, 'diamond_block');
await mc.setBlocks(0, 64, 0, 1, 64, 1, 'gold_block', { mode: 'FAST' });
await mc.flush();
console.log(await mc.getBlocks(0, 64, 0, 1, 64, 1));
await mc.close();
```

---

## 開発・検証用の作例（`examples/`）

[`examples/`](examples/) の作例は、接続先のホスト・ポート・座標を環境変数で指定できます。

```bash
# 1ブロック設置・読み戻し・元に戻す（Node.js build 後の利用例）
mise exec -- npm run build
MCREMOTE_HOST=127.0.0.1 mise exec -- node examples/set-and-get-block.mjs

# チャット送信 + 2x1x2 領域設置・読み戻し（MCREMOTE_RESTORE=1 で元へ戻す）
MCREMOTE_HOST=127.0.0.1 MCREMOTE_PORT=25575 MCREMOTE_RESTORE=1 \
  mise exec -- node examples/blocks-and-chat.ts

# ライブサーバーから catalog.get を取得・キャッシュ（--out で mc_constants.ts 出力）
MCREMOTE_HOST=127.0.0.1 MCREMOTE_PORT=25575 \
  mise exec -- node examples/sync-catalog.ts
```

（上記の `.ts` 作例は `deno run -A examples/blocks-and-chat.ts` のように Deno でも実行できます。）

---

## 接続が切れたとき

- 応答は長く待ちます。応答待ちの間に何も届かないまま `responseTimeout`（既定 15 分）を過ぎると、接続を閉じます。
- 接続が切れると、次の呼び出しのときに自動でつなぎ直します。つなぎ直すと、最後に確かめた `dimension` と `origin` を `hello` で戻します。
  - 無効にするには `reconnect: false` を渡します。
  - つなぎ直したことは `onReconnect` で知らせます。
  - pairing が要る場合は、つなぎ直しません。
- `connect()` の pairing の途中で接続が切れたときは、pair code の期限の内なら、新しい接続で承認の確認を続けます。
- 送った命令は、自動では送り直しません。失敗は次の 2 つに分かれ、切断前に送った `FAST` 設置を切断後の `flush()` が保証しないことも `FlushResult.reconnectedSincePreviousFlush` で分かります。

| error | 意味 |
| --- | --- |
| `NotSentError` | 送っていない。つなぎ直せなかった理由は `cause` にある |
| `CompletionUnknownError` | 送った後に接続が切れ、実行されたかどうか分からない |

---

## 開発を始める（コントリビューター向け）

[mise](https://mise.jdx.dev/) を用意し、このリポジトリで次を実行してください。

```bash
mise trust
mise install
mise exec -- npm ci
mise exec -- npm run check
```

Node.js の版は [`mise.toml`](mise.toml) に固定しています。package manager は Node.js 付属の npm、test runner は Node.js 標準の `node:test` です。

| コマンド（`mise exec --` に続ける） | 内容 |
| --- | --- |
| `npm run build` | TypeScript を ESM と型定義へ出力 |
| `npm run lint` | ESLint による静的検査 |
| `npm test` | build 後、共有 fixture と unit test を実行 |
| `npm run check` | lint と test を実行 |

GitHub Actions でも同じ Node.js の版と `npm ci`、`npm run check` を使います。

### 共有 fixture

`test/fixtures/protocol/` は、`minecraft-remote-tooling` の共有 fixture（client bootstrap、protocol `23.2.1`）を固定した commit から copy したもので、MIT License です。取得元と digest は [`SOURCE_ja.md`](test/fixtures/protocol/SOURCE_ja.md) にあり、test が毎回確かめます。

### 設計の正本・関連リンク

- スターター（はじめての方）: [`starter/README.md`](starter/README.md)
- [knowledge の入口（SSOT）](https://github.com/Naohiro2g/mc-remote-knowledge/blob/main/00-hub/INDEX_ja.md)
- [TypeScript Client の範囲と実装開始の前提](https://github.com/Naohiro2g/mc-remote-knowledge/blob/main/17-typescript-client/README_ja.md)
- [Protocol contract](https://github.com/Naohiro2g/mc-remote-knowledge/tree/main/10-protocol)
- 公式サイト: [mc-remote.com](https://mc-remote.com/)

agent の作業手順は [AGENTS.md](AGENTS.md) を参照してください。
