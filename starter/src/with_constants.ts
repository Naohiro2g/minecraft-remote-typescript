// Step 2: 生成された `mc_constants.ts` の補完と型検査を使って建築する。
// 先に `hello.ts`（または Jupyter の接続セル）を実行して `src/mc_constants.ts` を作ってから動かします。
//
// どちらの建築関数も `MinecraftRemote` と `yBase` だけを受け取るため、接続先（Paper / .NET 箱庭）を変えても
// 建築コード自体はそのまま持ち運べます。
import type { MinecraftRemote } from '../../src/index.ts';
import { connectStarter } from './client.ts';
import { block, blockSpec, world_info } from './mc_constants.ts';

/** Python 版のループをそのまま 1 対 1 で写せる最短移植スタイル。 */
export async function buildLikePython(mc: MinecraftRemote, yBase: number): Promise<void> {
  await mc.postToChat('Building (Python-port style)...');
  await mc.setBlock(6, yBase, 5, block.GOLD_BLOCK);

  for (let x = 6; x < 9; x++) {
    await mc.setBlock(x, yBase, 7, block.DIAMOND_BLOCK);
  }
}

/** 型付き `blockSpec`・オフセット表・`FAST` モード＋`flush()` を使う TypeScript 流の書き方。 */
export async function buildIdiomaticTypeScript(mc: MinecraftRemote, yBase: number): Promise<void> {
  await mc.postToChat('Building (idiomatic TypeScript style)...');

  const pillarOffsets = [
    [0, 0, 0, block.STONE],
    [0, 1, 0, block.GLASS],
    [0, 2, 0, block.SEA_LANTERN],
  ] as const;

  for (const [dx, dy, dz, blockId] of pillarOffsets) {
    await mc.setBlock(10 + dx, yBase + dy, 5 + dz, blockId, { mode: 'FAST' });
  }
  await mc.flush();

  await mc.setBlock(7, yBase, 5, blockSpec(block.GRASS_BLOCK, { snowy: true }));
}

if ((import.meta as { main?: boolean }).main) {
  const mc = await connectStarter();
  try {
    const ow = world_info.OVERWORLD;
    const yBase = (ow.Y_SEA ?? 62) + 5;
    await buildLikePython(mc, yBase);
    await buildIdiomaticTypeScript(mc, yBase);
    console.log(`Starter build completed at yBase=${yBase}.`);
  } finally {
    await mc.close();
  }
}
