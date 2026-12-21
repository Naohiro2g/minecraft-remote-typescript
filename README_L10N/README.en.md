# Minecraft Remote for TypeScript

**🌐 Languages:** [日本語 (SSOT)](../README.md) | **English**

> [!NOTE]
> **🌐 Language Policy**
> This repository maintains its canonical root [README.md](../README.md) in Japanese as the Single Source of Truth (SSOT) for system design, while localized README editions (`README_L10N/README.<locale>.md`) are rolling out anchored on reviewed English. Multi-language contributions in Issues and Pull Requests are always welcome — see our [Language Policy](https://github.com/Naohiro2g/mc-remote-knowledge/blob/main/LANGUAGE_POLICY.md) for details.

General-purpose TypeScript Client library (`@mc-remote/client`, separate from the Scratch Client) for [mc-remote (Minecraft Remote)](https://mc-remote.com/). Programmatically build and automate structures interactively in modern Minecraft or Sandbox servers using TypeScript or Jupyter Notebook.

---

## Quick Start (`starter/` + Jupyter Notebook)

**No `npm install` or build step is required.** Clone the repository (or download and extract the GitHub ZIP) and run [`starter/`](../starter/README_en.md), which separates connection settings (`src/param.ts`) and server-derived typed constants (`src/mc_constants.ts`) from your Build Code.

### 1. Install Deno & Register the Jupyter Kernel (Once)

Installing the single-binary **Deno** runtime gives you a TypeScript runtime and Jupyter kernel registration via `deno jupyter --install` (see [`starter/README_en.md`](../starter/README_en.md) for macOS / Linux instructions and details):

```powershell
irm https://deno.land/install.ps1 | iex
deno jupyter --install
```

### 2. Prepare Connection Settings

```sh
cd starter
cp src/param.template.ts src/param.ts   # Default: Paper (25575); uncomment lines for .NET Sandbox / Python Sandbox / Public Sandboxes
```

### 3. Run in Jupyter Notebook or CLI

- **Jupyter Notebook (recommended)**: Open [`starter/notebooks/playground.ipynb`](../starter/notebooks/playground.ipynb) in VS Code (with the Jupyter and Deno extensions), select **`Jupyter Kernel...` → `Deno`** in the top-right kernel picker, and run one cell at a time. Keep your paired `mc` connection alive across cells while trying block placement and `mc_constants.ts` type completion.
- **Run directly from the command line**:
  ```sh
  deno run -A src/hello.ts          # First connection & generate mc_constants.ts (expanded: hello2.ts)
  deno run -A src/with_constants.ts # Build with typed constant completion (Python-port & TS styles)
  ```

---

## Current Status

Direct TCP supports `hello`, Pairing, block operations, chat posting, build mode switching, catalog retrieval with typed constant generation, and `close`.

- Target protocol: `24.0.0`.
- Supported methods: `world.setBlock` (`DEBUG` / `TRACE` / `FAST`), `world.getBlock`, `world.setBlocks` (`DEBUG` / `TRACE` / `FAST`), `world.getBlocks`, `chat.post` (`postToChat`), `build.setDimension`, `build.setOrigin`, `connection.flush` (`flush`), `catalog.get` (`getCatalog`).
- `@mc-remote/client/node` provides `CatalogCache` sharing the PC-global cache (`$MCREMOTE_CACHE_DIR` → `$XDG_CACHE_HOME/mcremote` → `~/.cache/mcremote`) with the Python and Rust Clients, and `writeTypeScriptConstants` / `syncConstants` to generate typed `mc_constants.ts` (with `blockSpec()` state completion and type checking, `dimension` list + `world_info.OVERWORLD` shape).
- Supports receive-idle timeout (15 min default), TCP keepalive liveness checks, and automatic reconnection.
- Not yet published to npm (`@mc-remote/client` package name is tentative, `private: true`).
- Browser / WebSocket (via Bridge), event subscriptions, and player / entity operations are planned for future slices.
- **Verified vs. Unverified Scope**:
  - Verified (`ubuntu-24.04`): `npm run check` (ESLint, `tsc`, shared fixtures, deterministic unit tests) and `deno check` (`starter/` and `examples/`).
  - Unverified on live targets: interactive `deno jupyter` execution in VS Code UI (Ubuntu / Windows 11), and live-server `catalog.get` (`catalogHash`) verification and live pulse against McRemote, `.NET Sandbox`, and `Python Sandbox` (covering the API extensions and `starter/` flow in this slice).

---

## Minimal Direct Usage

Import TypeScript sources (`src/index.ts`) directly from Deno 2 or Node.js 24:

```ts
import { connect, memoryCredentialStore } from './src/index.ts';

const mc = await connect({
  host: '127.0.0.1',
  port: 25575,
  credentials: memoryCredentialStore(),
  onPairing: ({ command }) => console.log(`Run in Minecraft: ${command}`),
});

await mc.postToChat('Hello from TypeScript!');
await mc.setBlock(0, 65, 0, 'diamond_block');
await mc.setBlocks(0, 64, 0, 1, 64, 1, 'gold_block', { mode: 'FAST' });
await mc.flush();
console.log(await mc.getBlocks(0, 64, 0, 1, 64, 1));
await mc.close();
```

---

## Development & Verification Examples (`examples/`)

The examples in [`examples/`](../examples/) accept target host, port, and coordinates via environment variables:

```bash
# Set, read back, and restore a single block (using Node.js build output)
mise exec -- npm run build
MCREMOTE_HOST=127.0.0.1 mise exec -- node examples/set-and-get-block.mjs

# Chat post + 2x1x2 region setBlocks / getBlocks (set MCREMOTE_RESTORE=1 to restore)
MCREMOTE_HOST=127.0.0.1 MCREMOTE_PORT=25575 MCREMOTE_RESTORE=1 \
  mise exec -- node examples/blocks-and-chat.ts

# Fetch and cache catalog.get from a live server (pass --out <dir> to emit mc_constants.ts)
MCREMOTE_HOST=127.0.0.1 MCREMOTE_PORT=25575 \
  mise exec -- node examples/sync-catalog.ts
```

(The `.ts` examples above can also be run directly with Deno, e.g., `deno run -A examples/blocks-and-chat.ts`.)

---

## Disconnect & Reconnect Behavior

- Pending requests wait patiently; if nothing arrives within `responseTimeout` (15 min default) while waiting for a response, the connection is closed.
- After a disconnect, the next call automatically reconnects and restores the last confirmed `Dimension` and `Build Origin` via `hello`.
  - Pass `reconnect: false` to disable automatic reconnection.
  - Observe reconnects via `onReconnect`.
  - If Pairing is required, it never reconnects automatically.
- If disconnected during `connect()` Pairing, Pair Code polling continues on a new connection as long as the Pair Code has not expired.
- Previously sent commands are never retried automatically. Failures fall into two categories, and `FlushResult.reconnectedSincePreviousFlush` indicates whether `flush()` after a reconnect excludes `FAST` writes sent before the disconnect:

| Error | Meaning |
| --- | --- |
| `NotSentError` | Not sent; see `cause` for why reconnection failed |
| `CompletionUnknownError` | Disconnected after sending; whether it executed is unknown |

---

## Contributor Development

Install [mise](https://mise.jdx.dev/) and run the following in this repository:

```bash
mise trust
mise install
mise exec -- npm ci
mise exec -- npm run check
```

The Node.js version is pinned in [`mise.toml`](../mise.toml). The package manager is npm (bundled with Node.js), and the test runner is Node.js built-in `node:test`.

| Command (after `mise exec --`) | Purpose |
| --- | --- |
| `npm run build` | Compile TypeScript to ESM and type declarations |
| `npm run lint` | Run ESLint static checks |
| `npm test` | Build and run shared fixtures and unit tests |
| `npm run check` | Run lint and test |

GitHub Actions uses the same Node.js version, `npm ci`, and `npm run check`.

### Shared Fixtures

`test/fixtures/protocol/` contains MIT-licensed copies of shared fixtures (client bootstrap, protocol `23.2.1`) from `minecraft-remote-tooling` at a pinned commit. Provenance and digests are recorded in [`SOURCE_ja.md`](../test/fixtures/protocol/SOURCE_ja.md) and verified on every test run.

### Design SSOT & Related Links

- Starter (for beginners): [`starter/README_en.md`](../starter/README_en.md)
- [Knowledge Hub Entry (SSOT)](https://github.com/Naohiro2g/mc-remote-knowledge/blob/main/00-hub/INDEX_ja.md)
- [TypeScript Client Scope & Implementation Prerequisites](https://github.com/Naohiro2g/mc-remote-knowledge/blob/main/17-typescript-client/README_ja.md)
- [Protocol Contract](https://github.com/Naohiro2g/mc-remote-knowledge/tree/main/10-protocol)
- Website: [mc-remote.com](https://mc-remote.com/)

For agent workflow instructions, see [AGENTS.md](../AGENTS.md).

> *Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.*
