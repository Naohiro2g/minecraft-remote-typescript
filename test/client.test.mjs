// F1の外で、このclientの振る舞いを確かめる。
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CompletionUnknownError,
  McRemoteError,
  PROTOCOL_VERSION,
  PairingExpiredError,
  ProtocolMismatchError,
  RemoteError,
  computeCatalogHash,
  connect,
  isCompatibleProtocol,
  memoryCredentialStore,
} from '@mc-remote/client';

import { FakeClock, startPeer } from './support/scripted-peer.mjs';

const HELLO_RESULT = {
  protocol: '24.0.0',
  mc_version: '1.21.11',
  supported_mc_versions: ['1.21.11'],
  catalogHash: null,
  world_constants: { y_sea: 62 },
  session: 'test-session',
  player: '00000000-0000-4000-8000-000000000001',
  dimension: 'minecraft:overworld',
  origin: [200, 0, 200],
  permissions: { online: true, offline: false, buildRange: 100 },
  server: { name: 'McRemote', version: '2400.0.0rc1' },
};

test('申告するprotocolは24.0.0', () => {
  assert.equal(PROTOCOL_VERSION, '24.0.0');
});

test('互換判定はmajorの一致とserverのminorが同じか上で、patchは見ない', () => {
  const cases = [
    ['24.0.0', '24.0.0', true],
    ['24.0.0', '24.0.1', true],
    ['24.0.0', '24.1.0', true],
    ['24.1.2', '24.1.0', true],
    ['24.1.2', '24.0.9', false],
    ['24.0.0', '23.3.0', false],
    ['24.0.0', '25.0.0', false],
    ['24.0.0', '24.0', false],
    ['24.0.0', '2400.0.0', false],
  ];
  for (const [client, server, compatible] of cases) {
    assert.equal(isCompatibleProtocol(client, server), compatible, `${client} / ${server}`);
  }
  assert.throws(() => isCompatibleProtocol('24.0', '24.0.0'), RangeError);
});

test('helloで24.0.0を申告し、23.xの成功応答は次のrequestを送らずに閉じる', async () => {
  const steps = [
    { op: 'connect' },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 1, method: 'hello', params: { protocol: '24.0.0' } } },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: { ...HELLO_RESULT, protocol: '23.3.0' } } },
    { op: 'client_close' },
  ];
  const peer = await startPeer(steps, new FakeClock());
  try {
    await Promise.all([
      assert.rejects(connect({ host: '127.0.0.1', port: peer.port }), {
        constructor: ProtocolMismatchError,
        reason: 'protocol_mismatch',
        source: 'client',
        server: '23.3.0',
        clientRequires: '24.0.0',
      }),
      peer.done,
    ]);
    assert.deepEqual(peer.unexpected(), { lines: [], connections: 0 });
  } finally {
    await peer.close();
  }
});

test('pairingは表示用の情報だけを渡し、expires_inを過ぎてもpendingならPairingExpiredError', async () => {
  const clock = new FakeClock();
  const steps = [
    { op: 'connect' },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 1, method: 'hello', params: { protocol: '24.0.0' } } },
    {
      op: 'peer_send',
      message: { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'auth required', data: { reason: 'auth_required' } } },
    },
    { op: 'connect' },
    {
      op: 'client_send',
      message: { jsonrpc: '2.0', id: 1, method: 'auth.pairBegin', params: { token_type: 'session' } },
    },
    {
      op: 'peer_send',
      message: { jsonrpc: '2.0', id: 1, result: { pairing_id: 'test-pairing', pair_code: '123456', expires_in: 1 } },
    },
    {
      op: 'client_send',
      message: { jsonrpc: '2.0', id: 2, method: 'auth.pairPoll', params: { pairing_id: 'test-pairing' } },
    },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 2, result: { status: 'pending' } } },
    { op: 'client_close' },
  ];
  const peer = await startPeer(steps, clock);
  const challenges = [];
  try {
    const attempt = connect({
      host: '127.0.0.1',
      port: peer.port,
      clock,
      onPairing: (challenge) => void challenges.push(challenge),
    });
    await assert.rejects(attempt, (error) => error instanceof PairingExpiredError && error.reason === 'pair_expired');
    await peer.done;
    assert.deepEqual(challenges, [
      { pairCode: '123456', displayCode: '123-456', command: '/mcremote pair 123-456', expiresInSeconds: 1 },
    ]);
    assert.deepEqual(peer.unexpected(), { lines: [], connections: 0 });
  } finally {
    await peer.close();
  }
});

const authRequired = [
  { op: 'connect' },
  { op: 'client_send', message: { jsonrpc: '2.0', id: 1, method: 'hello', params: { protocol: '24.0.0' } } },
  {
    op: 'peer_send',
    message: { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'auth required', data: { reason: 'auth_required' } } },
  },
  { op: 'peer_eof' },
];
const pairBegin = [
  { op: 'connect' },
  { op: 'client_send', message: { jsonrpc: '2.0', id: 1, method: 'auth.pairBegin', params: { token_type: 'session' } } },
  {
    op: 'peer_send',
    message: { jsonrpc: '2.0', id: 1, result: { pairing_id: 'test-pairing', pair_code: '123456', expires_in: 120 } },
  },
];
const poll = (id) => ({
  op: 'client_send',
  message: { jsonrpc: '2.0', id, method: 'auth.pairPoll', params: { pairing_id: 'test-pairing' } },
});
const pending = (id) => ({ op: 'peer_send', message: { jsonrpc: '2.0', id, result: { status: 'pending' } } });
// F1-AU-12の、応答の前に切れたpollまで。
const lostPoll = [...authRequired, ...pairBegin, poll(2), pending(2), poll(3), { op: 'peer_eof' }];

// F1-AU-12の先。F1はここをcaseにしていない。
test('2026-11-12-05 応答の前に切れたpollの後、同じpairing_idの次のpollを新しい接続で送り、承認の後にtokenつきのhelloへ進む', async () => {
  const steps = [
    ...lostPoll,
    { op: 'connect' },
    poll(1),
    pending(1),
    { op: 'approve_pairing' },
    poll(2),
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 2, result: { status: 'ok', token: 'test-token' } } },
    { op: 'client_close' },
    { op: 'connect' },
    {
      op: 'client_send',
      message: { jsonrpc: '2.0', id: 1, method: 'hello', params: { protocol: '24.0.0', auth: { token: 'test-token' } } },
    },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: HELLO_RESULT } },
  ];
  const clock = new FakeClock();
  const peer = await startPeer(steps, clock);
  let challenges = 0;
  try {
    const remote = await connect({
      host: '127.0.0.1',
      port: peer.port,
      clock,
      credentials: memoryCredentialStore(),
      onPairing: () => void challenges++,
    });
    await peer.done;
    assert.deepEqual(remote.hello, HELLO_RESULT);
    assert.equal(challenges, 1);
    assert.equal(peer.received().filter((message) => message.method === 'auth.pairBegin').length, 1);
    assert.deepEqual(peer.unexpected(), { lines: [], connections: 0 });
    await remote.close();
  } finally {
    await peer.close();
  }
});

test('2026-11-12-05 続けたpollがpair_not_foundで失敗したら、二度目のpairingをせずにapplicationへ失敗を返す', async () => {
  const steps = [
    ...lostPoll,
    { op: 'connect' },
    poll(1),
    {
      op: 'peer_send',
      message: { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'not found', data: { reason: 'pair_not_found' } } },
    },
    { op: 'client_close' },
  ];
  const clock = new FakeClock();
  const peer = await startPeer(steps, clock);
  let challenges = 0;
  try {
    const attempt = connect({ host: '127.0.0.1', port: peer.port, clock, onPairing: () => void challenges++ });
    await Promise.all([
      assert.rejects(attempt, (error) => error instanceof RemoteError && error.reason === 'pair_not_found'),
      peer.done,
    ]);
    assert.equal(challenges, 1);
    assert.deepEqual(peer.unexpected(), { lines: [], connections: 0 });
  } finally {
    await peer.close();
  }
});

test('setBlockの文字列はstateを指定しないblock IDとして送る', async () => {
  const steps = [
    { op: 'connect' },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 1, method: 'hello', params: { protocol: '24.0.0' } } },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: HELLO_RESULT } },
    {
      op: 'client_send',
      message: { jsonrpc: '2.0', id: 2, method: 'world.setBlock', params: [1, 2, 3, { block_id: 'gold_block', state: {} }] },
    },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 2, result: null } },
    { op: 'client_close' },
  ];
  const peer = await startPeer(steps, new FakeClock());
  try {
    const remote = await connect({ host: '127.0.0.1', port: peer.port });
    assert.deepEqual(remote.hello, HELLO_RESULT);
    assert.equal(await remote.setBlock(1, 2, 3, 'gold_block'), undefined);
    await remote.close();
    await peer.done;
    assert.equal(remote.state, 'closed');
  } finally {
    await peer.close();
  }
});

test('setBlocksとgetBlocksがwire contractどおりに往復する', async () => {
  const blocks = [
    { block_id: 'minecraft:stone', state: {} },
    { block_id: 'minecraft:oak_log', state: { axis: 'y' } },
  ];
  const steps = [
    { op: 'connect' },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 1, method: 'hello', params: { protocol: '24.0.0' } } },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: HELLO_RESULT } },
    {
      op: 'client_send',
      message: {
        jsonrpc: '2.0',
        id: 2,
        method: 'world.setBlocks',
        params: [0, 1, 0, 1, 1, 0, { block_id: 'stone', state: {} }],
      },
    },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 2, result: null } },
    {
      op: 'client_send',
      message: {
        jsonrpc: '2.0',
        id: 3,
        method: 'world.setBlocks',
        params: [0, 2, 0, 1, 2, 0, { block_id: 'minecraft:oak_log', state: { axis: 'y' } }],
      },
    },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 3, result: null } },
    {
      op: 'client_send',
      message: { jsonrpc: '2.0', id: 4, method: 'world.getBlocks', params: [0, 1, 0, 1, 1, 0] },
    },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 4, result: blocks } },
    { op: 'client_close' },
  ];
  const peer = await startPeer(steps, new FakeClock());
  try {
    const remote = await connect({ host: '127.0.0.1', port: peer.port });
    await remote.setBlocks(0, 1, 0, 1, 1, 0, 'stone');
    await remote.setBlocks(0, 2, 0, 1, 2, 0, { block_id: 'minecraft:oak_log', state: { axis: 'y' } });
    assert.deepEqual(await remote.getBlocks(0, 1, 0, 1, 1, 0), blocks);
    await remote.close();
    await peer.done;
    assert.deepEqual(peer.unexpected(), { lines: [], connections: 0 });
  } finally {
    await peer.close();
  }
});

test('setBuildModeと呼び出し単位のmodeでFAST/TRACE/DEBUGとchat.postの境界を守る', async () => {
  const clock = new FakeClock();
  const steps = [
    { op: 'connect' },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 1, method: 'hello', params: { protocol: '24.0.0' } } },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: HELLO_RESULT } },
    // FASTではid無しnotificationを送る。postToChatはFAST中でもid付きrequestを送る。
    {
      op: 'client_send',
      message: {
        jsonrpc: '2.0',
        method: 'world.setBlock',
        params: [1, 2, 3, { block_id: 'gold_block', state: {} }],
      },
    },
    {
      op: 'client_send',
      message: {
        jsonrpc: '2.0',
        method: 'world.setBlocks',
        params: [0, 0, 0, 2, 0, 2, { block_id: 'stone', state: {} }],
      },
    },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 2, method: 'chat.post', params: ['hello'] } },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 2, result: null } },
    // TRACEは既定250ms、setBlocksでも1回だけ待つ。
    {
      op: 'client_send',
      message: {
        jsonrpc: '2.0',
        id: 3,
        method: 'world.setBlocks',
        params: [0, 1, 0, 1, 1, 0, { block_id: 'glass', state: {} }],
      },
    },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 3, result: null } },
    // traceDelayMs: 0 ではsleepしない。2000msは許容する。
    {
      op: 'client_send',
      message: {
        jsonrpc: '2.0',
        id: 4,
        method: 'world.setBlock',
        params: [2, 2, 2, { block_id: 'dirt', state: {} }],
      },
    },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 4, result: null } },
    {
      op: 'client_send',
      message: {
        jsonrpc: '2.0',
        id: 5,
        method: 'world.setBlock',
        params: [3, 3, 3, { block_id: 'oak_planks', state: {} }],
      },
    },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 5, result: null } },
    // serverがerrorを返した時はTRACEでも待たない。
    {
      op: 'client_send',
      message: {
        jsonrpc: '2.0',
        id: 6,
        method: 'world.setBlock',
        params: [4, 4, 4, { block_id: 'nope', state: {} }],
      },
    },
    {
      op: 'peer_send',
      message: { jsonrpc: '2.0', id: 6, error: { code: -32602, message: 'unknown', data: { reason: 'unknown_block' } } },
    },
    { op: 'client_close' },
  ];
  const peer = await startPeer(steps, clock);
  try {
    const remote = await connect({ host: '127.0.0.1', port: peer.port, clock });
    assert.equal(remote.buildMode, 'DEBUG');
    assert.equal(remote.traceDelayMs, 250);

    remote.setBuildMode('FAST');
    await remote.setBlock(1, 2, 3, 'gold_block');
    await remote.setBlocks(0, 0, 0, 2, 0, 2, 'stone');
    await remote.postToChat('hello');

    remote.setBuildMode('TRACE');
    await remote.setBlocks(0, 1, 0, 1, 1, 0, 'glass');
    assert.deepEqual(clock.slept, [250]);

    await remote.setBlock(2, 2, 2, 'dirt', { traceDelayMs: 0 });
    assert.deepEqual(clock.slept, [250]);

    remote.setBuildMode('TRACE', { traceDelayMs: 2000 });
    await remote.setBlock(3, 3, 3, 'oak_planks');
    assert.deepEqual(clock.slept, [250, 2000]);

    await assert.rejects(remote.setBlock(4, 4, 4, 'nope'), (err) => err instanceof RemoteError && err.reason === 'unknown_block');
    assert.deepEqual(clock.slept, [250, 2000]);

    // 範囲外や不正なmodeはRangeErrorになり、旧設定を壊さない。
    assert.throws(() => remote.setBuildMode('FAST', { traceDelayMs: -1 }), RangeError);
    assert.throws(() => remote.setBuildMode('FAST', { traceDelayMs: 2001 }), RangeError);
    assert.throws(() => remote.setBuildMode('FAST', { traceDelayMs: Number.NaN }), RangeError);
    assert.throws(() => remote.setBuildMode('UNKNOWN'), RangeError);
    assert.equal(remote.buildMode, 'TRACE');
    assert.equal(remote.traceDelayMs, 2000);
    await assert.rejects(remote.setBlock(0, 0, 0, 'stone', { traceDelayMs: 2001 }), RangeError);

    await remote.close();
    await peer.done;
    assert.deepEqual(peer.unexpected(), { lines: [], connections: 0 });
  } finally {
    await peer.close();
  }
});

test('flushは再接続前のepochを除外し、失敗したflushを挟んでも再接続事実を保つ', async () => {
  const steps = [
    // c1 (epoch 0)
    { op: 'connect' },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 1, method: 'hello', params: { protocol: '24.0.0' } } },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: HELLO_RESULT } },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 2, method: 'connection.flush', params: [] } },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 2, result: null } },
    { op: 'peer_eof' },
    // c2 (epoch 1): 最初のflushが応答前にEOFで落ちる
    { op: 'connect' },
    {
      op: 'client_send',
      message: {
        jsonrpc: '2.0',
        id: 1,
        method: 'hello',
        params: { protocol: '24.0.0', build: { dimension: 'minecraft:overworld', origin: [200, 0, 200] } },
      },
    },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: HELLO_RESULT } },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 2, method: 'connection.flush', params: [] } },
    { op: 'peer_eof' },
    // c3 (epoch 2): 次のflushはepoch 0と1の両方を除外し、同じc3での2回目flushは再接続なし
    { op: 'connect' },
    {
      op: 'client_send',
      message: {
        jsonrpc: '2.0',
        id: 1,
        method: 'hello',
        params: { protocol: '24.0.0', build: { dimension: 'minecraft:overworld', origin: [200, 0, 200] } },
      },
    },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: HELLO_RESULT } },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 2, method: 'connection.flush', params: [] } },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 2, result: null } },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 3, method: 'connection.flush', params: [] } },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 3, result: null } },
    { op: 'client_close' },
  ];
  const peer = await startPeer(steps, new FakeClock());
  try {
    const remote = await connect({ host: '127.0.0.1', port: peer.port });
    assert.deepEqual(await remote.flush(), {
      reconnectedSincePreviousFlush: false,
      epoch: 0,
      excludedEpochs: [],
    });

    await remote.closed;
    await assert.rejects(remote.flush(), CompletionUnknownError);
    assert.deepEqual(await remote.flush(), {
      reconnectedSincePreviousFlush: true,
      epoch: 2,
      excludedEpochs: [0, 1],
    });
    assert.deepEqual(await remote.flush(), {
      reconnectedSincePreviousFlush: false,
      epoch: 2,
      excludedEpochs: [],
    });

    await remote.close();
    await peer.done;
    assert.deepEqual(peer.unexpected(), { lines: [], connections: 0 });
  } finally {
    await peer.close();
  }
});

test('setDimensionとsetOriginはserverの確定値でbuildを更新し、再接続時にも戻す', async () => {
  const steps = [
    { op: 'connect' },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 1, method: 'hello', params: { protocol: '24.0.0' } } },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: HELLO_RESULT } },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 2, method: 'build.setDimension', params: ['the_nether'] } },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 2, result: { dimension: 'minecraft:the_nether', origin: [200, 0, 200] } } },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 3, method: 'build.setOrigin', params: [10, 64, -20] } },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 3, result: { dimension: 'minecraft:the_nether', origin: [10, 64, -20] } } },
    // 失敗したsetterはbuildを更新しない。
    { op: 'client_send', message: { jsonrpc: '2.0', id: 4, method: 'build.setDimension', params: ['bad'] } },
    {
      op: 'peer_send',
      message: { jsonrpc: '2.0', id: 4, error: { code: -32602, message: 'unknown', data: { reason: 'unknown_dimension' } } },
    },
    { op: 'peer_eof' },
    { op: 'connect' },
    {
      op: 'client_send',
      message: {
        jsonrpc: '2.0',
        id: 1,
        method: 'hello',
        params: { protocol: '24.0.0', build: { dimension: 'minecraft:the_nether', origin: [10, 64, -20] } },
      },
    },
    {
      op: 'peer_send',
      message: {
        jsonrpc: '2.0',
        id: 1,
        result: { ...HELLO_RESULT, dimension: 'minecraft:the_nether', origin: [10, 64, -20] },
      },
    },
    { op: 'client_send', message: { jsonrpc: '2.0', id: 2, method: 'world.getBlock', params: [0, 0, 0] } },
    { op: 'peer_send', message: { jsonrpc: '2.0', id: 2, result: { block_id: 'minecraft:netherrack', state: {} } } },
    { op: 'client_close' },
  ];
  const peer = await startPeer(steps, new FakeClock());
  try {
    const remote = await connect({ host: '127.0.0.1', port: peer.port });
    assert.deepEqual(remote.build, { dimension: 'minecraft:overworld', origin: [200, 0, 200] });

    assert.deepEqual(await remote.setDimension('the_nether'), {
      dimension: 'minecraft:the_nether',
      origin: [200, 0, 200],
    });
    assert.deepEqual(await remote.setOrigin(10, 64, -20), {
      dimension: 'minecraft:the_nether',
      origin: [10, 64, -20],
    });
    await assert.rejects(remote.setDimension('bad'), (err) => err instanceof RemoteError && err.reason === 'unknown_dimension');
    assert.deepEqual(remote.build, { dimension: 'minecraft:the_nether', origin: [10, 64, -20] });

    await remote.closed;
    const block = await remote.getBlock(0, 0, 0);
    assert.equal(block.block_id, 'minecraft:netherrack');

    await remote.close();
    await peer.done;
    assert.deepEqual(peer.unexpected(), { lines: [], connections: 0 });
  } finally {
    await peer.close();
  }
});

test('getCatalogはSHA-256とhelloのcatalogHashを検証し、不正なcatalogを拒む', async () => {
  const catalogBody = {
    block: {
      'minecraft:stone': { states: {}, default_state: {} },
      'minecraft:oak_slab': {
        states: { waterlogged: [false, true], type: ['bottom', 'double', 'top'] },
        default_state: { waterlogged: false, type: 'bottom' },
      },
    },
    entity: { 'minecraft:cow': {} },
    particle: { 'minecraft:flame': {} },
  };
  const validHash = await computeCatalogHash(catalogBody);

  // 正常系（helloはsnake_caseのcatalog_hashでも一致を確認する）
  {
    const { catalogHash: _omitted, ...restHello } = HELLO_RESULT;
    void _omitted;
    const steps = [
      { op: 'connect' },
      { op: 'client_send', message: { jsonrpc: '2.0', id: 1, method: 'hello', params: { protocol: '24.0.0' } } },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: { ...restHello, catalog_hash: validHash } } },
      { op: 'client_send', message: { jsonrpc: '2.0', id: 2, method: 'catalog.get', params: [] } },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 2, result: { catalogHash: validHash, ...catalogBody } } },
      { op: 'client_close' },
    ];
    const peer = await startPeer(steps, new FakeClock());
    try {
      const remote = await connect({ host: '127.0.0.1', port: peer.port });
      const catalog = await remote.getCatalog();
      assert.equal(catalog.catalogHash, validHash);
      assert.deepEqual(catalog.block['minecraft:oak_slab'].default_state, { waterlogged: false, type: 'bottom' });
      await remote.close();
      await peer.done;
    } finally {
      await peer.close();
    }
  }

  // SHA-256不一致・hello不一致・2026-08-02-04違反はすべてMcRemoteErrorになる
  const badVariants = [
    {
      name: 'helloのcatalogHashと違う',
      helloHash: '0'.repeat(64),
      payload: { catalogHash: validHash, ...catalogBody },
    },
    {
      name: '本体とcatalogHashが一致しない',
      helloHash: null,
      payload: { catalogHash: 'f'.repeat(64), ...catalogBody },
    },
    {
      name: 'default_stateのkey欠落',
      helloHash: null,
      payload: await (async () => {
        const body = {
          block: { 'minecraft:oak_log': { states: { axis: ['x', 'y', 'z'] }, default_state: {} } },
          entity: {},
          particle: {},
        };
        return { catalogHash: await computeCatalogHash(body), ...body };
      })(),
    },
    {
      name: 'allowedが空配列',
      helloHash: null,
      payload: await (async () => {
        const body = {
          block: { 'minecraft:oak_log': { states: { axis: [] }, default_state: { axis: 'y' } } },
          entity: {},
          particle: {},
        };
        return { catalogHash: await computeCatalogHash(body), ...body };
      })(),
    },
    {
      name: 'allowedに異種型を混在',
      helloHash: null,
      payload: await (async () => {
        const body = {
          block: { 'minecraft:test': { states: { power: [0, '1'] }, default_state: { power: 0 } } },
          entity: {},
          particle: {},
        };
        return { catalogHash: await computeCatalogHash(body), ...body };
      })(),
    },
    {
      name: 'default_stateがallowedに含まれない',
      helloHash: null,
      payload: await (async () => {
        const body = {
          block: { 'minecraft:oak_log': { states: { axis: ['x', 'z'] }, default_state: { axis: 'y' } } },
          entity: {},
          particle: {},
        };
        return { catalogHash: await computeCatalogHash(body), ...body };
      })(),
    },
  ];

  for (const variant of badVariants) {
    const steps = [
      { op: 'connect' },
      { op: 'client_send', message: { jsonrpc: '2.0', id: 1, method: 'hello', params: { protocol: '24.0.0' } } },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 1, result: { ...HELLO_RESULT, catalogHash: variant.helloHash } } },
      { op: 'client_send', message: { jsonrpc: '2.0', id: 2, method: 'catalog.get', params: [] } },
      { op: 'peer_send', message: { jsonrpc: '2.0', id: 2, result: variant.payload } },
      { op: 'client_close' },
    ];
    const peer = await startPeer(steps, new FakeClock());
    try {
      const remote = await connect({ host: '127.0.0.1', port: peer.port });
      await assert.rejects(remote.getCatalog(), McRemoteError, variant.name);
      await remote.close();
      await peer.done;
    } finally {
      await peer.close();
    }
  }
});
