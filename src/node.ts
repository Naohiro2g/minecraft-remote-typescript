// Node.js / Deno向けローカル機能：PC共有のCatalogCacheと`mc_constants.ts`生成（Browser向けcoreから分離）。
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';

import { type CallOptions, type MinecraftRemote } from './client.ts';
import { type CatalogResult, canonicalJson, parseCatalogResult, sha256Hex } from './catalog.ts';
import {
  CONSTANTS_FILE_NAME,
  GENERATOR_VERSION,
  MANIFEST_FILE_NAME,
  PROJECTION_SCHEMA_VERSION,
  type ProjectionManifest,
  type RenderConstantsOptions,
  computeProjectionKey,
  normalizeDimensionConstants,
  renderTypeScriptConstants,
} from './constants-codegen.ts';
import { McRemoteError } from './errors.ts';
import { helloCatalogHash } from './protocol.ts';

export type CatalogSource = 'cache' | 'network';

export interface CachedCatalogResult {
  readonly catalog: CatalogResult;
  readonly source: CatalogSource;
}

export interface ProjectionWriteResult {
  readonly constantsPath: string;
  readonly manifestPath: string;
  readonly written: boolean;
  readonly manifest: ProjectionManifest;
}

export interface SyncConstantsOptions {
  targetDir?: string;
  cache?: CatalogCache;
  callOptions?: CallOptions;
}

export interface SyncConstantsResult extends ProjectionWriteResult {
  readonly catalog: CatalogResult;
  readonly source: CatalogSource;
}

let tempSeq = 0;

/**
 * Python / Rustと共有するPCグローバルcatalog cacheのdirectoryを解決する（2026-08-06-04）。
 * 優先順: `$MCREMOTE_CACHE_DIR` -> `$XDG_CACHE_HOME/mcremote` -> `~/.cache/mcremote`。
 */
export function resolveCatalogCacheDir(options?: {
  env?: Readonly<Record<string, string | undefined>>;
  homedir?: string;
}): string {
  const env = options?.env ?? process.env;
  const override = nonEmpty(env.MCREMOTE_CACHE_DIR);
  if (override !== undefined) return override;

  const xdg = nonEmpty(env.XDG_CACHE_HOME);
  if (xdg !== undefined) return path.join(xdg, 'mcremote');

  const fallbackHome = options?.homedir !== undefined ? nonEmpty(options.homedir) : nonEmpty(os.homedir());
  const home = nonEmpty(env.HOME) ?? nonEmpty(env.USERPROFILE) ?? fallbackHome;
  if (home === undefined) {
    throw new McRemoteError('cannot resolve catalog cache directory: HOME/USERPROFILE is unset');
  }
  return path.join(home, '.cache', 'mcremote');
}

/** `catalogHash`をkeyにして検証済み`catalog.get` JSONを保存・読込するPC共有cache。 */
export class CatalogCache {
  readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  static defaultLocation(): CatalogCache {
    return new CatalogCache(resolveCatalogCacheDir());
  }

  /** `<root>/catalogs/<catalogHash>.json`のpathを返す。不正なhashは拒む。 */
  entryPath(catalogHash: string): string {
    if (!isSafeHexHash(catalogHash)) {
      throw new McRemoteError(`invalid catalogHash for cache file path: ${catalogHash}`);
    }
    return path.join(this.root, 'catalogs', `${catalogHash}.json`);
  }

  /** cacheから`catalogHash`に一致するcatalogを読み、SHA-256と構造を検証する。欠損・破損時は`undefined`。 */
  async load(catalogHash: string): Promise<CatalogResult | undefined> {
    if (!isSafeHexHash(catalogHash)) return undefined;
    try {
      const text = await fs.readFile(this.entryPath(catalogHash), 'utf8');
      const parsed: unknown = JSON.parse(text);
      return await parseCatalogResult(parsed, catalogHash);
    } catch {
      return undefined;
    }
  }

  /** 検証済みcatalogを`<root>/catalogs/<catalogHash>.json`へatomicに保存する。 */
  async save(catalog: CatalogResult): Promise<string> {
    const filePath = this.entryPath(catalog.catalogHash);
    const dir = path.dirname(filePath);
    await fs.mkdir(dir, { recursive: true });

    const payload = canonicalJson({
      catalogHash: catalog.catalogHash,
      block: catalog.block,
      entity: catalog.entity,
      particle: catalog.particle,
    });
    const tmpPath = uniqueTempPath(dir, `.${catalog.catalogHash}.json`);
    try {
      await fs.writeFile(tmpPath, payload, 'utf8');
      await fs.rename(tmpPath, filePath);
      return filePath;
    } catch (error) {
      await safeUnlink(tmpPath);
      throw new McRemoteError(`failed to save catalog cache ${filePath}`, { cause: error });
    }
  }
}

/**
 * `hello.catalogHash`がPC共有cacheに一致すればnetworkを飛ばして返し、未保存なら`catalog.get`で取得して保存する。
 */
export async function getCatalogCached(
  remote: MinecraftRemote,
  options?: { cache?: CatalogCache; callOptions?: CallOptions },
): Promise<CachedCatalogResult> {
  const cache = options?.cache ?? CatalogCache.defaultLocation();
  const expectedHash = helloCatalogHash(remote.hello);
  if (expectedHash !== null) {
    const cached = await cache.load(expectedHash);
    if (cached !== undefined) return { catalog: cached, source: 'cache' };
  }
  const catalog = await remote.getCatalog(options?.callOptions);
  await cache.save(catalog);
  return { catalog, source: 'network' };
}

/**
 * `targetDir`へ`mc_constants.ts`と`mc_constants.manifest.json`をatomicに書き出す。
 * manifestの3値（`catalogHash`, `generatorVersion`, `projectionSchemaVersion`）とSHA-256が一致すれば書き直さない。
 */
export async function writeTypeScriptConstants(
  targetDir: string,
  catalog: CatalogResult,
  options?: RenderConstantsOptions,
): Promise<ProjectionWriteResult> {
  await fs.mkdir(targetDir, { recursive: true });
  const constantsPath = path.join(targetDir, CONSTANTS_FILE_NAME);
  const manifestPath = path.join(targetDir, MANIFEST_FILE_NAME);

  const source = renderTypeScriptConstants(catalog, options);
  const sourceBytes = new TextEncoder().encode(source);
  const sourceSha = await sha256Hex(sourceBytes);
  const dimensionConstants = normalizeDimensionConstants(options);
  const projectionKey = await computeProjectionKey(catalog.catalogHash, options);

  const expectedManifest: ProjectionManifest = {
    catalogHash: catalog.catalogHash,
    dimensionConstants,
    projectionKey,
    generatorVersion: GENERATOR_VERSION,
    projectionSchemaVersion: PROJECTION_SCHEMA_VERSION,
    artifacts: {
      [CONSTANTS_FILE_NAME]: { sha256: sourceSha },
    },
  };

  if (await isProjectionCurrent(constantsPath, manifestPath, expectedManifest, sourceSha)) {
    return { constantsPath, manifestPath, written: false, manifest: expectedManifest };
  }

  const manifestText = `${JSON.stringify(expectedManifest, null, 2)}\n`;
  const tmpConstants = uniqueTempPath(targetDir, `.${CONSTANTS_FILE_NAME}`);
  const tmpManifest = uniqueTempPath(targetDir, `.${MANIFEST_FILE_NAME}`);

  try {
    await fs.writeFile(tmpConstants, sourceBytes);
    await fs.writeFile(tmpManifest, manifestText, 'utf8');
    // 本体ファイルを先に置き換え、最後にmanifestを切り替える（stale shadow防止）。
    await fs.rename(tmpConstants, constantsPath);
    await fs.rename(tmpManifest, manifestPath);
    return { constantsPath, manifestPath, written: true, manifest: expectedManifest };
  } catch (error) {
    await Promise.all([safeUnlink(tmpConstants), safeUnlink(tmpManifest)]);
    throw new McRemoteError(`failed to write ${CONSTANTS_FILE_NAME} in ${targetDir}`, { cause: error });
  }
}

/**
 * 接続済みclientからPC共有cache経由でcatalogを取得し、`mc_constants.ts`とmanifestを生成する。
 */
export async function syncConstants(
  remote: MinecraftRemote,
  options?: SyncConstantsOptions,
): Promise<SyncConstantsResult> {
  const { catalog, source } = await getCatalogCached(remote, {
    cache: options?.cache,
    callOptions: options?.callOptions,
  });
  const targetDir = options?.targetDir ?? process.cwd();
  const writeResult = await writeTypeScriptConstants(targetDir, catalog, {
    mcVersion: remote.hello.mc_version,
    dimension: remote.hello.dimension,
    worldConstants: remote.hello.world_constants,
    dimensionConstants: remote.hello.dimension_constants,
  });
  return { ...writeResult, catalog, source };
}

async function isProjectionCurrent(
  constantsPath: string,
  manifestPath: string,
  expectedManifest: ProjectionManifest,
  expectedSha: string,
): Promise<boolean> {
  try {
    const manifestText = await fs.readFile(manifestPath, 'utf8');
    const existingManifest: unknown = JSON.parse(manifestText);
    if (!isDeepStrictEqual(existingManifest, expectedManifest)) return false;

    const constantsBytes = await fs.readFile(constantsPath);
    const actualSha = await sha256Hex(constantsBytes);
    return actualSha === expectedSha;
  } catch {
    return false;
  }
}

function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value.length > 0 ? value : undefined;
}

function isSafeHexHash(hash: string): boolean {
  return hash.length > 0 && /^[0-9a-f]+$/.test(hash);
}

function uniqueTempPath(dir: string, prefix: string): string {
  tempSeq += 1;
  return path.join(dir, `${prefix}.${process.pid}.${Date.now()}.${tempSeq}.tmp`);
}

async function safeUnlink(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath);
  } catch {
    // 一時ファイル掃除の失敗は元のerrorを覆い隠さない。
  }
}
