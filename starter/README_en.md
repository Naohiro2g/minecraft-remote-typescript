[日本語](README.md) | **English**

> [!NOTE]
> **Language Policy Update Notice**: We plan to elevate English to an equal entry point on primary pages with direct links to English counterparts (`*_en.md`). See the current [Language Policy](https://github.com/Naohiro2g/mc-remote-knowledge/blob/main/LANGUAGE_POLICY.md) for background.

# McRemote TypeScript Starter

An interactive starter kit for TypeScript beginners that separates **connection settings (`src/param.ts`), server-derived typed constants (`src/mc_constants.ts`), and building code**. No `npm install` or build step is required—it runs straight from a repository clone or extracted ZIP archive.

- **Environment adapter (`src/param.ts`)**: Holds host, port, and build origin (gitignored).
- **Typed vocabulary (`src/mc_constants.ts`)**: Generated on first connection via explicit `syncStarterConstants` from `catalog.get` and hello world constants (gitignored), providing `block` autocomplete, `blockSpec()` state type-checking, the `dimension` list, and per-dimension `world_info` (e.g., `world_info.OVERWORLD.Y_SEA`). Shares the PC-global cache (`$MCREMOTE_CACHE_DIR` / `$XDG_CACHE_HOME/mcremote` / `~/.cache/mcremote`) with Python and Rust clients.
- **Building code**: Functions accepting only `MinecraftRemote` stay portable across Paper, local `.NET` / `Python` sandboxes, and public sandbox servers.

---

## Step 0. Install Deno (Once per PC)

Installing the single-binary **Deno** runtime sets up direct TypeScript execution and registers its built-in Jupyter kernel via `deno jupyter --install` (interactive VS Code Jupyter UI verification on Ubuntu / Windows 11 is still unverified on live machines).

### Windows 11 (PowerShell)

Open PowerShell and run these two commands:

```powershell
irm https://deno.land/install.ps1 | iex
deno jupyter --install
```

If `deno` is not recognized yet, close and reopen PowerShell (and VS Code if open), then run `deno jupyter --install` (alternatively `winget install DenoLand.Deno`).

### macOS / Linux

```sh
curl -fsSL https://deno.land/install.sh | sh
deno jupyter --install
```

(If you use [mise](https://mise.jdx.dev/), `mise use -g deno@2 && deno jupyter --install` also works.)

---

## Step 1. Create Connection Settings (Once)

Create `src/param.ts` from the template (`cp` works in Windows PowerShell as well):

```sh
cd starter
cp src/param.template.ts src/param.ts
```

The default points to a local Paper server (`127.0.0.1:25575`). Uncomment the target you want in `src/param.ts` (check [mc-remote.com](https://mc-remote.com/) for the latest public server addresses; `MCREMOTE_HOST` / `MCREMOTE_PORT` environment variables override them at runtime):

```ts
// 1. Local Paper server (default)
export const HOST = '127.0.0.1';
export const PORT = 25575;

// 2. Local .NET sandbox / Python sandbox
// export const HOST = '127.0.0.1';
// export const PORT = 25585;

// 3. Official Minecraft sandbox (protocol 24.0.0)
// export const HOST = 'sb.mc-remote.com';
// export const PORT = 25575;

// 4. Official .NET sandbox (protocol 24.0.0)
// export const HOST = 'dotnet-sb.mc-remote.com';
// export const PORT = 25586;
```

---

## Step 2A. Recommended: Run Cell-by-Cell in Jupyter Notebook

With Deno's built-in Jupyter kernel (`deno jupyter`), you can keep a paired `mc` session alive across cells and iterate on builds interactively.

### 1. Open in VS Code

1. Install the **Jupyter** (Microsoft) and **Deno** (`denoland.vscode-deno`) extensions, then open the `starter/` folder.
2. Open [`notebooks/playground.ipynb`](notebooks/playground.ipynb) and click **Select Kernel** in the top-right.
3. Choose **`Jupyter Kernel...` → `Deno`** (not a Python environment).
4. **Do not click "Run All"** — execute cells one at a time as you experiment.

### 2. Optional: Browser JupyterLab via `uv`

```sh
cd starter
uvx --from jupyterlab jupyter lab notebooks/playground.ipynb
```

> [!NOTE]
> - Whenever you edit `src/param.ts` or regenerate `src/mc_constants.ts`, **Restart the Kernel** before re-running cells (and re-run the `connectStarter()` cell). Use the stop button (`■`) to interrupt long loops.
> - **Before sharing or committing** `.ipynb` files, always run **Clear All Outputs** so connection hosts, ports, and pairing commands are not left saved inside cell outputs.
> - Interactive VS Code Jupyter UI runs (Ubuntu / Windows 11) and live server runs (McRemote / `.NET` sandbox / `Python` sandbox) are not yet verified on live targets; checks so far use `deno check` and scripted local peers.

---

## Step 2B. Run `.ts` Directly from the CLI

```sh
cd starter
deno run -A src/hello.ts
```

> [!TIP]
> [`src/hello.ts`](src/hello.ts) uses the starter helpers (`connectStarter`, `syncStarterConstants`). Compare with [`src/hello2.ts`](src/hello2.ts) (`deno run -A src/hello2.ts`) to inspect `connect`, `CatalogCache`, and `writeTypeScriptConstants` step by step.

On first connection, run the printed `/mcremote pair NNN-NNN` command in Minecraft / sandbox chat. Once approved, it sends a chat message, places a `sea_lantern`, and generates `src/mc_constants.ts` + `src/mc_constants.manifest.json`.

### Build with Autocomplete & Type-Checked States

```sh
deno run -A src/with_constants.ts
```

[`src/with_constants.ts`](src/with_constants.ts) places two styles side by side:

- **`buildLikePython`**: Line-for-line translation of Python loops using `block.GOLD_BLOCK` / `block.DIAMOND_BLOCK`
- **`buildIdiomaticTypeScript`**: Pattern tables, `FAST` mode + `flush()`, and type-checked `blockSpec(block.GRASS_BLOCK, { snowy: true })`

(Node.js 24.22.1 also runs `node src/hello.ts` and `node src/with_constants.ts` directly without a build step.)

---

## Placed Coordinates

- `hello` / `playground` (initial): `minecraft:sea_lantern` at `(5, y_sea + 5, 5)`
- `with_constants`: `gold_block` at `(6, yBase, 5)`, `grass_block[snowy=true]` at `(7, yBase, 5)`, `diamond_block` across `(6..8, yBase, 7)`, and a pillar at `(10, yBase..yBase+2, 5)`
