// Protocol contract（knowledge 10-protocol）のうち、このclientが投影する型と定数。

/** このclientがhelloで申告するprotocol。 */
export const PROTOCOL_VERSION = '24.0.0';

/** McRemoteのTCPの通常のport。 */
export const DEFAULT_PORT = 25575;

/** `world.setBlock` / `world.setBlocks`のclient側実行mode（wire 3.5）。 */
export type BuildMode = 'DEBUG' | 'TRACE' | 'FAST';

/** TRACE modeの既定の待ち時間（ms、wire 3.5の0.25秒）。 */
export const DEFAULT_TRACE_DELAY_MS = 250;

/** TRACE modeの待ち時間の上限（ms、wire 3.5の2.0秒）。 */
export const MAX_TRACE_DELAY_MS = 2000;

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** block stateの値。JSONのscalarだけを許す（wire 7.1）。 */
export type BlockStateValue = boolean | number | string;

/** setの入力。stateは部分指定でよく、省いたpropertyはMinecraftの既定値になる。 */
export interface BlockSpec {
  block_id: string;
  state: Record<string, BlockStateValue>;
}

/** getの出力。block_idは完全修飾、stateはfull state。 */
export interface BlockValue {
  readonly block_id: string;
  readonly state: Readonly<Record<string, BlockStateValue>>;
}

export type Position = readonly [x: number, y: number, z: number];

export interface ClientIdentity {
  name: string;
  version: string;
  locale: string;
}

/** helloの`build`。省くとserverの既定（`minecraft:overworld`、原点(200,0,200)）になる。 */
export interface BuildContext {
  dimension: string;
  origin: Position;
}

/** helloの`dimension_constants[dimension]`が持つ8つの世界定数（protocol 24.1.0、2026-12-09-04）。 */
export interface DimensionWorldConstants {
  readonly y_min: number | null;
  readonly y_max: number | null;
  readonly y_steve_min: number | null;
  readonly y_steve_max: number | null;
  readonly y_ground: number | null;
  readonly y_sea: number | null;
  readonly y_lava: number | null;
  readonly y_cloud: number | null;
  readonly [key: string]: unknown;
}

/** helloの成功result。fieldの名前はwireのまま。 */
export interface HelloResult {
  readonly protocol: string;
  readonly mc_version: string;
  readonly supported_mc_versions: readonly string[];
  readonly catalogHash: string | null;
  readonly world_constants: { readonly y_sea: number | null; readonly [key: string]: unknown };
  /** dimensionごとの世界定数（protocol 24.1.0、2026-12-09-04。24.0のserverでは省略される）。 */
  readonly dimension_constants?: Readonly<Record<string, Partial<DimensionWorldConstants>>> | null;
  readonly session: string;
  readonly player: string;
  readonly dimension: string;
  readonly origin: Position;
  readonly permissions: { readonly online: boolean; readonly offline: boolean; readonly buildRange: number };
  /** serverの名前と版（wire 6.2）。以前のserverの文字列や省略も受け取る。 */
  readonly server?: Readonly<{ name: string; version: string }> | string;
  readonly [key: string]: unknown;
}

/** helloの応答からcatalogHashを読む（`catalogHash`とsnake_caseの`catalog_hash`のどちらも受ける）。 */
export function helloCatalogHash(hello: HelloResult): string | null {
  if (typeof hello.catalogHash === 'string') return hello.catalogHash;
  const snake = hello['catalog_hash'];
  return typeof snake === 'string' ? snake : null;
}

interface ProtocolVersion {
  major: number;
  minor: number;
  patch: number;
}

function parseProtocolVersion(text: string): ProtocolVersion | undefined {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(text);
  if (!match) return undefined;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

/**
 * serverのprotocolが、clientの申告を満たすか（versioning 8.2）。
 * majorの一致、serverのminorが同じか上。patchは見ない。版として読めない値は満たさない。
 */
export function isCompatibleProtocol(clientRequires: string, server: string): boolean {
  const client = parseProtocolVersion(clientRequires);
  if (!client) throw new RangeError(`protocolの版として読めない: ${clientRequires}`);
  const plugin = parseProtocolVersion(server);
  return plugin !== undefined && plugin.major === client.major && plugin.minor >= client.minor;
}
