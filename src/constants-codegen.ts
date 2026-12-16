// 稼働中serverのcatalogから型付き`mc_constants.ts`を生成する純粋関数群（Node FS非依存）。
import { type BlockCatalogEntry, type CatalogResult, canonicalJson, sha256Hex } from './catalog.ts';
import type { BlockStateValue } from './protocol.ts';

export const CONSTANTS_FILE_NAME = 'mc_constants.ts';
export const MANIFEST_FILE_NAME = 'mc_constants.manifest.json';
export const GENERATOR_VERSION = 'typescript-1';
export const PROJECTION_SCHEMA_VERSION = 1;

export interface ArtifactDigest {
  readonly sha256: string;
}

export interface NormalizedDimensionWorldConstants {
  readonly y_min: number | null;
  readonly y_max: number | null;
  readonly y_steve_min: number | null;
  readonly y_steve_max: number | null;
  readonly y_ground: number | null;
  readonly y_sea: number | null;
  readonly y_lava: number | null;
  readonly y_cloud: number | null;
}

export interface ProjectionManifest {
  readonly catalogHash: string;
  readonly dimensionConstants: Readonly<Record<string, NormalizedDimensionWorldConstants>>;
  readonly projectionKey: string;
  readonly generatorVersion: string;
  readonly projectionSchemaVersion: number;
  readonly artifacts: Readonly<Record<string, ArtifactDigest>>;
}

export interface RenderConstantsOptions {
  mcVersion?: string;
  /** hello.dimension（24.0 serverでdimension_constantsが無いときの合成先。既定は`minecraft:overworld`）。 */
  dimension?: string;
  /** hello.world_constants（24.0 server向けの`y_sea`参照元）。 */
  worldConstants?: { readonly y_sea?: number | null; readonly [key: string]: unknown } | null;
  /** hello.dimension_constants（protocol 24.1.0、2026-12-09-04）。 */
  dimensionConstants?: Readonly<Record<string, Readonly<Record<string, unknown>>>> | null;
}

const WORLD_CONSTANT_KEYS = [
  ['y_min', 'Y_MIN'],
  ['y_max', 'Y_MAX'],
  ['y_steve_min', 'Y_STEVE_MIN'],
  ['y_steve_max', 'Y_STEVE_MAX'],
  ['y_ground', 'Y_GROUND'],
  ['y_sea', 'Y_SEA'],
  ['y_lava', 'Y_LAVA'],
  ['y_cloud', 'Y_CLOUD'],
] as const;

/** `dimension_constants`（24.0接続時は`dimension`＋`world_constants`から合成）を8定数へ正規化する。 */
export function normalizeDimensionConstants(
  options?: RenderConstantsOptions,
): Record<string, NormalizedDimensionWorldConstants> {
  const rawDimensions = options?.dimensionConstants;
  if (isPlainRecord(rawDimensions)) {
    const validKeys = Object.keys(rawDimensions)
      .filter((dimId) => dimId.length > 0 && isPlainRecord(rawDimensions[dimId]))
      .sort(compareCodeUnits);
    if (validKeys.length > 0) {
      const normalized: Record<string, NormalizedDimensionWorldConstants> = {};
      for (const dimId of validKeys) {
        normalized[dimId] = normalizeEntry(rawDimensions[dimId] as Readonly<Record<string, unknown>>);
      }
      return normalized;
    }
  }
  const dimId = typeof options?.dimension === 'string' && options.dimension.length > 0 ? options.dimension : 'minecraft:overworld';
  return {
    [dimId]: {
      y_min: null,
      y_max: null,
      y_steve_min: null,
      y_steve_max: null,
      y_ground: null,
      y_sea: toFiniteNumberOrNull(options?.worldConstants?.y_sea),
      y_lava: null,
      y_cloud: null,
    },
  };
}

/** `(catalogHash, dimensionConstants, generatorVersion, projectionSchemaVersion)` の4値から `projectionKey` を計算する。 */
export async function computeProjectionKey(catalogHash: string, options?: RenderConstantsOptions): Promise<string> {
  const json = canonicalJson({
    catalogHash,
    dimensionConstants: normalizeDimensionConstants(options),
    generatorVersion: GENERATOR_VERSION,
    projectionSchemaVersion: PROJECTION_SCHEMA_VERSION,
  });
  return sha256Hex(new TextEncoder().encode(json));
}

/** 検証済みcatalogと`hello`情報から、`mc_constants.ts`のソースコード文字列を生成する。 */
export function renderTypeScriptConstants(catalog: CatalogResult, options?: RenderConstantsOptions): string {
  const mcVersion = options?.mcVersion ?? 'unknown';
  const normalizedDimensions = normalizeDimensionConstants(options);
  const namedBlocks = buildNamedEntries(Object.keys(catalog.block));
  const namedEntities = buildNamedEntries(Object.keys(catalog.entity));
  const namedParticles = buildNamedEntries(Object.keys(catalog.particle));
  const namedDimensions = buildNamedEntries(Object.keys(normalizedDimensions));

  const stateTypes: Array<{ name: string; body: string }> = [];
  const stateTypeBySignature = new Map<string, string>();
  const blockStateTypeMap = new Map<string, string>();

  for (const [, fullId] of namedBlocks) {
    const entry = catalog.block[fullId];
    const signature = renderStateTypeBody(entry);
    if (signature === null) {
      blockStateTypeMap.set(fullId, 'Record<string, never>');
      continue;
    }
    let typeName = stateTypeBySignature.get(signature);
    if (!typeName) {
      typeName = `BlockState${stateTypes.length}`;
      stateTypeBySignature.set(signature, typeName);
      stateTypes.push({ name: typeName, body: signature });
    }
    blockStateTypeMap.set(fullId, typeName);
  }

  const lines: string[] = [
    '// ==========================================================================',
    '// Auto-generated from live McRemote `catalog.get` server vocabulary.',
    '// Do not commit this file; regenerate when switching servers or versions.',
    `//   mc_version   = ${JSON.stringify(mcVersion)}`,
    `//   catalogHash  = ${JSON.stringify(catalog.catalogHash)}`,
    `//   counts       = ${namedBlocks.length}/${namedEntities.length}/${namedParticles.length} (block/entity/particle)`,
    '// ==========================================================================',
    '',
    `export const MC_VERSION = ${JSON.stringify(mcVersion)};`,
    `export const CATALOG_HASH = ${JSON.stringify(catalog.catalogHash)};`,
    '',
  ];

  // block定数オブジェクト
  lines.push('export const block = {');
  for (const [ident, fullId] of namedBlocks) {
    pushBlockDocComment(lines, fullId, catalog.block[fullId]);
    lines.push(`  ${ident}: ${JSON.stringify(fullId)},`);
  }
  lines.push('} as const;', '');

  // state signatureごとの重複排除済み型定義
  for (const { name, body } of stateTypes) {
    lines.push(`type ${name} = ${body};`);
  }
  if (stateTypes.length > 0) lines.push('');

  // block ID -> 許容state型マップ
  lines.push('export interface BlockStateMap {');
  for (const [, fullId] of namedBlocks) {
    lines.push(`  [${JSON.stringify(fullId)}]: ${blockStateTypeMap.get(fullId)};`);
  }
  lines.push('}', '');
  lines.push('export type BlockId = keyof BlockStateMap;', '');

  lines.push(
    '/** block定数と許容stateから型安全にBlockSpecを作る。 */',
    'export function blockSpec<B extends BlockId>(',
    '  blockId: B,',
    '  state: BlockStateMap[B] = {} as BlockStateMap[B],',
    '): { block_id: B; state: Record<string, boolean | number | string> } {',
    '  return { block_id: blockId, state: state as Record<string, boolean | number | string> };',
    '}',
    '',
  );

  // entity / particle / dimension
  pushSimpleRegistry(lines, 'entity', 'EntityId', namedEntities);
  pushSimpleRegistry(lines, 'particle', 'ParticleId', namedParticles);
  pushSimpleRegistry(lines, 'dimension', 'DimensionId', namedDimensions);

  // world_info（dimensionごとの階層、2026-12-09-04）
  lines.push('export interface DimensionWorldInfo {');
  for (const [, constKey] of WORLD_CONSTANT_KEYS) {
    lines.push(`  readonly ${constKey}: number | null;`);
  }
  lines.push('}', '');

  lines.push('export const world_info: {');
  for (const [ident, fullId] of namedDimensions) {
    lines.push(`  /** \`${escapeDoc(fullId)}\` の世界定数（不明または該当なしの項目は \`null\`）。 */`);
    lines.push(`  readonly ${ident}: DimensionWorldInfo;`);
  }
  lines.push('} = {');
  for (const [ident, fullId] of namedDimensions) {
    const entry = normalizedDimensions[fullId];
    lines.push(`  ${ident}: {`);
    for (const [wireKey, constKey] of WORLD_CONSTANT_KEYS) {
      lines.push(`    ${constKey}: ${formatNumberOrNull(entry[wireKey])},`);
    }
    lines.push('  },');
  }
  lines.push('};', '');

  return lines.join('\n');
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toFiniteNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeEntry(raw: Readonly<Record<string, unknown>>): NormalizedDimensionWorldConstants {
  return {
    y_min: toFiniteNumberOrNull(raw.y_min),
    y_max: toFiniteNumberOrNull(raw.y_max),
    y_steve_min: toFiniteNumberOrNull(raw.y_steve_min),
    y_steve_max: toFiniteNumberOrNull(raw.y_steve_max),
    y_ground: toFiniteNumberOrNull(raw.y_ground),
    y_sea: toFiniteNumberOrNull(raw.y_sea),
    y_lava: toFiniteNumberOrNull(raw.y_lava),
    y_cloud: toFiniteNumberOrNull(raw.y_cloud),
  };
}

function formatNumberOrNull(value: number | null): string {
  return value === null ? 'null' : String(value);
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function buildNamedEntries(ids: readonly string[]): Array<[ident: string, fullId: string]> {
  const sorted = [...ids].sort(compareCodeUnits);
  const seen = new Map<string, number>();
  return sorted.map((fullId) => [toConstantIdentifier(fullId, seen), fullId]);
}

function toConstantIdentifier(fullId: string, seen: Map<string, number>): string {
  const colon = fullId.indexOf(':');
  const local = colon === -1 ? fullId : fullId.slice(colon + 1);
  let ident = local.replace(/[^0-9A-Za-z_]/g, '_').toUpperCase();
  if (ident.length === 0 || /^[0-9]/.test(ident)) {
    ident = `_${ident}`;
  }
  if (!seen.has(ident)) {
    seen.set(ident, 0);
    return ident;
  }
  let suffix = (seen.get(ident) ?? 0) + 1;
  while (seen.has(`${ident}_${suffix}`)) suffix += 1;
  seen.set(ident, suffix);
  const disambiguated = `${ident}_${suffix}`;
  seen.set(disambiguated, 0);
  return disambiguated;
}

function renderStateTypeBody(entry: BlockCatalogEntry): string | null {
  const props = Object.keys(entry.states).sort(compareCodeUnits);
  if (props.length === 0) return null;
  const fields = props.map((prop) => {
    const allowed = entry.states[prop];
    const propKey = /^[A-Za-z_$][0-9A-Za-z_$]*$/.test(prop) ? prop : JSON.stringify(prop);
    return `readonly ${propKey}?: ${renderAllowedUnion(allowed)}`;
  });
  return `{ ${fields.join('; ')} }`;
}

function renderAllowedUnion(allowed: readonly BlockStateValue[]): string {
  const sample = allowed[0];
  if (typeof sample === 'boolean') {
    const sorted = [...(allowed as boolean[])].sort((a, b) => Number(a) - Number(b));
    if (sorted.length === 2 && sorted[0] === false && sorted[1] === true) return 'boolean';
    return sorted.map((v) => String(v)).join(' | ');
  }
  if (typeof sample === 'number') {
    const sorted = [...(allowed as number[])].sort((a, b) => a - b);
    return sorted.map((v) => String(v)).join(' | ');
  }
  const sorted = [...(allowed as string[])].sort(compareCodeUnits);
  return sorted.map((v) => JSON.stringify(v)).join(' | ');
}

function escapeDoc(text: string): string {
  return text.replaceAll('*/', '*\\/');
}

function formatStateValue(value: BlockStateValue): string {
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}

function pushBlockDocComment(lines: string[], fullId: string, entry: BlockCatalogEntry): void {
  const props = Object.keys(entry.states).sort(compareCodeUnits);
  if (props.length === 0) {
    lines.push(`  /** \`${escapeDoc(fullId)}\` (stateless) */`);
    return;
  }
  lines.push(`  /** \`${escapeDoc(fullId)}\` states:`);
  for (const prop of props) {
    const allowedText = entry.states[prop].map(formatStateValue).join(' | ');
    const defaultText = formatStateValue(entry.default_state[prop]);
    lines.push(`   * - \`${escapeDoc(prop)}\`: \`${escapeDoc(allowedText)}\` (default: \`${escapeDoc(defaultText)}\`)`);
  }
  lines.push('   */');
}

function pushSimpleRegistry(
  lines: string[],
  constName: string,
  typeName: string,
  entries: ReadonlyArray<[string, string]>,
): void {
  lines.push(`export const ${constName} = {`);
  for (const [ident, fullId] of entries) {
    lines.push(`  /** \`${escapeDoc(fullId)}\` */`);
    lines.push(`  ${ident}: ${JSON.stringify(fullId)},`);
  }
  lines.push('} as const;');
  if (entries.length === 0) {
    lines.push(`export type ${typeName} = never;`, '');
  } else {
    lines.push(`export type ${typeName} = (typeof ${constName})[keyof typeof ${constName}];`, '');
  }
}
