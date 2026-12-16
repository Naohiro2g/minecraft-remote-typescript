import assert from 'node:assert/strict';
import { execFile as execFileCb, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { ESLint } from 'eslint';
import ts from 'typescript';

import {
  CONSTANTS_FILE_NAME,
  GENERATOR_VERSION,
  MANIFEST_FILE_NAME,
  McRemoteError,
  PROJECTION_SCHEMA_VERSION,
  computeCatalogHash,
  computeProjectionKey,
  connect,
  renderTypeScriptConstants,
} from '@mc-remote/client';
import {
  CatalogCache,
  getCatalogCached,
  resolveCatalogCacheDir,
  syncConstants,
  writeTypeScriptConstants,
} from '@mc-remote/client/node';

import { FakeClock, startPeer } from './support/scripted-peer.mjs';

const execFile = promisify(execFileCb);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HAS_DENO = spawnSync('deno', ['--version'], { stdio: 'ignore' }).status === 0;

function sampleCatalogBody() {
  return {
    block: {
      'minecraft:stone': { states: {}, default_state: {} },
      'minecraft:oak_log': {
        states: { axis: ['x', 'y', 'z'] },
        default_state: { axis: 'y' },
      },
      'minecraft:spruce_log': {
        states: { axis: ['x', 'y', 'z'] },
        default_state: { axis: 'y' },
      },
      'minecraft:oak_slab': {
        states: { type: ['bottom', 'double', 'top'], waterlogged: [false, true] },
        default_state: { type: 'bottom', waterlogged: false },
      },
      'minecraft:snow_layer': {
        states: { layers: [1, 2, 3, 4] },
        default_state: { layers: 1 },
      },
      'abmod:lamp': {
        states: { 'facing-dir': ['n', 's'] },
        default_state: { 'facing-dir': 'n' },
      },
      'minecraft:lamp': {
        states: { lit: [false, true] },
        default_state: { lit: false },
      },
      'mod:9_tile': { states: {}, default_state: {} },
    },
    entity: {
      'minecraft:cow': {},
    },
    particle: {
      'minecraft:flame': {},
    },
  };
}

function makeHelloResult(catalogHash, ySea = 62) {
  return {
    protocol: '24.0.0',
    mc_version: '1.21.11',
    supported_mc_versions: ['1.21.11'],
    catalogHash,
    world_constants: { y_sea: ySea },
    session: 'test-session',
    player: '00000000-0000-4000-8000-000000000001',
    dimension: 'minecraft:overworld',
    origin: [200, 0, 200],
    permissions: { online: true, offline: false, buildRange: 100 },
    server: { name: 'McRemote', version: '2400.0.0' },
  };
}

test('resolveCatalogCacheDirはMCREMOTE_CACHE_DIR -> XDG_CACHE_HOME -> HOME/USERPROFILEの順で解決する', () => {
  assert.equal(
    resolveCatalogCacheDir({
      env: { MCREMOTE_CACHE_DIR: '/custom/cache', XDG_CACHE_HOME: '/xdg', HOME: '/home/u' },
    }),
    '/custom/cache',
  );
  assert.equal(
    resolveCatalogCacheDir({
      env: { MCREMOTE_CACHE_DIR: '', XDG_CACHE_HOME: '/xdg', HOME: '/home/u' },
    }),
    path.join('/xdg', 'mcremote'),
  );
  assert.equal(
    resolveCatalogCacheDir({
      env: { HOME: '/home/u', USERPROFILE: 'C:\\Users\\u' },
    }),
    path.join('/home/u', '.cache', 'mcremote'),
  );
  assert.equal(
    resolveCatalogCacheDir({
      env: { HOME: '', USERPROFILE: 'C:\\Users\\u' },
    }),
    path.join('C:\\Users\\u', '.cache', 'mcremote'),
  );
  assert.throws(() => resolveCatalogCacheDir({ env: {}, homedir: '' }), McRemoteError);
});

test('CatalogCacheは<root>/catalogs/<hash>.jsonへ保存し、不正hashや破損を安全に扱う', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcr-ts-cache-'));
  try {
    const cache = new CatalogCache(tmpDir);
    for (const bad of ['', '../x', 'UPPER', 'a/b']) {
      assert.throws(() => cache.entryPath(bad), McRemoteError);
      assert.equal(await cache.load(bad), undefined);
    }

    const body = sampleCatalogBody();
    const hash = await computeCatalogHash(body);
    assert.equal(cache.entryPath(hash), path.join(tmpDir, 'catalogs', `${hash}.json`));
    assert.equal(await cache.load(hash), undefined);

    const payload = { catalogHash: hash, ...body };
    const savedPath = await cache.save(payload);
    assert.equal(savedPath, cache.entryPath(hash));

    const loaded = await cache.load(hash);
    assert.equal(loaded?.catalogHash, hash);
    assert.deepEqual(loaded?.block['minecraft:oak_slab'].default_state, { type: 'bottom', waterlogged: false });

    // 改竄やJSON破損はcache miss（undefined）にする
    await fs.writeFile(savedPath, '{not json', 'utf8');
    assert.equal(await cache.load(hash), undefined);

    const tampered = { catalogHash: hash, block: {}, entity: {}, particle: {} };
    await fs.writeFile(savedPath, JSON.stringify(tampered), 'utf8');
    assert.equal(await cache.load(hash), undefined);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('getCatalogCachedはPC共有cacheにあればcatalog.getを送らず、無ければ取得して保存する', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcr-ts-cached-'));
  try {
    const cache = new CatalogCache(tmpDir);
    const body = sampleCatalogBody();
    const hash = await computeCatalogHash(body);
    const helloResult = makeHelloResult(hash);

    // 1回目: cache miss -> catalog.get を送って取得・保存
    {
      const steps = [
        { op: 'connect' },
        { op: 'client_send', message: { jsonrpc: '2.0', id: 1, method: 'hello', params: { protocol: '24.0.0' } } },
        { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: helloResult } },
        { op: 'client_send', message: { jsonrpc: '2.0', id: 2, method: 'catalog.get', params: [] } },
        { op: 'peer_send', message: { jsonrpc: '2.0', id: 2, result: { catalogHash: hash, ...body } } },
        { op: 'client_close' },
      ];
      const peer = await startPeer(steps, new FakeClock());
      try {
        const remote = await connect({ host: '127.0.0.1', port: peer.port });
        const result = await getCatalogCached(remote, { cache });
        assert.equal(result.source, 'network');
        assert.equal(result.catalog.catalogHash, hash);
        await remote.close();
        await peer.done;
        assert.deepEqual(peer.unexpected(), { lines: [], connections: 0 });
      } finally {
        await peer.close();
      }
    }

    // 2回目: 既にPC共有cacheに保存されているため、catalog.get を一切送らない
    {
      const steps = [
        { op: 'connect' },
        { op: 'client_send', message: { jsonrpc: '2.0', id: 1, method: 'hello', params: { protocol: '24.0.0' } } },
        { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: helloResult } },
        { op: 'client_close' },
      ];
      const peer = await startPeer(steps, new FakeClock());
      try {
        const remote = await connect({ host: '127.0.0.1', port: peer.port });
        const result = await getCatalogCached(remote, { cache });
        assert.equal(result.source, 'cache');
        assert.equal(result.catalog.catalogHash, hash);
        await remote.close();
        await peer.done;
        assert.deepEqual(peer.unexpected(), { lines: [], connections: 0 });
      } finally {
        await peer.close();
      }
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('renderTypeScriptConstants・writeTypeScriptConstants・syncConstantsは型付き定数とmanifestを生成する', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcr-ts-codegen-'));
  try {
    const cacheDir = path.join(tmpDir, 'cache');
    const outDir = path.join(tmpDir, 'project');
    const body = sampleCatalogBody();
    const hash = await computeCatalogHash(body);
    const catalog = { catalogHash: hash, ...body };

    const dimensionConstants241 = {
      'minecraft:overworld': {
        y_min: -64,
        y_max: 319,
        y_steve_min: -64,
        y_steve_max: 320,
        y_ground: 63,
        y_sea: 62,
        y_lava: null,
        y_cloud: 192,
      },
      'minecraft:the_nether': {
        y_min: 0,
        y_max: 255,
        y_steve_min: 0,
        y_steve_max: 256,
        y_ground: 32,
        y_sea: null,
        y_lava: 31,
        y_cloud: null,
      },
    };

    const rendered = renderTypeScriptConstants(catalog, {
      mcVersion: '1.21.11',
      dimension: 'minecraft:overworld',
      worldConstants: { y_sea: 62 },
      dimensionConstants: dimensionConstants241,
    });
    assert.match(rendered, /LAMP: "abmod:lamp"/);
    assert.match(rendered, /LAMP_1: "minecraft:lamp"/);
    assert.match(rendered, /_9_TILE: "mod:9_tile"/);
    assert.match(rendered, /readonly "facing-dir"\?: "n" \| "s"/);
    assert.match(rendered, /layers\?: 1 \| 2 \| 3 \| 4/);
    assert.match(rendered, /OVERWORLD: "minecraft:overworld"/);
    assert.match(rendered, /THE_NETHER: "minecraft:the_nether"/);
    assert.match(rendered, /OVERWORLD: \{[\s\S]*Y_GROUND: 63,[\s\S]*Y_SEA: 62,/);
    assert.match(rendered, /THE_NETHER: \{[\s\S]*Y_LAVA: 31,[\s\S]*Y_CLOUD: null,/);
    assert.doesNotMatch(rendered, /\n {2}Y_SEA:/);
    // oak_log と spruce_log は同じ state signature の BlockState に束ねる
    assert.equal((rendered.match(/type BlockState\d+ = \{ readonly axis\?: "x" \| "y" \| "z" \};/g) ?? []).length, 1);

    // empty entity/particle と 24.0 fallback（dimension_constants 無し）
    const emptyBody = { block: { 'minecraft:stone': { states: {}, default_state: {} } }, entity: {}, particle: {} };
    const emptyHash = await computeCatalogHash(emptyBody);
    const renderedEmpty = renderTypeScriptConstants(
      { catalogHash: emptyHash, ...emptyBody },
      { dimension: 'minecraft:overworld', worldConstants: { y_sea: null } },
    );
    assert.match(renderedEmpty, /export type EntityId = never;/);
    assert.match(renderedEmpty, /export type ParticleId = never;/);
    assert.match(renderedEmpty, /OVERWORLD: "minecraft:overworld"/);
    assert.match(renderedEmpty, /OVERWORLD: \{[\s\S]*Y_SEA: null,/);

    // 初回書き込み -> 2回目は冪等（written: false） -> 改竄後再書き込み（written: true）
    const options241 = {
      mcVersion: '1.21.11',
      dimension: 'minecraft:overworld',
      worldConstants: { y_sea: 62 },
      dimensionConstants: dimensionConstants241,
    };
    const first = await writeTypeScriptConstants(outDir, catalog, options241);
    assert.equal(first.written, true);
    assert.equal(first.constantsPath, path.join(outDir, CONSTANTS_FILE_NAME));
    assert.equal(first.manifestPath, path.join(outDir, MANIFEST_FILE_NAME));
    assert.equal(first.manifest.catalogHash, hash);
    assert.equal(first.manifest.generatorVersion, GENERATOR_VERSION);
    assert.equal(first.manifest.projectionSchemaVersion, PROJECTION_SCHEMA_VERSION);
    assert.equal(first.manifest.projectionKey, await computeProjectionKey(hash, options241));

    const second = await writeTypeScriptConstants(outDir, catalog, options241);
    assert.equal(second.written, false);

    // 同じ catalogHash でも dimensionConstants が変われば projectionKey が変わり再生成する（2026-12-09-04⑥）
    const altOptions = {
      mcVersion: '1.21.11',
      dimension: 'minecraft:overworld',
      worldConstants: { y_sea: 62 },
      dimensionConstants: {
        'minecraft:overworld': { ...dimensionConstants241['minecraft:overworld'], y_ground: 70 },
      },
    };
    const switchedDims = await writeTypeScriptConstants(outDir, catalog, altOptions);
    assert.equal(switchedDims.written, true);
    assert.notEqual(switchedDims.manifest.projectionKey, first.manifest.projectionKey);
    await writeTypeScriptConstants(outDir, catalog, options241);

    await fs.writeFile(first.constantsPath, '// tampered\n', 'utf8');
    const healed = await writeTypeScriptConstants(outDir, catalog, options241);
    assert.equal(healed.written, true);
    assert.equal(await fs.readFile(first.constantsPath, 'utf8'), rendered);

    // syncConstants が接続からcache経由で定数ファイルを生成し直す
    await fs.rm(outDir, { recursive: true, force: true });
    const rendered240 = renderTypeScriptConstants(catalog, {
      mcVersion: '1.21.11',
      dimension: 'minecraft:overworld',
      worldConstants: { y_sea: 62 },
    });
    const steps = [
      { op: 'connect' },
      { op: 'client_send', message: { jsonrpc: '2.0', id: 1, method: 'hello', params: { protocol: '24.0.0' } } },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: makeHelloResult(hash, 62) } },
      { op: 'client_send', message: { jsonrpc: '2.0', id: 2, method: 'catalog.get', params: [] } },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 2, result: { catalogHash: hash, ...body } } },
      { op: 'client_close' },
    ];
    const peer = await startPeer(steps, new FakeClock());
    try {
      const remote = await connect({ host: '127.0.0.1', port: peer.port });
      const synced = await syncConstants(remote, { targetDir: outDir, cache: new CatalogCache(cacheDir) });
      assert.equal(synced.source, 'network');
      assert.equal(synced.written, true);
      assert.equal(await fs.readFile(synced.constantsPath, 'utf8'), rendered240);
      await remote.close();
      await peer.done;
    } finally {
      await peer.close();
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('生成したmc_constants.tsはESLintとtscの型検査を通り、不正stateを型エラーで弾く', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcr-ts-typecheck-'));
  try {
    const body = sampleCatalogBody();
    const hash = await computeCatalogHash(body);
    const catalog = { catalogHash: hash, ...body };
    const { constantsPath } = await writeTypeScriptConstants(tmpDir, catalog, {
      mcVersion: '1.21.11',
      worldConstants: { y_sea: 62 },
    });
    const rendered = await fs.readFile(constantsPath, 'utf8');

    const indexRelPath = path.relative(tmpDir, path.join(REPO_ROOT, 'src', 'index.ts')).replaceAll('\\', '/');
    const indexImport = indexRelPath.startsWith('.') ? indexRelPath : `./${indexRelPath}`;
    const usageOkPath = path.join(tmpDir, 'usage_ok.ts');
    const usageBadValuePath = path.join(tmpDir, 'usage_bad_value.ts');
    const usageBadStatelessPath = path.join(tmpDir, 'usage_bad_stateless.ts');

    await fs.writeFile(
      usageOkPath,
      [
        `import type { BlockSpec } from ${JSON.stringify(indexImport)};`,
        `import { block, blockSpec, dimension, entity, particle, world_info } from './mc_constants.ts';`,
        '',
        'const slab: BlockSpec = blockSpec(block.OAK_SLAB, { type: "top", waterlogged: false });',
        'const stone: BlockSpec = blockSpec(block.STONE);',
        'const log: BlockSpec = blockSpec(block.OAK_LOG, { axis: "x" });',
        'const lamp: BlockSpec = blockSpec(block.LAMP, { "facing-dir": "s" });',
        'const ow = world_info.OVERWORLD;',
        'void [slab, stone, log, lamp, entity.COW, particle.FLAME, dimension.OVERWORLD, ow.Y_SEA, ow.Y_GROUND];',
        '',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(
      usageBadValuePath,
      [
        `import { block, blockSpec } from './mc_constants.ts';`,
        'void blockSpec(block.OAK_SLAB, { type: "invalid" });',
        '',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(
      usageBadStatelessPath,
      [
        `import { block, blockSpec } from './mc_constants.ts';`,
        'void blockSpec(block.STONE, { axis: "x" });',
        '',
      ].join('\n'),
      'utf8',
    );

    // 1. ESLint検査
    const eslint = new ESLint({ cwd: REPO_ROOT, overrideConfigFile: path.join(REPO_ROOT, 'eslint.config.mjs') });
    const lintResults = await eslint.lintText(rendered, { filePath: path.join(REPO_ROOT, 'mc_constants.ts') });
    const lintErrors = lintResults.flatMap((result) => result.messages);
    assert.deepEqual(lintErrors, [], `eslint failed:\n${JSON.stringify(lintErrors, null, 2)}`);

    // 2. TypeScript compiler API（単一Programで3ファイルを同時検査）
    const compilerOptions = {
      strict: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      rewriteRelativeImportExtensions: true,
      noEmit: true,
      types: ['node'],
      typeRoots: [path.join(REPO_ROOT, 'node_modules', '@types')],
    };
    const program = ts.createProgram([usageOkPath, usageBadValuePath, usageBadStatelessPath], compilerOptions);
    const okDiagnostics = ts.getPreEmitDiagnostics(program, program.getSourceFile(usageOkPath));
    assert.equal(
      okDiagnostics.length,
      0,
      okDiagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n'),
    );
    assert.ok(
      ts.getPreEmitDiagnostics(program, program.getSourceFile(usageBadValuePath)).length > 0,
      'tsc should reject invalid state property value',
    );
    assert.ok(
      ts.getPreEmitDiagnostics(program, program.getSourceFile(usageBadStatelessPath)).length > 0,
      'tsc should reject state properties on stateless block',
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('生成したmc_constants.tsはDenoの型検査を通り、不正stateを型エラーで弾く', { skip: !HAS_DENO && 'deno binary not found' }, async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mcr-ts-denocheck-'));
  try {
    const body = sampleCatalogBody();
    const hash = await computeCatalogHash(body);
    const catalog = { catalogHash: hash, ...body };
    await writeTypeScriptConstants(tmpDir, catalog, {
      mcVersion: '1.21.11',
      worldConstants: { y_sea: 62 },
    });

    const indexRelPath = path.relative(tmpDir, path.join(REPO_ROOT, 'src', 'index.ts')).replaceAll('\\', '/');
    const indexImport = indexRelPath.startsWith('.') ? indexRelPath : `./${indexRelPath}`;
    const usageOkPath = path.join(tmpDir, 'usage_ok.ts');
    const usageBadValuePath = path.join(tmpDir, 'usage_bad_value.ts');
    const usageBadStatelessPath = path.join(tmpDir, 'usage_bad_stateless.ts');

    await fs.writeFile(
      usageOkPath,
      [
        `import type { BlockSpec } from ${JSON.stringify(indexImport)};`,
        `import { block, blockSpec, dimension, entity, particle, world_info } from './mc_constants.ts';`,
        '',
        'const slab: BlockSpec = blockSpec(block.OAK_SLAB, { type: "top", waterlogged: false });',
        'const stone: BlockSpec = blockSpec(block.STONE);',
        'const log: BlockSpec = blockSpec(block.OAK_LOG, { axis: "x" });',
        'const lamp: BlockSpec = blockSpec(block.LAMP, { "facing-dir": "s" });',
        'const ow = world_info.OVERWORLD;',
        'void [slab, stone, log, lamp, entity.COW, particle.FLAME, dimension.OVERWORLD, ow.Y_SEA, ow.Y_GROUND];',
        '',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(
      usageBadValuePath,
      [
        `import { block, blockSpec } from './mc_constants.ts';`,
        'void blockSpec(block.OAK_SLAB, { type: "invalid" });',
        '',
      ].join('\n'),
      'utf8',
    );
    await fs.writeFile(
      usageBadStatelessPath,
      [
        `import { block, blockSpec } from './mc_constants.ts';`,
        'void blockSpec(block.STONE, { axis: "x" });',
        '',
      ].join('\n'),
      'utf8',
    );

    const runDenoCheck = async (targetPath) => {
      try {
        await execFile('deno', ['check', targetPath], { encoding: 'utf8' });
        return { ok: true, output: '' };
      } catch (error) {
        return { ok: false, output: `${error.stdout ?? ''}\n${error.stderr ?? ''}` };
      }
    };
    const [denoOk, denoBadVal, denoBadStateless] = await Promise.all([
      runDenoCheck(usageOkPath),
      runDenoCheck(usageBadValuePath),
      runDenoCheck(usageBadStatelessPath),
    ]);
    assert.equal(denoOk.ok, true, `deno check usage_ok failed:\n${denoOk.output}`);
    assert.equal(denoBadVal.ok, false, 'deno check should reject invalid state property value');
    assert.equal(denoBadStateless.ok, false, 'deno check should reject state properties on stateless block');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
