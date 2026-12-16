[日本語](README.md) | **English**

> [!NOTE]
> **Language Policy Update Notice**: We plan to elevate English to an equal entry point on primary pages with direct links to English counterparts (`*_en.md`). See the current [Language Policy](https://github.com/Naohiro2g/mc-remote-knowledge/blob/main/LANGUAGE_POLICY.md) for background.

# Minecraft Remote for TypeScript

Official general-purpose TypeScript client library (`@mc-remote/client`, separate from the Scratch Client) for [Minecraft Remote](https://mc-remote.com/) (`mc-remote`). Write TypeScript scripts or interactive Jupyter notebooks to build and explore in Minecraft or sandbox servers.

---

## Quick Start (`starter/` + Jupyter Notebook)

**No `npm install` or build step is required.** Clone the repository (or download and extract the GitHub ZIP) and jump straight into [`starter/`](starter/README_en.md), which separates connection settings (`src/param.ts`) and server-derived typed constants (`src/mc_constants.ts`) from your building code.

### 1. Install Deno & Register the Jupyter Kernel (Once)

Installing the single-binary **Deno** runtime gives you direct TypeScript execution and built-in Jupyter kernel registration via `deno jupyter --install` (see [`starter/README_en.md`](starter/README_en.md) for macOS / Linux and troubleshooting):

```powershell
irm https://deno.land/install.ps1 | iex
deno jupyter --install
```

### 2. Prepare Connection Settings

```sh
cd starter
cp src/param.template.ts src/param.ts   # Default: local Paper (25575); uncomment lines for .NET / Python / public sandboxes
```

### 3. Run in Jupyter Notebook or CLI

- **Jupyter Notebook (recommended)**: Open [`starter/notebooks/playground.ipynb`](starter/notebooks/playground.ipynb) in VS Code (with the Jupyter and Deno extensions), choose **`Jupyter Kernel...` → `Deno`**, and run one cell at a time. Keep your paired `mc` connection alive across cells while experimenting with `mc_constants.ts` type completion.
- **Direct CLI execution**:
  ```sh
  deno run -A src/hello.ts          # First connection & generate mc_constants.ts (expanded: hello2.ts)
  deno run -A src/with_constants.ts # Build with typed autocomplete (Python-port & TS styles)
  ```

---

## Current Status

Direct TCP supports `hello`, pairing, block operations, chat posting, build modes, catalog sync + typed constant generation, and `close`.

- Target protocol: `24.0.0`.
- Supported methods: `world.setBlock` (`DEBUG` / `TRACE` / `FAST`), `world.getBlock`, `world.setBlocks` (`DEBUG` / `TRACE` / `FAST`), `world.getBlocks`, `chat.post` (`postToChat`), `build.setDimension`, `build.setOrigin`, `connection.flush` (`flush`), `catalog.get` (`getCatalog`).
- `@mc-remote/client/node` provides `CatalogCache` sharing the PC-global cache (`$MCREMOTE_CACHE_DIR` → `$XDG_CACHE_HOME/mcremote` → `~/.cache/mcremote`) with the Python and Rust clients, plus `writeTypeScriptConstants` / `syncConstants` to generate typed `mc_constants.ts` (`blockSpec()` state type-checking, `dimension` registry, and per-dimension `world_info` such as `world_info.OVERWORLD.Y_SEA`).
- Supports receive-idle timeout (15 min default), TCP keepalive liveness checks, and automatic reconnection.
- Not yet published to npm (`@mc-remote/client` is tentative, `private: true`).
- Browser / WebSocket (via Bridge), event polling, player, and entity operations are planned for upcoming slices.
- **Verified vs. Unverified Scope**:
  - Verified (`ubuntu-24.04`): `npm run check` (ESLint, `tsc`, shared conformance fixtures, deterministic unit tests) and `deno check` on `starter/` and `examples/`.
  - Unverified on live targets: interactive `deno jupyter` execution inside VS Code UI (Ubuntu / Windows 11), and live-server `catalog.get` (`catalogHash`) verification / live pulse against McRemote, `.NET` sandbox, and `Python` sandbox for this slice.

---

## Minimal Direct Usage

Import TypeScript sources directly from Deno 2 or Node.js 24 (`src/index.ts`):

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

## Examples (`examples/`)

Target host, port, and coordinates can be configured via environment variables:

```bash
# Single block set, read back, and restore (using built package)
mise exec -- npm run build
MCREMOTE_HOST=127.0.0.1 mise exec -- node examples/set-and-get-block.mjs

# Chat + 2x1x2 setBlocks / getBlocks (set MCREMOTE_RESTORE=1 to restore)
MCREMOTE_HOST=127.0.0.1 MCREMOTE_PORT=25575 MCREMOTE_RESTORE=1 \
  mise exec -- node examples/blocks-and-chat.ts

# Sync catalog.get to PC-global cache (pass --out <dir> to also emit mc_constants.ts)
MCREMOTE_HOST=127.0.0.1 MCREMOTE_PORT=25575 \
  mise exec -- node examples/sync-catalog.ts
```

(The `.ts` examples also run under `deno run -A`.)

---

## Disconnect & Reconnect Behavior

- Pending requests wait patiently; if nothing is received for `responseTimeout` (15 min default) while a request is pending, the connection closes as `CompletionUnknownError`.
- After disconnect, the next call automatically reconnects and restores the last confirmed `dimension` and `origin` via `hello` (disable with `reconnect: false`; observe via `onReconnect`; pairing is never triggered automatically on reconnect).
- If disconnected during `connect()` pairing, polling continues on a new connection until `expiresInSeconds`.
- In-flight commands are never retried automatically: failures distinguish `NotSentError` (never transmitted; see `cause`) from `CompletionUnknownError` (sent before disconnect), and `FlushResult.reconnectedSincePreviousFlush` signals whether prior-connection `FAST` writes are excluded.

---

## Contributor Development

Use [mise](https://mise.jdx.dev/) (Node.js version pinned in [`mise.toml`](mise.toml)) and standard npm / `node:test`:

```bash
mise trust
mise install
mise exec -- npm ci
mise exec -- npm run check
```

| Command (`mise exec -- ...`) | Purpose |
| --- | --- |
| `npm run build` | Compile TypeScript to ESM and `.d.ts` in `dist/` |
| `npm run lint` | Run ESLint |
| `npm test` | Build and run shared conformance fixtures + unit tests |
| `npm run check` | Run lint and test |

### Shared Fixtures & Design SSOT

- Shared fixtures in `test/fixtures/protocol/` are MIT-licensed copies from `minecraft-remote-tooling` (provenance and digests in [`SOURCE_ja.md`](test/fixtures/protocol/SOURCE_ja.md)).
- Starter guide: [`starter/README_en.md`](starter/README_en.md)
- Design SSOT (`mc-remote-knowledge`): [INDEX](https://github.com/Naohiro2g/mc-remote-knowledge/blob/main/00-hub/INDEX_ja.md), [TypeScript Client spoke](https://github.com/Naohiro2g/mc-remote-knowledge/blob/main/17-typescript-client/README_ja.md), [Protocol contract](https://github.com/Naohiro2g/mc-remote-knowledge/tree/main/10-protocol)
- Website: [mc-remote.com](https://mc-remote.com/)
- Agent workflow: [AGENTS.md](AGENTS.md)
