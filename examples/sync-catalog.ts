// 接続先サーバーから `catalog.get` を取得して PC 共有キャッシュへ保存する作例。
// `--out <dir>` を指定すると、そのディレクトリへ `mc_constants.ts` と manifest も生成します。
//
//   MCREMOTE_HOST=<接続先> mise exec -- node examples/sync-catalog.ts
//   MCREMOTE_HOST=<接続先> deno run -A examples/sync-catalog.ts --out ./tmp-constants
import path from 'node:path';
import process from 'node:process';

import { connect, memoryCredentialStore } from '../src/index.ts';
import { CatalogCache, getCatalogCached, writeTypeScriptConstants } from '../src/node.ts';

const host = process.env.MCREMOTE_HOST;
if (!host) {
  process.stderr.write('MCREMOTE_HOSTを指定してください\n');
  process.exit(2);
}
const port = process.env.MCREMOTE_PORT ? Number(process.env.MCREMOTE_PORT) : undefined;

const outFlagIndex = process.argv.indexOf('--out');
const outDir = outFlagIndex !== -1 ? process.argv[outFlagIndex + 1] : undefined;
if (outFlagIndex !== -1 && !outDir) {
  process.stderr.write('--out の後にディレクトリを指定してください\n');
  process.exit(2);
}

const remote = await connect({
  host,
  port,
  client: { name: 'minecraft-remote-typescript-example', version: '2400.0.0', locale: 'ja' },
  credentials: memoryCredentialStore(),
  onPairing: ({ command, expiresInSeconds }) => {
    console.log(`Minecraft / 箱庭の中で、${expiresInSeconds}秒以内に次を実行してください: ${command}`);
  },
});

try {
  const cache = CatalogCache.defaultLocation();
  const { catalog, source } = await getCatalogCached(remote, { cache });
  console.log(
    `catalog source=${source} hash=${catalog.catalogHash} counts=${Object.keys(catalog.block).length}/${Object.keys(catalog.entity).length}/${Object.keys(catalog.particle).length}`,
  );
  console.log(`cache file: ${cache.entryPath(catalog.catalogHash)}`);

  if (outDir) {
    const resolved = path.resolve(outDir);
    const written = await writeTypeScriptConstants(resolved, catalog, {
      mcVersion: remote.hello.mc_version,
      dimension: remote.hello.dimension,
      worldConstants: remote.hello.world_constants,
      dimensionConstants: remote.hello.dimension_constants,
    });
    console.log(`generated mc_constants.ts (written=${written.written}): ${written.constantsPath}`);
  }

  console.log('CATALOG_SYNC_PASS');
} finally {
  await remote.close();
}
