// Starter 用接続・定数同期ヘルパー。ビルド不要で Deno 2 / Node.js 24 の両方から直接読み込めます。
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  type Clock,
  type CredentialStore,
  MinecraftRemote,
  connect,
  memoryCredentialStore,
} from '../../src/index.ts';
import {
  type SyncConstantsOptions,
  type SyncConstantsResult,
  syncConstants,
} from '../../src/node.ts';

/** `starter/src` の絶対パス（Jupyter やエディタの CWD に関わらずここを基準にする）。 */
export const STARTER_SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

// Jupyter セルや連続実行で同じセッションの token を再利用するためのインメモリストア。
const defaultCredentials = memoryCredentialStore();

export interface StarterParams {
  readonly host: string;
  readonly port: number;
  readonly buildOrigin?: readonly [number, number, number];
}

export interface StarterConnectOptions {
  paramPath?: string;
  credentials?: CredentialStore;
  clock?: Clock;
  silent?: boolean;
}

/** `starter/src/param.ts`（および環境変数 `MCREMOTE_HOST` / `MCREMOTE_PORT`）から接続先を読み込む。 */
export async function loadStarterParams(
  paramPath = path.join(STARTER_SRC_DIR, 'param.ts'),
): Promise<StarterParams> {
  let mod: Record<string, unknown>;
  try {
    mod = (await import(pathToFileURL(paramPath).href)) as Record<string, unknown>;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (
      code === 'ERR_MODULE_NOT_FOUND' ||
      code === 'ENOENT' ||
      /not found|cannot find|no such file/i.test(String(error))
    ) {
      throw new Error(
        'starter/src/param.ts が見つかりません。先に starter ディレクトリで "cp src/param.template.ts src/param.ts" を実行してください。(Missing starter/src/param.ts: run "cp src/param.template.ts src/param.ts" first.)',
        { cause: error },
      );
    }
    throw error;
  }

  const envHost = process.env.MCREMOTE_HOST;
  const host = envHost && envHost.length > 0 ? envHost : typeof mod.HOST === 'string' ? mod.HOST : '127.0.0.1';

  const envPort = process.env.MCREMOTE_PORT;
  const port = envPort && envPort.length > 0 ? Number(envPort) : typeof mod.PORT === 'number' ? mod.PORT : 25575;
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new RangeError(`Invalid port: ${port}`);
  }

  const rawOrigin = mod.BUILD_ORIGIN;
  const buildOrigin =
    Array.isArray(rawOrigin) && rawOrigin.length === 3 && rawOrigin.every((v) => typeof v === 'number')
      ? ([rawOrigin[0], rawOrigin[1], rawOrigin[2]] as const)
      : undefined;

  return { host, port, buildOrigin };
}

/** `param.ts` の接続先へつなぎ、確定した `dimension` と `origin` を表示して返す。 */
export async function connectStarter(options?: StarterConnectOptions): Promise<MinecraftRemote> {
  const { host, port, buildOrigin } = await loadStarterParams(options?.paramPath);

  const mc = await connect({
    host,
    port,
    ...(buildOrigin !== undefined && { build: { dimension: 'minecraft:overworld', origin: buildOrigin } }),
    client: { name: 'minecraft-remote-typescript-starter', version: '2400.0.0', locale: 'ja' },
    credentials: options?.credentials ?? defaultCredentials,
    ...(options?.clock !== undefined && { clock: options.clock }),
    onPairing: ({ command, expiresInSeconds }) => {
      if (options?.silent) return;
      const requestedOrigin = buildOrigin ? `[${buildOrigin.join(', ')}]` : 'server default';
      console.log(`接続先: ${host}:${port} (建築原点: ${requestedOrigin})`);
      console.log(`Minecraft / 箱庭のチャットで ${expiresInSeconds} 秒以内に実行してください: ${command}`);
    },
  });

  if (!options?.silent) {
    const serverLabel =
      mc.hello.server && typeof mc.hello.server === 'object'
        ? `${mc.hello.server.name} ${mc.hello.server.version}`
        : (mc.hello.server ?? 'unknown');
    console.log(
      `connected: ${host}:${port} | server=${serverLabel} | protocol=${mc.hello.protocol} | dimension=${mc.hello.dimension} | origin=[${mc.hello.origin.join(', ')}]`,
    );
  }
  return mc;
}

/** `hello.dimension_constants[dimension].y_sea` または `world_constants.y_sea`（不明時は 62）を返す。 */
export function ySea(mc: MinecraftRemote): number {
  const dimYSea = mc.hello.dimension_constants?.[mc.hello.dimension]?.y_sea;
  if (typeof dimYSea === 'number' && Number.isFinite(dimYSea)) return dimYSea;
  return mc.hello.world_constants?.y_sea ?? 62;
}

/** `starter/src/mc_constants.ts` と manifest を PC 共有キャッシュ経由で同期する。 */
export async function syncStarterConstants(
  mc: MinecraftRemote,
  options?: SyncConstantsOptions & { silent?: boolean },
): Promise<SyncConstantsResult> {
  const result = await syncConstants(mc, {
    ...options,
    targetDir: options?.targetDir ?? STARTER_SRC_DIR,
  });
  if (!options?.silent) {
    const state = result.written ? 'updated' : 'up-to-date';
    console.log(`mc_constants.ts (${state}, source=${result.source}): ${result.constantsPath}`);
  }
  return result;
}
