import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";

/**
 * Phase 3 asset delivery: a versioned manifest, IndexedDB metadata, Cache API
 * binaries, SHA-256 verification, streamed downloads, and cached GLTF parsing.
 */

export type AssetKind = "map" | "weapon" | "audio" | "texture" | "other";
export type AssetPriority = "critical" | "optional";

export interface AssetManifestEntry {
  key: string;
  name: string;
  description?: string;
  kind: AssetKind;
  priority: AssetPriority;
  version: string;
  mimeType?: string;
  url: string;
  bytes: number;
  /** Hex SHA-256, optionally prefixed with `sha256:`. */
  hash: string;
}

export interface AssetManifest {
  schemaVersion: number;
  buildId: string;
  generatedAt?: string;
  assets: AssetManifestEntry[];
}

export type AssetProgressStatus =
  | "queued"
  | "checking"
  | "downloading"
  | "verifying"
  | "cached"
  | "ready"
  | "error";

export interface AssetProgressEvent {
  key: string;
  status: AssetProgressStatus;
  loaded: number;
  total: number;
  error?: string;
}

export interface AssetResult {
  asset: AssetManifestEntry;
  ok: boolean;
  fromCache: boolean;
  error?: string;
}

export interface EnsureAssetsOptions {
  onProgress?: (event: AssetProgressEvent) => void;
  concurrency?: number;
  force?: boolean;
  maxRetries?: number;
}

export interface AssetManagerOptions {
  manifestUrl?: string;
  dbName?: string;
  cacheName?: string;
  cachePrefix?: string;
  fetchImpl?: typeof fetch;
}

interface AssetRecord {
  key: string;
  version: string;
  hash: string;
  bytes: number;
  url: string;
  kind: AssetKind;
  cacheKey: string;
  mimeType?: string;
  updatedAt: number;
  lastUsedAt: number;
}

interface MetaRecord {
  key: string;
  value: unknown;
}

const DB_VERSION = 1;
const RECORD_STORE = "records";
const META_STORE = "meta";
const DEFAULT_DB = "strikezone-assets";
const DEFAULT_CACHE = "strikezone-assets-v1";
const DEFAULT_PREFIX = "/__strikezone-assets/";
const MANIFEST_TIMEOUT_MS = 12_000;
const PROGRESS_THROTTLE_MS = 80;

export class AssetIntegrityError extends Error {
  constructor(key: string) {
    super(`Integrity check failed for ${key}.`);
    this.name = "AssetIntegrityError";
  }
}

export class AssetNotCachedError extends Error {
  constructor(key: string) {
    super(`Asset is not available in local storage: ${key}`);
    this.name = "AssetNotCachedError";
  }
}

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function normalizeHash(hash: string): string {
  return hash.trim().toLowerCase().replace(/^sha256:/, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Manifest field "${field}" must be a non-empty string.`);
  }
  return value;
}

function requireByteCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error("Manifest asset byte count must be a non-negative number.");
  }
  return Math.floor(value);
}

function validateManifest(raw: unknown): AssetManifest {
  if (!isRecord(raw)) {
    throw new Error("Asset manifest must be an object.");
  }
  if (raw.schemaVersion !== 1) {
    throw new Error(`Unsupported asset manifest schema: ${String(raw.schemaVersion)}`);
  }

  const buildId = requireString(raw.buildId, "buildId");
  if (!Array.isArray(raw.assets)) {
    throw new Error("Asset manifest must contain an assets array.");
  }

  const keys = new Set<string>();
  const assets: AssetManifestEntry[] = raw.assets.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`Manifest asset ${index} must be an object.`);
    }

    const key = requireString(entry.key, "key");
    if (keys.has(key)) {
      throw new Error(`Duplicate manifest asset key: ${key}`);
    }
    keys.add(key);

    const kind = requireString(entry.kind, "kind") as AssetKind;
    if (!["map", "weapon", "audio", "texture", "other"].includes(kind)) {
      throw new Error(`Unknown asset kind for ${key}: ${kind}`);
    }

    const priority = requireString(entry.priority, "priority") as AssetPriority;
    if (priority !== "critical" && priority !== "optional") {
      throw new Error(`Unknown asset priority for ${key}: ${priority}`);
    }

    const hash = normalizeHash(requireString(entry.hash, "hash"));
    if (!/^[a-f0-9]{64}$/.test(hash)) {
      throw new Error(`Manifest hash for ${key} must be a hex SHA-256 digest.`);
    }

    return {
      key,
      name: requireString(entry.name, "name"),
      description:
        typeof entry.description === "string" ? entry.description : undefined,
      kind,
      priority,
      version: requireString(entry.version, "version"),
      mimeType: typeof entry.mimeType === "string" ? entry.mimeType : undefined,
      url: requireString(entry.url, "url"),
      bytes: requireByteCount(entry.bytes),
      hash,
    };
  });

  return {
    schemaVersion: 1,
    buildId,
    generatedAt: typeof raw.generatedAt === "string" ? raw.generatedAt : undefined,
    assets,
  };
}

export class AssetManager {
  private readonly manifestUrl: string;
  private readonly dbName: string;
  private readonly cacheName: string;
  private readonly cachePrefix: string;
  private readonly fetchImpl: typeof fetch;

  private manifest: AssetManifest | null = null;
  private manifestPromise: Promise<AssetManifest> | null = null;
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private cachePromise: Promise<Cache | null> | null = null;
  private readonly memoryRecords = new Map<string, AssetRecord>();
  private readonly memoryBlobs = new Map<string, Blob>();
  private dracoLoader: DRACOLoader | null = null;

  constructor(options: AssetManagerOptions = {}) {
    const configuredManifest = import.meta.env.VITE_ASSET_MANIFEST_URL as
      | string
      | undefined;
    this.manifestUrl = options.manifestUrl ?? configuredManifest ?? "/version.json";
    this.dbName = options.dbName ?? DEFAULT_DB;
    this.cacheName = options.cacheName ?? DEFAULT_CACHE;
    this.cachePrefix = options.cachePrefix ?? DEFAULT_PREFIX;
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
  }

  /** Fetch and validate the versioned manifest once per page session. */
  async init(): Promise<AssetManifest> {
    if (this.manifest) {
      return this.manifest;
    }
    if (!this.manifestPromise) {
      this.manifestPromise = this.loadManifest().catch((error: unknown) => {
        this.manifestPromise = null;
        throw error;
      });
    }
    return this.manifestPromise;
  }

  get currentManifest(): AssetManifest | null {
    return this.manifest;
  }

  getAsset(key: string): AssetManifestEntry | null {
    return this.manifest?.assets.find((asset) => asset.key === key) ?? null;
  }

  /** True when the manifest record and Cache API entry both match. */
  async isCached(key: string): Promise<boolean> {
    const asset = await this.requireAsset(key);
    const record = await this.readRecord(key);
    if (!this.recordMatches(record, asset)) {
      return false;
    }
    if (this.memoryBlobs.has(key)) {
      return true;
    }
    const cache = await this.openCache();
    if (!cache) {
      return false;
    }
    return (await cache.match(this.cacheKey(asset))) !== undefined;
  }

  /**
   * Resolve a cached binary. The GLTF integration below uses this instead of a
   * network URL, so repeated match loads do not redownload assets.
   */
  async getCachedBlob(key: string): Promise<Blob | null> {
    const asset = await this.requireAsset(key);
    const record = await this.readRecord(key);
    if (!this.recordMatches(record, asset)) {
      return null;
    }

    const memory = this.memoryBlobs.get(key);
    if (memory) {
      return memory;
    }

    const cache = await this.openCache();
    if (!cache) {
      return null;
    }

    const response = await cache.match(this.cacheKey(asset));
    if (!response) {
      return null;
    }
    return response.blob();
  }

  /**
   * Parse a cached GLB with GLTFLoader. Loading never touches the network: if
   * the pack has not been downloaded, callers get AssetNotCachedError.
   */
  async loadGLTF(
    key: string,
    loader: GLTFLoader = this.createGLTFLoader(),
  ): Promise<GLTF> {
    const asset = await this.requireAsset(key);
    const blob = await this.getCachedBlob(key);
    if (!blob) {
      throw new AssetNotCachedError(key);
    }

    const origin =
      typeof globalThis.location !== "undefined"
        ? globalThis.location.origin
        : "https://strikezone.local";
    const basePath = new URL("./", new URL(asset.url, origin)).toString();
    return loader.parseAsync(await blob.arrayBuffer(), basePath);
  }

  /** GLTFLoader configured with the local Draco decoder copied into `public/`. */
  private createGLTFLoader(): GLTFLoader {
    if (!this.dracoLoader) {
      this.dracoLoader = new DRACOLoader();
      this.dracoLoader.setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
    }
    const loader = new GLTFLoader();
    loader.setDRACOLoader(this.dracoLoader);
    return loader;
  }

  /**
   * Ensure a batch of packs exists locally. Critical packs are normally passed
   * first; downloads run with bounded concurrency and per-asset retries.
   */
  async ensureAssets(
    assets: readonly AssetManifestEntry[],
    options: EnsureAssetsOptions = {},
  ): Promise<AssetResult[]> {
    const queue = [...assets];
    const results: AssetResult[] = [];
    const concurrency = Math.max(1, Math.min(options.concurrency ?? 2, queue.length || 1));

    const worker = async (): Promise<void> => {
      let asset = queue.shift();
      while (asset) {
        results.push(await this.ensureAsset(asset, options));
        asset = queue.shift();
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    // Preserve manifest order regardless of worker completion order.
    const order = new Map(assets.map((asset, index) => [asset.key, index]));
    return results.sort(
      (left, right) => (order.get(left.asset.key) ?? 0) - (order.get(right.asset.key) ?? 0),
    );
  }

  async removeAsset(key: string): Promise<void> {
    const record = await this.readRecord(key);
    const cache = await this.openCache();
    if (record && cache) {
      await cache.delete(record.cacheKey);
    }
    this.memoryBlobs.delete(key);
    this.memoryRecords.delete(key);
    await this.deleteRecord(key);
  }

  async clear(): Promise<void> {
    this.memoryBlobs.clear();
    this.memoryRecords.clear();
    const cache = await this.openCache();
    if (cache) {
      const requests = await cache.keys();
      for (const request of requests) {
        if (request.url.includes(this.cachePrefix)) {
          await cache.delete(request);
        }
      }
    }

    const db = await this.openDb();
    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const transaction = db.transaction([RECORD_STORE, META_STORE], "readwrite");
          transaction.objectStore(RECORD_STORE).clear();
          transaction.objectStore(META_STORE).clear();
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }
  }

  async close(): Promise<void> {
    this.dracoLoader?.dispose();
    this.dracoLoader = null;
    if (this.dbPromise) {
      const db = await this.dbPromise;
      db?.close();
      this.dbPromise = null;
      this.cachePromise = null;
    }
  }

  // -------------------------------------------------------------------------
  // Manifest + validation
  // -------------------------------------------------------------------------

  private async loadManifest(): Promise<AssetManifest> {
    let timedOut = false;
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller
      ? window.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, MANIFEST_TIMEOUT_MS)
      : null;

    try {
      const response = await this.fetchImpl(
        `${this.manifestUrl}${this.manifestUrl.includes("?") ? "&" : "?"}t=${Date.now()}`,
        {
          cache: "no-store",
          headers: { accept: "application/json" },
          signal: controller?.signal,
        },
      );
      if (!response.ok) {
        throw new Error(`Manifest request failed with HTTP ${response.status}.`);
      }

      const manifest = validateManifest(await response.json());
      this.manifest = manifest;
      this.manifestPromise = Promise.resolve(manifest);
      await this.storeMeta("manifest", manifest);
      void this.pruneStale(manifest);
      return manifest;
    } catch (error) {
      if (timedOut) {
        throw new Error("Asset manifest request timed out.");
      }
      throw error;
    } finally {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
    }
  }

  private async requireAsset(key: string): Promise<AssetManifestEntry> {
    const manifest = await this.init();
    const asset = manifest.assets.find((entry) => entry.key === key);
    if (!asset) {
      throw new Error(`Unknown asset key: ${key}`);
    }
    return asset;
  }

  private async pruneStale(manifest: AssetManifest): Promise<void> {
    const valid = new Map(manifest.assets.map((asset) => [asset.key, asset]));
    const validCacheKeys = new Set(manifest.assets.map((asset) => this.cacheKey(asset)));
    const records = await this.readAllRecords();
    const cache = await this.openCache();

    for (const record of records) {
      const asset = valid.get(record.key);
      if (
        !asset ||
        record.hash !== normalizeHash(asset.hash) ||
        record.version !== asset.version
      ) {
        if (cache) {
          await cache.delete(record.cacheKey).catch(() => false);
        }
        this.memoryRecords.delete(record.key);
        this.memoryBlobs.delete(record.key);
        await this.deleteRecord(record.key);
      }
    }

    if (cache) {
      const requests = await cache.keys();
      for (const request of requests) {
        if (request.url.includes(this.cachePrefix) && !validCacheKeys.has(request.url)) {
          await cache.delete(request).catch(() => false);
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Download + verification
  // -------------------------------------------------------------------------

  private async ensureAsset(
    asset: AssetManifestEntry,
    options: EnsureAssetsOptions,
  ): Promise<AssetResult> {
    const emit = (event: Omit<AssetProgressEvent, "key">): void => {
      options.onProgress?.({ key: asset.key, ...event });
    };

    if (!options.force) {
      emit({ status: "checking", loaded: 0, total: asset.bytes });
      if (await this.isCached(asset.key)) {
        emit({ status: "cached", loaded: asset.bytes, total: asset.bytes });
        return { asset, ok: true, fromCache: true };
      }
    }

    try {
      emit({ status: "queued", loaded: 0, total: asset.bytes });
      const blob = await this.downloadWithRetry(asset, emit, options.maxRetries ?? 2);

      emit({ status: "verifying", loaded: asset.bytes, total: asset.bytes });
      const actualHash = await sha256Hex(await blob.arrayBuffer());
      if (actualHash !== normalizeHash(asset.hash)) {
        throw new AssetIntegrityError(asset.key);
      }

      await this.storeAsset(asset, blob);
      emit({ status: "ready", loaded: asset.bytes, total: asset.bytes });
      return { asset, ok: true, fromCache: false };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Download failed.";
      console.error(`[assets] ${asset.key}: ${message}`);
      emit({
        status: "error",
        loaded: 0,
        total: asset.bytes,
        error: message,
      });
      return { asset, ok: false, fromCache: false, error: message };
    }
  }

  private async downloadWithRetry(
    asset: AssetManifestEntry,
    emit: (event: Omit<AssetProgressEvent, "key">) => void,
    maxRetries: number,
  ): Promise<Blob> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        return await this.downloadAsset(asset, emit);
      } catch (error) {
        lastError = error;
        if (attempt < maxRetries) {
          console.warn(
            `[assets] ${asset.key} attempt ${attempt + 1} failed; retrying`,
            error,
          );
          await delay(400 * 2 ** attempt);
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error("Download failed.");
  }

  private async downloadAsset(
    asset: AssetManifestEntry,
    emit: (event: Omit<AssetProgressEvent, "key">) => void,
  ): Promise<Blob> {
    const response = await this.fetchImpl(asset.url, {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!response.ok) {
      throw new Error(`Download failed with HTTP ${response.status}.`);
    }

    const headerLength = Number(response.headers.get("content-length"));
    const total =
      Number.isFinite(headerLength) && headerLength > 0 ? headerLength : asset.bytes;

    let loaded = 0;
    let lastEmit = 0;
    const progress = (force = false): void => {
      const time = now();
      if (!force && time - lastEmit < PROGRESS_THROTTLE_MS) {
        return;
      }
      lastEmit = time;
      emit({ status: "downloading", loaded, total });
    };

    const reader = response.body?.getReader();
    let blob: Blob;

    if (reader) {
      const chunks: Uint8Array[] = [];
      progress(true);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          chunks.push(value);
          loaded += value.byteLength;
          progress();
        }
      }
      blob = new Blob(chunks as BlobPart[], {
        type: response.headers.get("content-type") ?? asset.mimeType ?? "application/octet-stream",
      });
    } else {
      const buffer = await response.arrayBuffer();
      loaded = buffer.byteLength;
      blob = new Blob([buffer], {
        type: response.headers.get("content-type") ?? asset.mimeType ?? "application/octet-stream",
      });
    }

    if (blob.size !== asset.bytes) {
      console.warn(
        `[assets] ${asset.key} size mismatch: manifest ${asset.bytes} B, response ${blob.size} B`,
      );
    }

    emit({ status: "downloading", loaded: blob.size, total: Math.max(total, blob.size) });
    return blob;
  }

  private async storeAsset(asset: AssetManifestEntry, blob: Blob): Promise<void> {
    const cacheKey = this.cacheKey(asset);
    const cache = await this.openCache();

    if (cache) {
      try {
        await cache.put(
          cacheKey,
          new Response(blob, {
            headers: {
              "content-type": asset.mimeType ?? blob.type ?? "application/octet-stream",
              "content-length": String(blob.size),
              "x-strikezone-hash": normalizeHash(asset.hash),
            },
          }),
        );
      } catch (error) {
        console.warn("[assets] Cache API write failed; using memory fallback", error);
        this.memoryBlobs.set(asset.key, blob);
      }
    } else {
      this.memoryBlobs.set(asset.key, blob);
    }

    const timestamp = Date.now();
    await this.putRecord({
      key: asset.key,
      version: asset.version,
      hash: normalizeHash(asset.hash),
      bytes: blob.size,
      url: asset.url,
      kind: asset.kind,
      cacheKey,
      mimeType: asset.mimeType,
      updatedAt: timestamp,
      lastUsedAt: timestamp,
    });
  }

  // -------------------------------------------------------------------------
  // IndexedDB metadata
  // -------------------------------------------------------------------------

  private openDb(): Promise<IDBDatabase | null> {
    if (this.dbPromise) {
      return this.dbPromise;
    }

    this.dbPromise = new Promise((resolve) => {
      if (typeof indexedDB === "undefined") {
        resolve(null);
        return;
      }

      try {
        const request = indexedDB.open(this.dbName, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(RECORD_STORE)) {
            db.createObjectStore(RECORD_STORE, { keyPath: "key" });
          }
          if (!db.objectStoreNames.contains(META_STORE)) {
            db.createObjectStore(META_STORE, { keyPath: "key" });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => {
          console.warn("[assets] IndexedDB unavailable; using memory metadata", request.error);
          resolve(null);
        };
        request.onblocked = () => resolve(null);
      } catch (error) {
        console.warn("[assets] IndexedDB open failed; using memory metadata", error);
        resolve(null);
      }
    });

    return this.dbPromise;
  }

  private openCache(): Promise<Cache | null> {
    if (this.cachePromise) {
      return this.cachePromise;
    }

    this.cachePromise = (async () => {
      if (typeof caches === "undefined") {
        return null;
      }
      try {
        return await caches.open(this.cacheName);
      } catch (error) {
        console.warn("[assets] Cache API unavailable; using memory fallback", error);
        return null;
      }
    })();

    return this.cachePromise;
  }

  private cacheKey(asset: AssetManifestEntry): string {
    const origin =
      typeof globalThis.location !== "undefined"
        ? globalThis.location.origin
        : "https://strikezone.local";
    const hash = normalizeHash(asset.hash).slice(0, 16);
    return new URL(
      `${this.cachePrefix}${encodeURIComponent(asset.key)}@${hash}`,
      origin,
    ).toString();
  }

  private recordMatches(record: AssetRecord | undefined, asset: AssetManifestEntry): boolean {
    return Boolean(
      record &&
        record.hash === normalizeHash(asset.hash) &&
        record.version === asset.version &&
        record.cacheKey === this.cacheKey(asset),
    );
  }

  private async readRecord(key: string): Promise<AssetRecord | undefined> {
    const memory = this.memoryRecords.get(key);
    if (memory) {
      return memory;
    }

    const db = await this.openDb();
    if (!db) {
      return undefined;
    }

    return new Promise((resolve) => {
      try {
        const request = db
          .transaction(RECORD_STORE, "readonly")
          .objectStore(RECORD_STORE)
          .get(key);
        request.onsuccess = () => resolve(request.result as AssetRecord | undefined);
        request.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }

  private async readAllRecords(): Promise<AssetRecord[]> {
    const db = await this.openDb();
    if (!db) {
      return [...this.memoryRecords.values()];
    }

    return new Promise((resolve) => {
      try {
        const request = db
          .transaction(RECORD_STORE, "readonly")
          .objectStore(RECORD_STORE)
          .getAll();
        request.onsuccess = () => resolve(request.result as AssetRecord[]);
        request.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }

  private async putRecord(record: AssetRecord): Promise<void> {
    this.memoryRecords.set(record.key, record);
    const db = await this.openDb();
    if (!db) {
      return;
    }

    await new Promise<void>((resolve) => {
      try {
        const transaction = db.transaction(RECORD_STORE, "readwrite");
        transaction.objectStore(RECORD_STORE).put(record);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  private async deleteRecord(key: string): Promise<void> {
    this.memoryRecords.delete(key);
    const db = await this.openDb();
    if (!db) {
      return;
    }

    await new Promise<void>((resolve) => {
      try {
        const transaction = db.transaction(RECORD_STORE, "readwrite");
        transaction.objectStore(RECORD_STORE).delete(key);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  private async storeMeta(key: string, value: unknown): Promise<void> {
    const db = await this.openDb();
    if (!db) {
      return;
    }

    await new Promise<void>((resolve) => {
      try {
        const transaction = db.transaction(META_STORE, "readwrite");
        transaction.objectStore(META_STORE).put({ key, value } satisfies MetaRecord);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}

async function sha256Hex(data: ArrayBuffer): Promise<string> {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error("Web Crypto is required to verify downloaded assets.");
  }
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
