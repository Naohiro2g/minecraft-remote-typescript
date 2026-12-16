// 最初の Hello World（接続前・補完なしでそのまま動きます）。
//
// 補完が増える前後を観察するには:
//   1. 実行前に下の `import { block } ...` のコメントを外すと、ファイルが無いためエラーになることを確認できます。
//   2. コメントを戻して一度実行すると `src/mc_constants.ts` が生成され、再びコメントを外すと `block.` の補完が現れます。
// import { block } from './mc_constants.ts';

import { connectStarter, syncStarterConstants, ySea } from './client.ts';

const mc = await connectStarter();
try {
  const y = ySea(mc) + 5;

  await mc.postToChat('Hello, Minecraft from TypeScript!');
  await mc.setBlock(5, y, 5, 'sea_lantern');
  const placed = await mc.getBlock(5, y, 5);
  console.log(`Placed at (5, ${y}, 5):`, placed);

  await syncStarterConstants(mc);
} finally {
  await mc.close();
}
