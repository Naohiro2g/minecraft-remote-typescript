// `hello.ts` が裏側で行っている接続・キャッシュ共有・`mc_constants.ts` 生成を 1 ファイルで展開して読む版。
import { connect, memoryCredentialStore } from '../../src/index.ts';
import { CatalogCache, getCatalogCached, writeTypeScriptConstants } from '../../src/node.ts';
import { STARTER_SRC_DIR, loadStarterParams } from './client.ts';

const { host, port, buildOrigin } = await loadStarterParams();

const mc = await connect({
  host,
  port,
  ...(buildOrigin !== undefined && { build: { dimension: 'minecraft:overworld', origin: buildOrigin } }),
  client: { name: 'minecraft-remote-typescript-hello2', version: '2400.0.0', locale: 'ja' },
  credentials: memoryCredentialStore(),
  onPairing: ({ command, expiresInSeconds }) => {
    console.log(`接続先: ${host}:${port}`);
    console.log(`Minecraft / 箱庭のチャットで ${expiresInSeconds} 秒以内に実行してください: ${command}`);
  },
});

try {
  const y = (mc.hello.world_constants?.y_sea ?? 62) + 5;
  console.log(
    `connected: ${host}:${port} | protocol=${mc.hello.protocol} | dimension=${mc.hello.dimension} | origin=[${mc.hello.origin.join(', ')}]`,
  );

  await mc.postToChat('Hello from hello2 (TypeScript)!');
  await mc.setBlock(5, y, 5, 'sea_lantern');
  console.log('Placed:', await mc.getBlock(5, y, 5));

  const cache = CatalogCache.defaultLocation();
  const { catalog, source } = await getCatalogCached(mc, { cache });
  console.log(`catalog loaded from ${source} (cache=${cache.root}, hash=${catalog.catalogHash})`);

  const generated = await writeTypeScriptConstants(STARTER_SRC_DIR, catalog, {
    mcVersion: mc.hello.mc_version,
    dimension: mc.hello.dimension,
    worldConstants: mc.hello.world_constants,
    dimensionConstants: mc.hello.dimension_constants,
  });
  console.log(`mc_constants.ts written=${generated.written}: ${generated.constantsPath}`);
} finally {
  await mc.close();
}
