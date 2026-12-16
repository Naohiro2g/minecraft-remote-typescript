**日本語** | [English](README_en.md)

> [!NOTE]
> **言語方針の改訂予定（先行適用）**: 主要ページで英語を対等な入口へ格上げし、英語版（`*_en.md`）への直接リンクを設ける改訂を予定しています。従来の経緯については現行の[言語方針](https://github.com/Naohiro2g/mc-remote-knowledge/blob/main/LANGUAGE_POLICY.md)をご覧ください。

# McRemote TypeScript Starter

TypeScript を初めて触る方でも、**接続設定・サーバー由来定数（`mc_constants.ts`）・建築コード**を分けながら対話的に試せるスタートガイドです。`npm install` やビルドは不要で、リポジトリを取得（または ZIP 展開）した直後から動かせます。

- **環境アダプター（`src/param.ts`）**: 接続先ホスト・ポート・建築原点を持ちます（Git 管理外）。
- **型付き語彙（`src/mc_constants.ts`）**: 初回接続後、明示の同期（`syncStarterConstants`）によりサーバーの `catalog.get` と世界定数から生成します（Git 管理外）。`block`・`blockSpec()` の state 補完/型検査に加え、`dimension` 一覧と dimension ごとの `world_info`（例: `world_info.OVERWORLD.Y_SEA`）を備えます。PC グローバルキャッシュ（`$MCREMOTE_CACHE_DIR` / `$XDG_CACHE_HOME/mcremote` / `~/.cache/mcremote`）は Python・Rust クライアントと共有されます。
- **建築コード**: `MinecraftRemote` インスタンスだけを受け取る形にしておくことで、Paper・`.NET` 箱庭・`Python` 箱庭・公開サーバーへそのまま持ち運べます。

---

## 手順 0. ツールを準備する（初回のみ）

単一バイナリの **Deno** を入れると、TypeScript の直接実行と `deno jupyter --install` による Jupyter カーネル登録の両方をセットアップできます（現在、Ubuntu・Windows 11 の VS Code Jupyter UI での実機動作確認は未了です）。

### Windows 11（PowerShell）

スタートメニューから PowerShell を開き、次の 2 行を実行します（コマンド実行で `deno` 本体と Jupyter カーネル設定を配置します）。

```powershell
irm https://deno.land/install.ps1 | iex
deno jupyter --install
```

`deno` が見つからないと出た場合は、PowerShell（および開いていれば VS Code）を一度閉じて開き直してから `deno jupyter --install` を実行してください（`winget install DenoLand.Deno` でも導入できます）。

### macOS / Linux

```sh
curl -fsSL https://deno.land/install.sh | sh
deno jupyter --install
```

（[mise](https://mise.jdx.dev/) を使っている場合は `mise use -g deno@2 && deno jupyter --install` でも導入できます。）

---

## 手順 1. 接続設定を用意する（初回のみ）

最初に「どこへ繋ぐか」の設定ファイル `src/param.ts` を作成します（Windows PowerShell でも同じ `cp` コマンドが使えます）。

```sh
cd starter
cp src/param.template.ts src/param.ts
```

既定はローカル Paper（`127.0.0.1:25575`）です。`src/param.ts` には代表的な接続先がコメント付きで並んでいるので、使いたい行のコメント（`//`）だけを外して切り替えられます（最新の公開サーバー情報は [mc-remote.com](https://mc-remote.com/) を確認してください。コマンド実行時は `MCREMOTE_HOST` / `MCREMOTE_PORT` 環境変数でも上書きできます）。

```ts
// 1. ローカルの Paper サーバー（既定）
export const HOST = '127.0.0.1';
export const PORT = 25575;

// 2. ローカルの .NET 箱庭 / Python 箱庭
// export const HOST = '127.0.0.1';
// export const PORT = 25585;

// 3. 公式マイクラ箱庭（protocol 24.0.0）
// export const HOST = 'sb.mc-remote.com';
// export const PORT = 25575;

// 4. 公式 .NET 箱庭（protocol 24.0.0）
// export const HOST = 'dotnet-sb.mc-remote.com';
// export const PORT = 25586;
```

---

## 手順 2A. おすすめ入口: Jupyter Notebook で 1 セルずつ試す

VS Code 上の Jupyter（`deno jupyter`）を使うと、**1 度ペアリングした `mc` 接続を保ったまま** 1 セルずつブロック設置や型付きカタログ補完を試せます。

### 1. VS Code で開く

1. VS Code に拡張機能 **「Jupyter」（Microsoft）** と **「Deno」（denoland.vscode-deno）** を入れ、`starter/` フォルダを開きます。
2. [`notebooks/playground.ipynb`](notebooks/playground.ipynb) を開き、右上の「カーネルの選択」を押します。

#### カーネル選択で `Deno` を選ぶ

Jupyter は「ノートブック UI」と「実行カーネル」が分かれており、多くの環境では既定で Python が候補に出ます。VS Code では先頭の「Python 環境...」ではなく **`Jupyter Kernel...` → `Deno`** を選択してください。

#### 上から「すべて実行 (Run All)」はしません

試したいセルだけを上から順に 1 つずつ実行してください。

### 2. ブラウザの JupyterLab で開く場合（`uv` 経由）

```sh
cd starter
uvx --from jupyterlab jupyter lab notebooks/playground.ipynb
```

> [!NOTE]
> - `src/param.ts` や `src/mc_constants.ts` を更新したら、**カーネルを再起動 (Restart)** してから再実行してください（再起動後は `connectStarter()` からやり直します）。長いループを止めたいときはセル横／上部の停止ボタン（■）を使えます。
> - `.ipynb` を誰かと共有したり Git に commit したりする前には、接続先ホスト・ポートやペアリングコマンドの表示が残らないよう、必ず **「すべての出力をクリア (Clear All Outputs)」** を実行してください。
> - VS Code Jupyter UI（Ubuntu / Windows 11）および実サーバー（McRemote・`.NET` 箱庭・`Python` 箱庭）に対する実機確認は未確認です（`deno check` とスクリプト付きピアによる自動検証のみ実施）。

---

## 手順 2B. コマンドラインから `.ts` を直接実行する

```sh
cd starter
deno run -A src/hello.ts
```

> [!TIP]
> [`src/hello.ts`](src/hello.ts) は `connectStarter` や `syncStarterConstants` を使った最短版です。裏側の `connect`・PC 共有キャッシュ・`mc_constants.ts` 生成を 1 ファイルで展開して読みたい場合は [`src/hello2.ts`](src/hello2.ts)（`deno run -A src/hello2.ts`）を見比べてください。

初回は表示された `/mcremote pair NNN-NNN` を Minecraft / 箱庭のチャットで実行します。成功するとチャット送信と `sea_lantern` 設置に続き、`src/mc_constants.ts` と `src/mc_constants.manifest.json` が生成されます。

### 定数補完と型チェックを使って建築する（Python 移植スタイル / TypeScript 流）

`src/mc_constants.ts` が生成されると、`with_constants.ts` で `block.` の補完と `blockSpec()` による state 型チェックが効くようになります（VS Code で候補が出ない場合はコマンドパレットから `Deno: Restart Language Server` を実行してください）。

```sh
deno run -A src/with_constants.ts
```

[`src/with_constants.ts`](src/with_constants.ts) には同じ `MinecraftRemote` を受け取る 2 つの書き方を並べています。

- **`buildLikePython`**: Python の `for` ループや `mc.setBlock(x, y, z, block.GOLD_BLOCK)` をそのまま写せる最短移植スタイル
- **`buildIdiomaticTypeScript`**: オフセット定数配列、`FAST` モード＋`flush()`、`blockSpec(block.GRASS_BLOCK, { snowy: true })` の型検査を使う TypeScript 流スタイル

（リポジトリ開発用の Node.js 24.22.1 でも `node src/hello.ts` / `node src/with_constants.ts` としてビルド無しでそのまま実行できます。）

---

## 設置座標

- `hello` / `playground`（最初）: `(5, y_sea + 5, 5)` に `minecraft:sea_lantern`
- `with_constants`: `(6, yBase, 5)` に `gold_block`、`(7, yBase, 5)` に `grass_block[snowy=true]`、`(6..8, yBase, 7)` に `diamond_block`、`(10, yBase..yBase+2, 5)` に柱
