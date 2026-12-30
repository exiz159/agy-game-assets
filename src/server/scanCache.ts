import fs from 'node:fs';
import path from 'node:path';
import type { AssetItem } from '../shared/types.js';
import { inspectPngFile, type PngInspection } from './pngMeta.js';

interface CachedPngEntry {
  mtimeMs: number;
  size: number;
  width: number;
  height: number;
  isComfyUI: boolean;
  comfyPrompt: string;
}

interface CachedAssetEntry {
  signature: string;
  item: AssetItem;
}

/**
 * Incremental mtime/size cache for PNG headers/ComfyUI chunks (persisted to plugin dataDir)
 * and per-asset directory fingerprints (in-memory), eliminating redundant full-disk PNG reads.
 */
export class VaultScanCache {
  private readonly pngCacheFile: string | null;
  private pngMap = new Map<string, CachedPngEntry>();
  private assetMap = new Map<string, CachedAssetEntry>();
  private pngDirty = false;

  constructor(dataDir?: string) {
    this.pngCacheFile = dataDir ? path.join(dataDir, 'png-meta-cache.json') : null;
    this.loadPngCache();
  }

  private loadPngCache(): void {
    if (!this.pngCacheFile) return;
    try {
      if (!fs.existsSync(this.pngCacheFile)) return;
      const raw = JSON.parse(fs.readFileSync(this.pngCacheFile, 'utf8')) as Record<string, CachedPngEntry>;
      if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries(raw)) {
          if (v && typeof v.mtimeMs === 'number' && typeof v.width === 'number') {
            this.pngMap.set(k, v);
          }
        }
      }
    } catch {
      // ignore corrupted cache file
    }
  }

  flushPngCache(): void {
    if (!this.pngDirty || !this.pngCacheFile) return;
    this.pngDirty = false;
    try {
      // Cap persisted PNG cache at 6,000 entries to prevent unbounded disk growth
      if (this.pngMap.size > 6000) {
        const keys = Array.from(this.pngMap.keys());
        const dropCount = this.pngMap.size - 5000;
        for (let i = 0; i < dropCount; i += 1) {
          this.pngMap.delete(keys[i]);
        }
      }
      const obj: Record<string, CachedPngEntry> = {};
      for (const [k, v] of this.pngMap.entries()) {
        obj[k] = v;
      }
      fs.mkdirSync(path.dirname(this.pngCacheFile), { recursive: true });
      fs.writeFileSync(this.pngCacheFile, JSON.stringify(obj), 'utf8');
    } catch {
      // ignore cache persist errors
    }
  }

  inspectPngCached(fullPath: string, size: number, mtimeMs: number): PngInspection | null {
    const key = path.resolve(fullPath).toLowerCase();
    const hit = this.pngMap.get(key);
    if (hit && hit.size === size && Math.abs(hit.mtimeMs - mtimeMs) < 1) {
      return {
        width: hit.width,
        height: hit.height,
        isComfyUI: hit.isComfyUI,
        comfyPrompt: hit.comfyPrompt,
      };
    }

    const parsed = inspectPngFile(fullPath);
    if (!parsed) return null;
    this.pngMap.set(key, {
      mtimeMs,
      size,
      width: parsed.width,
      height: parsed.height,
      isComfyUI: parsed.isComfyUI,
      comfyPrompt: parsed.comfyPrompt,
    });
    this.pngDirty = true;
    return parsed;
  }

  getCachedAsset(key: string, signature: string): AssetItem | undefined {
    const hit = this.assetMap.get(key);
    if (hit && hit.signature === signature) {
      return hit.item;
    }
    return undefined;
  }

  setCachedAsset(key: string, signature: string, item: AssetItem): void {
    this.assetMap.set(key, { signature, item });
  }

  invalidateAsset(key: string): void {
    this.assetMap.delete(key);
  }

  pruneStaleAssets(activeKeys: Set<string>): void {
    for (const k of this.assetMap.keys()) {
      if (!activeKeys.has(k)) {
        this.assetMap.delete(k);
      }
    }
  }

  clearAll(): void {
    this.assetMap.clear();
  }
}

/**
 * Computes a lightweight directory signature from folder mtime, asset.json mtime/size,
 * and immediate child names/mtimes so unchanged folders skip recursive traversal.
 */
export function computeFolderSignature(folderPath: string, metaFilename = 'asset.json'): string | null {
  try {
    const dirStat = fs.statSync(folderPath);
    const entries = fs.readdirSync(folderPath, { withFileTypes: true });
    const parts: string[] = [`d:${Math.round(dirStat.mtimeMs)}`];
    for (const ent of entries) {
      if (ent.name.startsWith('.') || ent.name === '_versions') continue;
      const childPath = path.join(folderPath, ent.name);
      try {
        const st = fs.statSync(childPath);
        if (ent.isDirectory()) {
          parts.push(`D:${ent.name}:${Math.round(st.mtimeMs)}`);
        } else if (ent.name === metaFilename) {
          parts.push(`M:${st.size}:${Math.round(st.mtimeMs)}`);
        } else {
          parts.push(`F:${ent.name}:${st.size}:${Math.round(st.mtimeMs)}`);
        }
      } catch {
        // ignore transient entry error
      }
    }
    return parts.join('|');
  } catch {
    return null;
  }
}
