// チャット送信 + 2x1x2 の一括設置（setBlocks）と読み戻し（getBlocks）の live pulse 用作例。
//
//   MCREMOTE_HOST=<接続先> mise exec -- node examples/blocks-and-chat.ts
//   MCREMOTE_HOST=<接続先> MCREMOTE_RESTORE=1 deno run --allow-net --allow-env examples/blocks-and-chat.ts
//
// 環境変数: MCREMOTE_HOST（必須）、MCREMOTE_PORT（既定 25575）、
// MCREMOTE_POS（"x,y,z" 既定 "0,100,0"）、MCREMOTE_RESTORE（"1" で元のブロックへ戻す）。
import process from 'node:process';

import { connect, memoryCredentialStore } from '../src/index.ts';

const host = process.env.MCREMOTE_HOST;
if (!host) {
  process.stderr.write('MCREMOTE_HOSTを指定してください\n');
  process.exit(2);
}
const port = process.env.MCREMOTE_PORT ? Number(process.env.MCREMOTE_PORT) : undefined;
const [x, y, z] = (process.env.MCREMOTE_POS ?? '0,100,0').split(',').map(Number);
const restore = process.env.MCREMOTE_RESTORE === '1';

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
  console.log(`hello: protocol=${remote.hello.protocol}, mc_version=${remote.hello.mc_version}`);
  const before = restore ? await remote.getBlocks(x, y, z, x + 1, y, z + 1) : undefined;

  await remote.postToChat('Hello from minecraft-remote-typescript (blocks-and-chat)!');
  await remote.setBlocks(x, y, z, x + 1, y, z + 1, 'gold_block', { mode: 'FAST' });
  const flushResult = await remote.flush();
  console.log('flush:', flushResult);

  const placed = await remote.getBlocks(x, y, z, x + 1, y, z + 1);
  console.log(`getBlocks count=${placed.length}`);
  if (placed.length !== 4 || placed.some((b) => b.block_id !== 'minecraft:gold_block')) {
    throw new Error(`setBlocks -> getBlocks の結果が期待と一致しません: ${JSON.stringify(placed)}`);
  }

  if (before) {
    // getBlocks は x 外側・y 中間・z 内側の昇順で返す。
    let idx = 0;
    for (let bx = x; bx <= x + 1; bx++) {
      for (let bz = z; bz <= z + 1; bz++) {
        await remote.setBlock(bx, y, bz, before[idx++]);
      }
    }
    console.log('restored previous 2x1x2 blocks');
  }

  console.log('PULSE_PASS');
} finally {
  await remote.close();
}
