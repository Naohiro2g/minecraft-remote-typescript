// 一般用途のClient API。接続、hello、world.setBlock／world.getBlock、close、切れた後のつなぎ直し。
import { isDeepStrictEqual } from 'node:util';

import { type CatalogResult, parseCatalogResult } from './catalog.ts';
import { type Clock, systemClock } from './clock.ts';
import { type CredentialKey, type CredentialStore, noCredentialStore } from './credentials.ts';
import {
  CompletionUnknownError,
  ConnectionError,
  McRemoteError,
  NotSentError,
  PairingExpiredError,
  ProtocolMismatchError,
  RemoteError,
} from './errors.ts';
import {
  type BlockSpec,
  type BlockValue,
  type BuildContext,
  type BuildMode,
  type ClientIdentity,
  DEFAULT_PORT,
  DEFAULT_TRACE_DELAY_MS,
  type HelloResult,
  MAX_TRACE_DELAY_MS,
  PROTOCOL_VERSION,
  type Position,
  helloCatalogHash,
  isCompatibleProtocol,
} from './protocol.ts';
import { RpcConnection, type RpcConnectionOptions } from './rpc.ts';

export interface ConnectOptions {
  host: string;
  /** 既定は25575。 */
  port?: number;
  /** helloと`auth.pairBegin`の`client`。省くと送らない。 */
  client?: ClientIdentity;
  /** 最初のhelloの`build`。省くとserverの既定になる。 */
  build?: BuildContext;
  /** session tokenの置き場所。既定は何も保存しない。 */
  credentials?: CredentialStore;
  /** pair codeを人に見せる。渡したときだけ、`connect()`の中で必要ならpairingする。つなぎ直しではpairingしない。 */
  onPairing?: PairingHandler;
  /** 申告するprotocol。既定は`PROTOCOL_VERSION`。 */
  protocol?: string;
  /**
   * 応答待ちがある間、その接続で最後に受信してから待つ長さ（ms）。超えたら応答待ちを`CompletionUnknownError`にして、
   * 接続を回収する。既定は15分。`Infinity`なら回収しない。呼び出しごとに延ばせる（`CallOptions`）。
   */
  responseTimeout?: number;
  /** TCPのkeepaliveを始めるまでの静かな時間（ms）。切れた接続を見つける。`false`なら使わない。既定は3分。 */
  keepAliveDelay?: number | false;
  /** 切れた後の次の呼び出しで、自動でつなぎ直す。既定は有効。`false`で無効。 */
  reconnect?: boolean | ReconnectOptions;
  /** つなぎ直したことを知らせる。 */
  onReconnect?: (event: ReconnectEvent) => void;
  /** pairing、つなぎ直し、`responseTimeout`の時計（test用）。 */
  clock?: Clock;
}

/** つなぎ直しの間隔（ms）。間隔はばらつかせながら倍にしていき、`giveUpAfter`を超える前に諦める。 */
export interface ReconnectOptions {
  /** 既定は500。 */
  initialDelay?: number;
  /** 既定は30秒。 */
  maxDelay?: number;
  /** 既定は5分。 */
  giveUpAfter?: number;
}

/**
 * つなぎ直した後のhello。つなぎ直したことと、切れていた間のeventが失われたことを知らせる。
 * 前の接続で得たentity handleやevent cursorは、新しい接続では使えない。
 */
export interface ReconnectEvent {
  readonly previous: HelloResult;
  readonly hello: HelloResult;
  readonly serverChanged: boolean;
  readonly sessionChanged: boolean;
  readonly catalogHashChanged: boolean;
}

export interface CallOptions {
  /** この応答を待つ間だけ、`responseTimeout`を延ばす（ms）。短くはしない。 */
  responseTimeout?: number;
}

export interface BuildModeOptions {
  /** TRACEの成功後に待つ長さ（ms、0〜2000）。省くと今の設定（既定は250）を保つ。 */
  traceDelayMs?: number;
}

export interface SetBlockOptions extends CallOptions {
  /** この呼び出しの実行mode。省くと今のbuildMode（既定はDEBUG）。 */
  mode?: BuildMode;
  /** TRACEの成功後に待つ長さ（ms、0〜2000）。省くと今のtraceDelayMs。 */
  traceDelayMs?: number;
}

export interface FlushResult {
  /** 前回の成功したflushの後（最初はconnectの後）につなぎ直したか（2026-11-11-01⑤B）。 */
  readonly reconnectedSincePreviousFlush: boolean;
  /** このflushが保証する接続のepoch（最初の接続が0、つなぎ直すたびに+1）。 */
  readonly epoch: number;
  /** 前回のflush以降に閉じて保証から外れた接続のepoch。 */
  readonly excludedEpochs: readonly number[];
}

export type PairingHandler = (challenge: PairingChallenge) => void | Promise<void>;

/** pairingの間、表示してよい情報。`pairing_id`は渡さない。 */
export interface PairingChallenge {
  /** wireの6桁の数字。 */
  readonly pairCode: string;
  /** 人に見せる形（`NNN-NNN`）。 */
  readonly displayCode: string;
  /** Minecraftの中で実行するcommand（`/mcremote pair NNN-NNN`）。 */
  readonly command: string;
  readonly expiresInSeconds: number;
}

// 該当のtokenを消してpairingへ戻るreason（DECISIONS 2026-08-30-03）。
const REJECTED_TOKEN_REASONS = new Set(['token_expired', 'token_revoked', 'token_not_found', 'token_invalid']);

// auth.pairPollの間隔（wire 6.5の非規範の目安、1〜2秒）。
const PAIR_POLL_INTERVAL_MS = 1500;

// 応答待ちの最後の上限は15分（DECISIONS 2026-11-13-02）。
const DEFAULT_RESPONSE_TIMEOUT_MS = 15 * 60_000;
// Linuxでは、最初のprobeまで3分、Node.jsの既定で1秒間隔のprobeを10回送り、無応答なら約3分10秒で切れる。
const DEFAULT_KEEPALIVE_DELAY_MS = 3 * 60_000;
const DEFAULT_RECONNECT: Required<ReconnectOptions> = { initialDelay: 500, maxDelay: 30_000, giveUpAfter: 5 * 60_000 };

// 成功resultが今のbuild contextを返すsetter（wire 5.1）。
const BUILD_SETTERS = new Set(['build.setDimension', 'build.setOrigin']);

interface Session {
  connection: RpcConnection;
  hello: HelloResult;
}

/**
 * 接続してhelloを通し、使える状態のclientを返す。
 *
 * まず保存済みのtokenでhelloを試す。`token_*`ではそのtokenを消してtokenなしのhelloからやり直し、
 * `auth_required`のときだけpairingする（wire 6.5）。pairingは一回の`connect()`につき一度だけ。途中で接続が切れたら、
 * 期限の内なら新しい接続でpollを続け、続けたpollが失敗したらそのerrorを投げる。
 * `onPairing`を渡さなければpairingせず、serverのerrorをそのまま投げる。
 */
export async function connect(options: ConnectOptions): Promise<MinecraftRemote> {
  reconnectPolicy(options.reconnect);
  const session = await establish(options, options.build, options.onPairing);
  return new MinecraftRemote(options, session);
}

async function establish(
  options: ConnectOptions,
  build: BuildContext | undefined,
  onPairing: PairingHandler | undefined,
): Promise<Session> {
  const credentials = options.credentials ?? noCredentialStore();
  const key = credentialKey(options);
  let token = await credentials.load(key);
  let paired = false;
  for (;;) {
    try {
      return await openSession(options, token, build);
    } catch (error) {
      if (!(error instanceof RemoteError) || error.reason === undefined) throw error;
      if (token !== undefined && REJECTED_TOKEN_REASONS.has(error.reason)) {
        await credentials.delete(key);
        token = undefined;
        // pairingしなくても、tokenなしのhelloへ戻る（DECISIONS 2026-11-11-01⑦）。
        if (!paired) continue;
        throw error;
      }
      if (error.reason !== 'auth_required' || paired || !onPairing) throw error;
      token = await pair(options, onPairing);
      paired = true;
      await credentials.save(key, token);
    }
  }
}

// pairingは専用の接続で行い、終わったら閉じる（helloは新しい接続で送る）。
// 途中で接続が切れたら、期限の内なら、同じpairing_idの次のpollを新しい接続で送って続ける（DECISIONS 2026-11-12-05）。
async function pair(options: ConnectOptions, onPairing: PairingHandler): Promise<string> {
  const clock = options.clock ?? systemClock;
  const open = () => RpcConnection.open(options.host, options.port ?? DEFAULT_PORT, connectionOptions(options));
  let connection = await open();
  try {
    const begin = await connection.request('auth.pairBegin', {
      token_type: 'session',
      ...(options.client && { client: options.client }),
    });
    if (!isPairBeginResult(begin)) throw new McRemoteError('auth.pairBegin result is malformed');
    const deadline = clock.now() + begin.expires_in * 1000;
    const displayCode = /^\d{6}$/.test(begin.pair_code)
      ? `${begin.pair_code.slice(0, 3)}-${begin.pair_code.slice(3)}`
      : begin.pair_code;
    await onPairing({
      pairCode: begin.pair_code,
      displayCode,
      command: `/mcremote pair ${displayCode}`,
      expiresInSeconds: begin.expires_in,
    });
    for (;;) {
      if (connection.state === 'closed') connection = await open();
      const token = await pollOnce(connection, begin.pairing_id);
      if (token !== undefined) return token;
      await clock.sleep(PAIR_POLL_INTERVAL_MS);
      // 期限を過ぎたら、次のpollを送らずにclientが判断して止める（DECISIONS 2026-11-11-01⑧）。
      if (clock.now() >= deadline) throw new PairingExpiredError();
    }
  } finally {
    await connection.close();
  }
}

// 承認されたらtoken、まだならundefined。応答の前に接続が切れたpollは完了不明として終え、undefinedにする。
// 次のpollはその送り直しではなく、pollの続き（DECISIONS 2026-11-12-05）。
async function pollOnce(connection: RpcConnection, pairingId: string): Promise<string | undefined> {
  let poll: unknown;
  try {
    poll = await connection.request('auth.pairPoll', { pairing_id: pairingId });
  } catch (error) {
    if (error instanceof CompletionUnknownError) return undefined;
    throw error;
  }
  const status = (poll as { status?: unknown } | null)?.status;
  if (status === 'ok' && typeof (poll as { token?: unknown }).token === 'string') return (poll as { token: string }).token;
  if (status !== 'pending') throw new McRemoteError('auth.pairPoll result is malformed');
  return undefined;
}

async function openSession(
  options: ConnectOptions,
  token: string | undefined,
  build: BuildContext | undefined,
): Promise<Session> {
  const connection = await RpcConnection.open(options.host, options.port ?? DEFAULT_PORT, connectionOptions(options));
  const protocol = options.protocol ?? PROTOCOL_VERSION;
  try {
    const hello = await connection.request('hello', {
      protocol,
      ...(options.client && { client: options.client }),
      ...(token !== undefined && { auth: { token } }),
      ...(build && { build }),
    });
    if (!isHelloResult(hello)) throw new McRemoteError('hello result is malformed');
    // 互換でなければ、次のrequestを送らずに閉じる（DECISIONS 2026-11-12-01）。
    if (!isCompatibleProtocol(protocol, hello.protocol)) {
      throw new ProtocolMismatchError({ source: 'client', server: hello.protocol, clientRequires: protocol });
    }
    return { connection, hello };
  } catch (error) {
    await connection.close();
    if (error instanceof RemoteError && error.reason === 'protocol_mismatch') {
      throw new ProtocolMismatchError({
        source: 'server',
        server: stringField(error.data, 'server'),
        clientRequires: stringField(error.data, 'client_requires'),
        cause: error,
      });
    }
    throw error;
  }
}

export class MinecraftRemote {
  readonly #options: ConnectOptions;
  #connection: RpcConnection;
  #hello: HelloResult;
  // 最後に成功を確かめたbuild context。つなぎ直したhelloの`build`で戻す（DECISIONS 2026-11-11-01⑤）。
  #build: BuildContext;
  #buildMode: BuildMode = 'DEBUG';
  #traceDelayMs = DEFAULT_TRACE_DELAY_MS;
  #epoch = 0;
  #lastFlushedEpoch = 0;
  #reconnecting: Promise<RpcConnection> | undefined;
  #closedByApplication = false;

  /** @internal `connect()`で作る。 */
  constructor(options: ConnectOptions, session: Session) {
    this.#options = options;
    this.#connection = session.connection;
    this.#hello = session.hello;
    this.#build = buildOf(session.hello);
  }

  /** 今の接続のhelloの成功result。つなぎ直すと変わる。 */
  get hello(): HelloResult {
    return this.#hello;
  }

  /** 最後に確かめたbuild context（dimensionとorigin）。 */
  get build(): BuildContext {
    return { dimension: this.#build.dimension, origin: [...this.#build.origin] as Position };
  }

  /** `setBlock` / `setBlocks`の既定の実行mode。 */
  get buildMode(): BuildMode {
    return this.#buildMode;
  }

  /** TRACE modeの成功後に待つ長さ（ms）。 */
  get traceDelayMs(): number {
    return this.#traceDelayMs;
  }

  /**
   * `world.setBlock` / `world.setBlocks`の実行modeとTRACEの待ち時間を設定する（wire 3.5）。
   * 不正なmodeまたは範囲外の`traceDelayMs`（0〜2000）では`RangeError`を投げ、今の設定を保つ。
   */
  setBuildMode(mode: BuildMode, options?: BuildModeOptions): void {
    checkBuildMode(mode);
    if (options?.traceDelayMs !== undefined) checkTraceDelay(options.traceDelayMs);
    this.#buildMode = mode;
    if (options?.traceDelayMs !== undefined) this.#traceDelayMs = options.traceDelayMs;
  }

  /**
   * `open`：つながっている。`disconnected`：切れていて、次の呼び出しでつなぎ直す。
   * `closed`：applicationが閉じたか、つなぎ直しが無効で切れた。
   */
  get state(): 'open' | 'disconnected' | 'closed' {
    if (this.#closedByApplication) return 'closed';
    if (this.#connection.state === 'open') return 'open';
    return reconnectPolicy(this.#options.reconnect) ? 'disconnected' : 'closed';
  }

  /** 今の接続が閉じたときにresolveする。 */
  get closed(): Promise<void> {
    return this.#connection.closed;
  }

  /**
   * 1ブロックを置く。座標はbuild originからの相対。文字列はstateを指定しないblock IDとして送る。
   * 値の検査はserverが行い、拒否はRemoteError（`unknown_block`、`invalid_property_value`など）になる。
   */
  async setBlock(
    x: number,
    y: number,
    z: number,
    block: BlockSpec | string,
    options?: SetBlockOptions,
  ): Promise<void> {
    await this.#writeBlocks('world.setBlock', [x, y, z, toBlockSpec(block)], options);
  }

  /**
   * 直方体の領域へ同じブロックを一括で置く。座標はbuild originからの相対。
   * TRACEでは呼び出し全体で1回だけ待つ。
   */
  async setBlocks(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    block: BlockSpec | string,
    options?: SetBlockOptions,
  ): Promise<void> {
    await this.#writeBlocks('world.setBlocks', [x1, y1, z1, x2, y2, z2, toBlockSpec(block)], options);
  }

  /** 1ブロックを読む。block_idは完全修飾、stateはfull state。 */
  async getBlock(x: number, y: number, z: number, options?: CallOptions): Promise<BlockValue> {
    return (await this.#request('world.getBlock', [x, y, z], options)) as BlockValue;
  }

  /** 直方体の領域のブロックをx外側・y中間・z内側の昇順で読む（各軸10以下、最大1000件）。 */
  async getBlocks(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    options?: CallOptions,
  ): Promise<BlockValue[]> {
    const result = await this.#request('world.getBlocks', [x1, y1, z1, x2, y2, z2], options);
    if (!Array.isArray(result)) throw new McRemoteError('world.getBlocks result is malformed');
    return result as BlockValue[];
  }

  /**
   * 今の接続で先に送ったFAST等の完了を待つ（`connection.flush`）。
   * 前回のflush以降につなぎ直していた場合は、旧接続のFASTをこのflushが保証しないことを戻り値で示す。
   */
  async flush(options?: CallOptions): Promise<FlushResult> {
    const connection = await this.#ready('connection.flush');
    const targetEpoch = this.#epoch;
    const startEpoch = this.#lastFlushedEpoch;
    await connection.request('connection.flush', [], options);
    const excludedEpochs: number[] = [];
    for (let epoch = startEpoch; epoch < targetEpoch; epoch++) excludedEpochs.push(epoch);
    if (targetEpoch > this.#lastFlushedEpoch) this.#lastFlushedEpoch = targetEpoch;
    return {
      reconnectedSincePreviousFlush: targetEpoch > startEpoch,
      epoch: targetEpoch,
      excludedEpochs,
    };
  }

  /** Minecraftのチャットへ1行送る（`chat.post`、常にid付きrequest）。 */
  async postToChat(message: string, options?: CallOptions): Promise<void> {
    await this.#request('chat.post', [message], options);
  }

  /** 建築するdimensionを切り替え、server正準のbuild contextを返す（`build.setDimension`）。 */
  async setDimension(dimension: string, options?: CallOptions): Promise<BuildContext> {
    const result = await this.#request('build.setDimension', [dimension], options);
    if (!isBuildResult(result)) throw new McRemoteError('build.setDimension result is malformed');
    this.#build = buildOf(result);
    return this.build;
  }

  /** 建築原点を切り替え、server正準のbuild contextを返す（`build.setOrigin`）。 */
  async setOrigin(x: number, y: number, z: number, options?: CallOptions): Promise<BuildContext> {
    const result = await this.#request('build.setOrigin', [x, y, z], options);
    if (!isBuildResult(result)) throw new McRemoteError('build.setOrigin result is malformed');
    this.#build = buildOf(result);
    return this.build;
  }

  /** 稼働中serverのcatalog（block/entity/particle）を取得し、SHA-256と`hello`のhashを検証して返す。 */
  async getCatalog(options?: CallOptions): Promise<CatalogResult> {
    const connection = await this.#ready('catalog.get');
    const expectedHash = helloCatalogHash(this.#hello);
    const raw = await connection.request('catalog.get', [], options);
    return parseCatalogResult(raw, expectedHash);
  }

  /** このAPIがまだ投影していないmethodを、そのまま呼ぶ。 */
  async call(method: string, params: unknown[] | Record<string, unknown>, options?: CallOptions): Promise<unknown> {
    const result = await this.#request(method, params, options);
    if (BUILD_SETTERS.has(method) && isBuildResult(result)) this.#build = buildOf(result);
    return result;
  }

  /** 接続を閉じる。この後はつなぎ直さない。つなぎ直しの途中なら、つながった接続はそのまま閉じる。 */
  async close(): Promise<void> {
    this.#closedByApplication = true;
    await this.#connection.close();
  }

  async #writeBlocks(
    method: 'world.setBlock' | 'world.setBlocks',
    params: unknown[],
    options: SetBlockOptions | undefined,
  ): Promise<void> {
    if (options?.mode !== undefined) checkBuildMode(options.mode);
    if (options?.traceDelayMs !== undefined) checkTraceDelay(options.traceDelayMs);
    const mode = options?.mode ?? this.#buildMode;
    const traceDelayMs = options?.traceDelayMs ?? this.#traceDelayMs;
    if (mode === 'FAST') {
      const connection = await this.#ready(method);
      await connection.notify(method, params);
      return;
    }
    await this.#request(method, params, options);
    if (mode === 'TRACE' && traceDelayMs > 0) {
      await (this.#options.clock ?? systemClock).sleep(traceDelayMs);
    }
  }

  async #request(method: string, params: unknown, options: CallOptions | undefined): Promise<unknown> {
    const connection = await this.#ready(method);
    return connection.request(method, params, options);
  }

  // 切れていたら、この呼び出しでつなぎ直す。同時の呼び出しは同じつなぎ直しを待つ（同⑤E）。
  async #ready(method: string): Promise<RpcConnection> {
    if (this.#closedByApplication) throw new NotSentError(`the client is closed; ${method} was not sent`);
    if (this.#connection.state === 'open') return this.#connection;
    const policy = reconnectPolicy(this.#options.reconnect);
    if (!policy) throw new NotSentError(`the connection is closed; ${method} was not sent`);
    this.#reconnecting ??= this.#reconnect(policy).finally(() => {
      this.#reconnecting = undefined;
    });
    try {
      return await this.#reconnecting;
    } catch (error) {
      if (error instanceof NotSentError) throw error;
      throw new NotSentError(`could not reconnect; ${method} was not sent`, { cause: error });
    }
  }

  // 保存したtokenで新しいhelloから始める。pairingは進めない（同⑤D）。版の互換判定はopenSessionでやり直す（同⑤C）。
  // 接続できないときだけ、間隔をばらつかせながら延ばして試し直す（同⑤F）。
  async #reconnect(policy: Required<ReconnectOptions>): Promise<RpcConnection> {
    const clock = this.#options.clock ?? systemClock;
    const started = clock.now();
    let delay = policy.initialDelay;
    for (;;) {
      let session: Session;
      try {
        session = await establish(this.#options, this.#build, undefined);
      } catch (error) {
        const wait = delay * (0.5 + Math.random() / 2);
        const retry = error instanceof ConnectionError && clock.now() - started + wait <= policy.giveUpAfter;
        if (!retry || this.#closedByApplication) throw error;
        await clock.sleep(wait);
        delay = Math.min(delay * 2, policy.maxDelay);
        continue;
      }
      if (this.#closedByApplication) {
        await session.connection.close();
        throw new NotSentError('the client was closed while reconnecting');
      }
      const previous = this.#hello;
      this.#epoch += 1;
      this.#connection = session.connection;
      this.#hello = session.hello;
      this.#build = buildOf(session.hello);
      this.#options.onReconnect?.({
        previous,
        hello: session.hello,
        serverChanged: !isDeepStrictEqual(previous.server, session.hello.server),
        sessionChanged: previous.session !== session.hello.session,
        catalogHashChanged: helloCatalogHash(previous) !== helloCatalogHash(session.hello),
      });
      return session.connection;
    }
  }
}

function toBlockSpec(block: BlockSpec | string): BlockSpec {
  return typeof block === 'string' ? { block_id: block, state: {} } : block;
}

function checkBuildMode(mode: BuildMode): void {
  if (mode !== 'DEBUG' && mode !== 'TRACE' && mode !== 'FAST') {
    throw new RangeError(`buildMode must be DEBUG, TRACE, or FAST`);
  }
}

function checkTraceDelay(traceDelayMs: number): void {
  if (typeof traceDelayMs !== 'number' || !Number.isFinite(traceDelayMs) || traceDelayMs < 0 || traceDelayMs > MAX_TRACE_DELAY_MS) {
    throw new RangeError(`traceDelayMs must be between 0 and ${MAX_TRACE_DELAY_MS}`);
  }
}

function reconnectPolicy(reconnect: ConnectOptions['reconnect']): Required<ReconnectOptions> | undefined {
  if (reconnect === false) return undefined;
  const policy = { ...DEFAULT_RECONNECT, ...(typeof reconnect === 'object' ? reconnect : {}) };
  for (const [name, value] of Object.entries(policy)) {
    if (!(value > 0)) throw new RangeError(`reconnect.${name} must be a positive number of milliseconds`);
  }
  return policy;
}

function connectionOptions(options: ConnectOptions): RpcConnectionOptions {
  return {
    responseTimeout: options.responseTimeout ?? DEFAULT_RESPONSE_TIMEOUT_MS,
    keepAliveDelay: options.keepAliveDelay ?? DEFAULT_KEEPALIVE_DELAY_MS,
    ...(options.clock && { clock: options.clock }),
  };
}

function credentialKey(options: ConnectOptions): CredentialKey {
  return {
    application: options.client?.name ?? '',
    credentialType: 'session',
    transport: 'tcp',
    target: `${options.host}:${options.port ?? DEFAULT_PORT}`,
  };
}

function buildOf(context: { dimension: string; origin: BuildContext['origin'] }): BuildContext {
  return { dimension: context.dimension, origin: context.origin };
}

function isBuildResult(result: unknown): result is BuildContext {
  const build = result as Record<string, unknown> | null;
  return (
    typeof build === 'object' &&
    build !== null &&
    typeof build.dimension === 'string' &&
    Array.isArray(build.origin) &&
    build.origin.length === 3 &&
    build.origin.every((value) => typeof value === 'number')
  );
}

function isPairBeginResult(
  result: unknown,
): result is { pairing_id: string; pair_code: string; expires_in: number } {
  const begin = result as Record<string, unknown> | null;
  return (
    typeof begin === 'object' &&
    begin !== null &&
    typeof begin.pairing_id === 'string' &&
    typeof begin.pair_code === 'string' &&
    typeof begin.expires_in === 'number'
  );
}

function isHelloResult(result: unknown): result is HelloResult {
  return typeof result === 'object' && result !== null && typeof (result as HelloResult).protocol === 'string';
}

function stringField(data: Readonly<Record<string, unknown>> | undefined, name: string): string | undefined {
  const value = data?.[name];
  return typeof value === 'string' ? value : undefined;
}
