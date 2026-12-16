import assert from 'node:assert/strict';
import { execFile as execFileCb, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { computeCatalogHash } from '@mc-remote/client';
import { CatalogCache } from '@mc-remote/client/node';

import { connectStarter, loadStarterParams, syncStarterConstants } from '../starter/src/client.ts';
import { FakeClock, startPeer } from './support/scripted-peer.mjs';

const execFile = promisify(execFileCb);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STARTER_ROOT = path.join(REPO_ROOT, 'starter');
const HAS_DENO = spawnSync('deno', ['--version'], { stdio: 'ignore' }).status === 0;

function starterCatalogBody() {
  return {
    block: {
      'minecraft:stone': { states: {}, default_state: {} },
      'minecraft:glass': { states: {}, default_state: {} },
      'minecraft:sea_lantern': { states: {}, default_state: {} },
      'minecraft:gold_block': { states: {}, default_state: {} },
      'minecraft:diamond_block': { states: {}, default_state: {} },
      'minecraft:grass_block': { states: { snowy: [false, true] }, default_state: { snowy: false } },
    },
    entity: { 'minecraft:cow': {} },
    particle: { 'minecraft:flame': {} },
  };
}

test('starter/notebooks/playground.ipynb は Deno TypeScript カーネルと非空セルを持つ', async () => {
  const raw = await fs.readFile(path.join(STARTER_ROOT, 'notebooks', 'playground.ipynb'), 'utf8');
  const nb = JSON.parse(raw);
  assert.equal(nb.nbformat, 4);
  assert.equal(nb.metadata?.kernelspec?.name, 'deno');
  assert.equal(nb.metadata?.kernelspec?.language, 'typescript');
  const codeCells = nb.cells.filter((cell) => cell.cell_type === 'code');
  assert.ok(codeCells.length >= 4);
  for (const cell of codeCells) {
    assert.ok(Array.isArray(cell.source) && cell.source.join('').trim().length > 0);
  }
});

test('param.ts が無い場合はテンプレートからのコピー手順を案内する', async () => {
  const missingPath = path.join(os.tmpdir(), `mcr-missing-param-${Date.now()}.ts`);
  await assert.rejects(
    loadStarterParams(missingPath),
    (error) => error instanceof Error && error.message.includes('cp src/param.template.ts src/param.ts'),
  );
});

test('connectStarter と syncStarterConstants は一時ディレクトリ上で接続・生成・with_constants 実行まで通る', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcr-ts-starter-'));
  try {
    const body = starterCatalogBody();
    const hash = await computeCatalogHash(body);
    const helloResult = {
      protocol: '24.0.0',
      mc_version: '1.21.11',
      supported_mc_versions: ['1.21.11'],
      catalogHash: hash,
      world_constants: { y_sea: 62 },
      session: 'starter-test',
      player: '00000000-0000-4000-8000-000000000001',
      dimension: 'minecraft:overworld',
      origin: [200, 0, 200],
      permissions: { online: true, offline: false, buildRange: 100 },
      server: { name: 'McRemote', version: '2400.0.0' },
    };

    const steps = [
      { op: 'connect' },
      {
        op: 'client_send',
        message: {
          jsonrpc: '2.0',
          id: 1,
          method: 'hello',
          params: {
            protocol: '24.0.0',
            client: { name: 'minecraft-remote-typescript-starter', version: '2400.0.0', locale: 'ja' },
          },
        },
      },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: helloResult } },
      { op: 'client_send', message: { jsonrpc: '2.0', id: 2, method: 'catalog.get', params: [] } },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 2, result: { catalogHash: hash, ...body } } },
      // buildLikePython + buildIdiomaticTypeScript の実行確認
      { op: 'client_send', message: { jsonrpc: '2.0', id: 3, method: 'chat.post', params: ['Building (Python-port style)...'] } },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 3, result: null } },
      {
        op: 'client_send',
        message: { jsonrpc: '2.0', id: 4, method: 'world.setBlock', params: [6, 67, 5, { block_id: 'minecraft:gold_block', state: {} }] },
      },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 4, result: null } },
      {
        op: 'client_send',
        message: { jsonrpc: '2.0', id: 5, method: 'world.setBlock', params: [6, 67, 7, { block_id: 'minecraft:diamond_block', state: {} }] },
      },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 5, result: null } },
      {
        op: 'client_send',
        message: { jsonrpc: '2.0', id: 6, method: 'world.setBlock', params: [7, 67, 7, { block_id: 'minecraft:diamond_block', state: {} }] },
      },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 6, result: null } },
      {
        op: 'client_send',
        message: { jsonrpc: '2.0', id: 7, method: 'world.setBlock', params: [8, 67, 7, { block_id: 'minecraft:diamond_block', state: {} }] },
      },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 7, result: null } },
      { op: 'client_send', message: { jsonrpc: '2.0', id: 8, method: 'chat.post', params: ['Building (idiomatic TypeScript style)...'] } },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 8, result: null } },
      { op: 'client_send', message: { jsonrpc: '2.0', id: 9, method: 'world.setBlock', params: [10, 67, 5, { block_id: 'minecraft:stone', state: {} }] } },
      { op: 'client_send', message: { jsonrpc: '2.0', id: 10, method: 'world.setBlock', params: [10, 68, 5, { block_id: 'minecraft:glass', state: {} }] } },
      { op: 'client_send', message: { jsonrpc: '2.0', id: 11, method: 'world.setBlock', params: [10, 69, 5, { block_id: 'minecraft:sea_lantern', state: {} }] } },
      { op: 'client_send', message: { jsonrpc: '2.0', id: 12, method: 'connection.flush', params: [] } },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 9, result: null } },
      {
        op: 'client_send',
        message: {
          jsonrpc: '2.0',
          id: 10,
          method: 'world.setBlock',
          params: [7, 67, 5, { block_id: 'minecraft:grass_block', state: { snowy: true } }],
        },
      },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 10, result: null } },
      { op: 'client_close' },
    ];
    // 注: FAST 3件には id が付かないため、上の steps を実際の FAST 送信形に揃える。
    const normalizedSteps = steps.map((step) => {
      if (step.op === 'client_send' && step.message.method === 'world.setBlock' && step.message.params[0] === 10) {
        return { op: 'client_send', message: { jsonrpc: '2.0', method: 'world.setBlock', params: step.message.params } };
      }
      if (step.op === 'client_send' && step.message.method === 'connection.flush') {
        return { op: 'client_send', message: { jsonrpc: '2.0', id: 9, method: 'connection.flush', params: [] } };
      }
      return step;
    });

    const peer = await startPeer(normalizedSteps, new FakeClock());
    try {
      const template = await fs.readFile(path.join(STARTER_ROOT, 'src', 'param.template.ts'), 'utf8');
      const paramPath = path.join(tmpDir, 'param.ts');
      await fs.writeFile(
        paramPath,
        template
          .replace("export const HOST = '127.0.0.1';", "export const HOST = '127.0.0.1';")
          .replace('export const PORT = 25575;', `export const PORT = ${peer.port};`),
        'utf8',
      );

      const cache = new CatalogCache(path.join(tmpDir, 'cache'));
      const mc = await connectStarter({ paramPath, silent: true });
      const synced = await syncStarterConstants(mc, { targetDir: tmpDir, cache, silent: true });
      assert.equal(synced.written, true);

      // 生成された mc_constants.ts と一緒に with_constants.ts の関数を読み込んで実行できること
      const withConstantsRaw = await fs.readFile(path.join(STARTER_ROOT, 'src', 'with_constants.ts'), 'utf8');
      const relIndex = path.relative(tmpDir, path.join(REPO_ROOT, 'src', 'index.ts')).replaceAll('\\', '/');
      const relClient = path.relative(tmpDir, path.join(STARTER_ROOT, 'src', 'client.ts')).replaceAll('\\', '/');
      const tmpWithConstants = path.join(tmpDir, 'with_constants.ts');
      await fs.writeFile(
        tmpWithConstants,
        withConstantsRaw
          .replace("'../../src/index.ts'", JSON.stringify(relIndex.startsWith('.') ? relIndex : `./${relIndex}`))
          .replace("'./client.ts'", JSON.stringify(relClient.startsWith('.') ? relClient : `./${relClient}`)),
        'utf8',
      );

      const mod = await import(pathToFileURL(tmpWithConstants).href);
      await mod.buildLikePython(mc, 67);
      await mod.buildIdiomaticTypeScript(mc, 67);
      await mc.close();
      await peer.done;
      assert.deepEqual(peer.unexpected(), { lines: [], connections: 0 });

      if (HAS_DENO) {
        await execFile('deno', ['check', tmpWithConstants], { encoding: 'utf8' });
      }
    } finally {
      await peer.close();
    }

    // starter/ 本体が生成物で汚されていないことを確認する
    await assert.rejects(fs.access(path.join(STARTER_ROOT, 'src', 'param.ts')));
    await assert.rejects(fs.access(path.join(STARTER_ROOT, 'src', 'mc_constants.ts')));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test(
  'starter と examples の TypeScript ファイルが deno check を通る',
  { skip: !HAS_DENO && 'deno binary not found' },
  async () => {
    await execFile(
      'deno',
      [
        'check',
        path.join(REPO_ROOT, 'examples', 'blocks-and-chat.ts'),
        path.join(REPO_ROOT, 'examples', 'sync-catalog.ts'),
        path.join(STARTER_ROOT, 'src', 'client.ts'),
        path.join(STARTER_ROOT, 'src', 'hello.ts'),
        path.join(STARTER_ROOT, 'src', 'hello2.ts'),
      ],
      { encoding: 'utf8' },
    );
  },
);
