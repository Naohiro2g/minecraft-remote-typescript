// catalog.getの応答検証とSHA-256 hash照合（wire 7.2.1、2026-08-02-04）。
import { McRemoteError } from './errors.ts';
import type { BlockStateValue } from './protocol.ts';

export interface BlockCatalogEntry {
  readonly states: Readonly<Record<string, readonly BlockStateValue[]>>;
  readonly default_state: Readonly<Record<string, BlockStateValue>>;
  readonly [key: string]: unknown;
}

export interface CatalogResult {
  readonly catalogHash: string;
  readonly block: Readonly<Record<string, BlockCatalogEntry>>;
  readonly entity: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly particle: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

/** 値を再帰的key昇順・最小区切りのJSON文字列にする。 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

/** byte列のSHA-256 hex digest（小文字64文字）を計算する。 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** catalog本体（`{ block, entity, particle }`）を、再帰的key昇順・最小区切りのJSON文字列にする。 */
export function canonicalizeCatalogJson(body: { block: unknown; entity: unknown; particle: unknown }): string {
  return canonicalJson({ block: body.block, entity: body.entity, particle: body.particle });
}

/** `catalogHash`（catalog本体のUTF-8 compact JSONのSHA-256 hex digest）を計算する。 */
export async function computeCatalogHash(body: { block: unknown; entity: unknown; particle: unknown }): Promise<string> {
  return sha256Hex(new TextEncoder().encode(canonicalizeCatalogJson(body)));
}

/** `catalog.get`の生の応答を検証し、SHA-256と`hello`の`catalogHash`の一致を確かめる。 */
export async function parseCatalogResult(raw: unknown, expectedHash?: string | null): Promise<CatalogResult> {
  if (!isPlainObject(raw)) throw new McRemoteError('catalog.get result must be an object');
  const { catalogHash } = raw;
  if (typeof catalogHash !== 'string' || catalogHash.length === 0) {
    throw new McRemoteError('catalog.get result is missing a non-empty catalogHash');
  }
  if (typeof expectedHash === 'string' && catalogHash !== expectedHash) {
    throw new McRemoteError(`catalog.get hash ${catalogHash} does not match hello catalogHash ${expectedHash}`);
  }
  if (!isPlainObject(raw.block) || !isPlainObject(raw.entity) || !isPlainObject(raw.particle)) {
    throw new McRemoteError('catalog.get result must have block, entity, and particle objects');
  }

  for (const [blockId, entry] of Object.entries(raw.block)) {
    validateBlockEntry(blockId, entry);
  }
  for (const [entityId, entry] of Object.entries(raw.entity)) {
    if (!isPlainObject(entry)) throw new McRemoteError(`catalog.get entity ${entityId} must be an object`);
  }
  for (const [particleId, entry] of Object.entries(raw.particle)) {
    if (!isPlainObject(entry)) throw new McRemoteError(`catalog.get particle ${particleId} must be an object`);
  }

  const computedHex = await computeCatalogHash({ block: raw.block, entity: raw.entity, particle: raw.particle });
  if (computedHex !== catalogHash) {
    throw new McRemoteError(`catalog.get hash mismatch: declared ${catalogHash}, computed ${computedHex}`);
  }

  return {
    catalogHash,
    block: raw.block as Readonly<Record<string, BlockCatalogEntry>>,
    entity: raw.entity as Readonly<Record<string, Readonly<Record<string, unknown>>>>,
    particle: raw.particle as Readonly<Record<string, Readonly<Record<string, unknown>>>>,
  };
}

function validateBlockEntry(blockId: string, entry: unknown): void {
  if (!isPlainObject(entry)) throw new McRemoteError(`catalog.get block ${blockId} must be an object`);
  const { states, default_state: defaultState } = entry;
  if (!isPlainObject(states) || !isPlainObject(defaultState)) {
    throw new McRemoteError(`catalog.get block ${blockId} must have states and default_state objects`);
  }
  const stateKeys = Object.keys(states);
  const defaultKeys = Object.keys(defaultState);
  if (stateKeys.length !== defaultKeys.length) {
    throw new McRemoteError(`catalog.get block ${blockId} states and default_state property sets differ`);
  }
  for (const prop of stateKeys) {
    if (!Object.prototype.hasOwnProperty.call(defaultState, prop)) {
      throw new McRemoteError(`catalog.get block ${blockId} default_state is missing property ${prop}`);
    }
    validateBlockProperty(blockId, prop, states[prop], defaultState[prop]);
  }
}

function validateBlockProperty(blockId: string, prop: string, allowed: unknown, defaultValue: unknown): void {
  if (!Array.isArray(allowed) || allowed.length === 0) {
    throw new McRemoteError(`catalog.get block ${blockId} property ${prop} must have a non-empty allowed array`);
  }
  let valueType: 'boolean' | 'number' | 'string' | undefined;
  const seen = new Set<BlockStateValue>();
  for (const item of allowed) {
    if (!isBlockStateValue(item)) {
      throw new McRemoteError(`catalog.get block ${blockId} property ${prop} has non-scalar value`);
    }
    const kind = typeof item as 'boolean' | 'number' | 'string';
    valueType ??= kind;
    if (kind !== valueType) {
      throw new McRemoteError(`catalog.get block ${blockId} property ${prop} mixes value types`);
    }
    if (seen.has(item)) {
      throw new McRemoteError(`catalog.get block ${blockId} property ${prop} has duplicate value`);
    }
    seen.add(item);
  }
  if (!isBlockStateValue(defaultValue) || !allowed.includes(defaultValue)) {
    throw new McRemoteError(`catalog.get block ${blockId} property ${prop} default_state is not in allowed values`);
  }
}

function isBlockStateValue(value: unknown): value is BlockStateValue {
  return typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'string';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      const child = record[key];
      if (child !== undefined) sorted[key] = sortKeys(child);
    }
    return sorted;
  }
  return value;
}
