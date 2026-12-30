import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_GENRE_TAGS,
  DEFAULT_SOURCE_TOOLS,
  DEFAULT_STYLE_TAGS,
  DEFAULT_USAGE_TAGS,
  isPrimaryStageRole,
} from '../shared/taxonomy.js';
import type {
  AssetCategory,
  AssetFileInfo,
  AssetHealthReport,
  AssetItem,
  AssetMetaDisk,
  AssetRelation,
  AssetRelationRole,
  AssetSnapshotInfo,
  DiskFileRole,
  FileMovePlanItem,
  FileRole,
  FormatIssueCode,
  SpriteConfig,
  VaultBootstrap,
  VaultHealthAssetSummary,
  VaultHealthSummary,
} from '../shared/types.js';
import {
  classifyFileKind,
  classifyInitialFileRole,
  cleanSpec,
  defaultSpriteConfig,
  IGNORED_DIRS,
  inferCleanAssetSlug,
  inferDefaults,
  normalizeOverrideMap,
  pickBestFiles,
  refineAssetFileRoles,
  sanitizeCleanExportSlug,
  sanitizeSlug,
} from './classifier.js';
import {
  diagnoseAssetFormat,
  executeNormalizeAndRepairOnDisk,
  remapAndCleanMetaPaths,
} from './normalizer.js';
import {
  executeExportToProject,
  syncMatchingFilesFromSourceProject,
  type ExportToProjectResult,
} from './exporter.js';
import {
  launchLocalTarget,
  openNativeFileDialog,
  runHeadlessBlenderGlbExport,
} from './osBridge.js';
import { computeFolderSignature, VaultScanCache } from './scanCache.js';
import { filterAssets, normalizeTaxonomyTags, type AssetSearchParams } from './search.js';
import { SettingsStore } from './store.js';
import {
  createAssetSnapshot,
  deleteAssetSnapshot,
  listAssetSnapshots,
  restoreAssetSnapshot,
} from './versionStore.js';

const META_FILENAME = 'asset.json';
const MAX_SCAN_FILES = 2000;
const VALID_RELATION_ROLES = new Set<AssetRelationRole>([
  'ammo_projectile',
  'muzzle_or_hit_vfx',
  'sfx_audio',
  'snap_module',
  'variant_2d_3d',
  'custom',
]);

function normalizeRelations(raw: AssetRelation[] | undefined, selfId?: string): AssetRelation[] {
  if (!Array.isArray(raw)) return [];
  const out: AssetRelation[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const targetId = String(r.targetId || '').trim();
    if (!targetId || (selfId && targetId === selfId)) continue;
    const role: AssetRelationRole = VALID_RELATION_ROLES.has(r.role) ? r.role : 'custom';
    const key = `${role}::${targetId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const note = r.note?.trim();
    out.push(note ? { targetId, role, note } : { targetId, role });
  }
  return out;
}

export function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.bmp': 'image/bmp',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.glb': 'model/gltf-binary',
    '.gltf': 'model/gltf+json',
    '.obj': 'text/plain; charset=utf-8',
    '.stl': 'application/octet-stream',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4',
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
  };
  return map[ext] || 'application/octet-stream';
}

export class AssetVault {
  private readonly store: SettingsStore;
  private readonly scanCache: VaultScanCache;
  private cache: AssetItem[] = [];
  private lastVaultDir = '';

  constructor(store: SettingsStore) {
    this.store = store;
    this.scanCache = new VaultScanCache(store.getDataDir());
  }

  getVaultDir(): string {
    const dir = this.store.ensureVaultDir();
    if (this.lastVaultDir && this.lastVaultDir !== dir) {
      this.scanCache.clearAll();
      this.cache = [];
    }
    this.lastVaultDir = dir;
    return dir;
  }

  private collectFilesRecursive(
    rootDir: string,
    fileRolesOverride?: Record<string, DiskFileRole>,
  ): {
    files: AssetFileInfo[];
    filesTruncated: boolean;
    comfyPromptDetected: string;
    detectedComfy: boolean;
  } {
    const out: AssetFileInfo[] = [];
    let comfyPromptDetected = '';
    let detectedComfy = false;
    let filesTruncated = false;

    const walk = (current: string) => {
      if (out.length >= MAX_SCAN_FILES) {
        filesTruncated = true;
        return;
      }
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (ent.name.startsWith('.') || IGNORED_DIRS.has(ent.name)) continue;
        if (out.length >= MAX_SCAN_FILES) {
          filesTruncated = true;
          break;
        }
        const full = path.join(current, ent.name);
        if (ent.isDirectory()) {
          walk(full);
        } else if (ent.isFile()) {
          if (ent.name === META_FILENAME) continue;
          let size = 0;
          let mtimeMs = 0;
          try {
            const st = fs.statSync(full);
            size = st.size;
            mtimeMs = st.mtimeMs;
          } catch {
            size = 0;
          }
          const relPath = path.relative(rootDir, full).replace(/\\/g, '/');
          const ext = path.extname(ent.name).toLowerCase();
          const kind = classifyFileKind(ent.name);
          const role = classifyInitialFileRole(relPath, kind, ext, fileRolesOverride);

          let width: number | undefined;
          let height: number | undefined;
          if (ext === '.png') {
            const info = this.scanCache.inspectPngCached(full, size, mtimeMs);
            if (info) {
              width = info.width;
              height = info.height;
              if (info.isComfyUI) {
                detectedComfy = true;
                if (!comfyPromptDetected && info.comfyPrompt) {
                  comfyPromptDetected = info.comfyPrompt;
                }
              }
            }
          }

          out.push({
            name: ent.name,
            relPath,
            ext,
            size,
            kind,
            role,
            ...(width ? { width } : {}),
            ...(height ? { height } : {}),
          });
        }
      }
    };

    walk(rootDir);
    out.sort((a, b) => a.relPath.localeCompare(b.relPath, 'zh-CN'));
    refineAssetFileRoles(out, fileRolesOverride);
    return { files: out, filesTruncated, comfyPromptDetected, detectedComfy };
  }

  private buildFolderAssetItem(folderName: string, fullPath: string, forceFresh = false): AssetItem | null {
    const cacheKey = `dir::${folderName}`;
    const sig = !forceFresh ? computeFolderSignature(fullPath, META_FILENAME) : null;
    if (sig) {
      const cached = this.scanCache.getCachedAsset(cacheKey, sig);
      if (cached) return cached;
    }

    const metaPath = path.join(fullPath, META_FILENAME);
    let meta: AssetMetaDisk = {};
    let hasMetaFile = false;
    if (fs.existsSync(metaPath)) {
      try {
        meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as AssetMetaDisk;
        hasMetaFile = true;
      } catch {
        meta = {};
      }
    }

    const { files, filesTruncated, comfyPromptDetected, detectedComfy } = this.collectFilesRecursive(
      fullPath,
      meta.fileRoles,
    );
    if (files.length === 0 && !hasMetaFile) return null;

    let stat: fs.Stats | null = null;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      stat = null;
    }

    const inferred = inferDefaults(folderName, files, meta, comfyPromptDetected, detectedComfy);
    const picked = pickBestFiles(files, meta);
    const totalSize = files.reduce((acc, f) => acc + f.size, 0);
    const slug = inferCleanAssetSlug(folderName, files, meta.slug);
    const cleanedMeta = remapAndCleanMetaPaths(meta, files);
    const normalizedOverrides = normalizeOverrideMap(files, cleanedMeta.fileRoles);

    const item: AssetItem = {
      id: folderName,
      slug,
      name: meta.name?.trim() || folderName,
      category: inferred.category,
      collections: inferred.collections,
      usageTags: inferred.usageTags,
      styleTags: inferred.styleTags,
      genreTags: Array.isArray(meta.genreTags) ? [...meta.genreTags] : [],
      sourceTool: inferred.sourceTool,
      notes: meta.notes || '',
      palette: Array.isArray(meta.palette) ? [...meta.palette] : [],
      favorite: Boolean(meta.favorite),
      primaryFile: picked.primaryFile,
      previewFile: picked.previewFile,
      preview3dFile: picked.preview3dFile,
      files,
      ...(filesTruncated ? { filesTruncated: true } : {}),
      sprite: inferred.sprite,
      spriteMap: inferred.spriteMap,
      ...(normalizedOverrides ? { fileRolesOverride: normalizedOverrides } : {}),
      ...(cleanedMeta.fileLabels ? { fileLabels: cleanedMeta.fileLabels } : {}),
      spec: cleanSpec(meta.spec),
      relations: normalizeRelations(meta.relations, folderName),
      sourceProjectPath: (meta.sourceProjectPath || '').trim(),
      comfyPrompt: inferred.comfyPrompt,
      folderPath: fullPath,
      isLooseFile: false,
      hasMetaFile,
      createdAt: meta.createdAt || stat?.birthtime.toISOString() || new Date().toISOString(),
      updatedAt: meta.updatedAt || stat?.mtime.toISOString() || new Date().toISOString(),
      totalSize,
    };

    const nextSig = sig || computeFolderSignature(fullPath, META_FILENAME);
    if (nextSig) {
      this.scanCache.setCachedAsset(cacheKey, nextSig, item);
    }
    return item;
  }

  private buildLooseFileAssetItem(fileName: string, vaultDir: string, forceFresh = false): AssetItem | null {
    const fullPath = path.join(vaultDir, fileName);
    let stat: fs.Stats | null = null;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      return null;
    }

    const sidecarPath = path.join(vaultDir, `${fileName}.asset.json`);
    let sidecarStat: fs.Stats | null = null;
    try {
      if (fs.existsSync(sidecarPath)) sidecarStat = fs.statSync(sidecarPath);
    } catch {
      sidecarStat = null;
    }

    const cacheKey = `file::${fileName}`;
    const sig = `F:${stat.size}:${Math.round(stat.mtimeMs)}|S:${sidecarStat ? `${sidecarStat.size}:${Math.round(sidecarStat.mtimeMs)}` : '0'}`;
    if (!forceFresh) {
      const cached = this.scanCache.getCachedAsset(cacheKey, sig);
      if (cached) return cached;
    }

    let meta: AssetMetaDisk = {};
    let hasMetaFile = false;
    if (sidecarStat) {
      try {
        meta = JSON.parse(fs.readFileSync(sidecarPath, 'utf8')) as AssetMetaDisk;
        hasMetaFile = true;
      } catch {
        meta = {};
      }
    }

    const ext = path.extname(fileName).toLowerCase();
    const kind = classifyFileKind(fileName);
    let width: number | undefined;
    let height: number | undefined;
    let comfyPromptDetected = '';
    let detectedComfy = false;
    if (ext === '.png') {
      const info = this.scanCache.inspectPngCached(fullPath, stat.size, stat.mtimeMs);
      if (info) {
        width = info.width;
        height = info.height;
        if (info.isComfyUI) {
          detectedComfy = true;
          comfyPromptDetected = info.comfyPrompt || '';
        }
      }
    }

    const fileInfo: AssetFileInfo = {
      name: fileName,
      relPath: fileName,
      ext,
      size: stat.size,
      kind,
      role: classifyInitialFileRole(fileName, kind, ext, meta.fileRoles),
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
    };
    const files = [fileInfo];
    refineAssetFileRoles(files, meta.fileRoles);

    const stem = path.basename(fileName, path.extname(fileName));
    const inferred = inferDefaults(stem, files, meta, comfyPromptDetected, detectedComfy);
    const picked = pickBestFiles(files, meta);
    const id = `__file__/${fileName}`;
    const slug = inferCleanAssetSlug(id, files, meta.slug);
    const cleanedMeta = remapAndCleanMetaPaths(meta, files);
    const normalizedOverrides = normalizeOverrideMap(files, cleanedMeta.fileRoles);

    const item: AssetItem = {
      id,
      slug,
      name: meta.name?.trim() || stem,
      category: inferred.category,
      collections: inferred.collections,
      usageTags: inferred.usageTags,
      styleTags: inferred.styleTags,
      genreTags: Array.isArray(meta.genreTags) ? [...meta.genreTags] : [],
      sourceTool: inferred.sourceTool,
      notes: meta.notes || '',
      palette: Array.isArray(meta.palette) ? [...meta.palette] : [],
      favorite: Boolean(meta.favorite),
      primaryFile: picked.primaryFile,
      previewFile: picked.previewFile,
      preview3dFile: picked.preview3dFile,
      files,
      sprite: inferred.sprite,
      spriteMap: inferred.spriteMap,
      ...(normalizedOverrides ? { fileRolesOverride: normalizedOverrides } : {}),
      ...(cleanedMeta.fileLabels ? { fileLabels: cleanedMeta.fileLabels } : {}),
      spec: cleanSpec(meta.spec),
      relations: normalizeRelations(meta.relations, id),
      sourceProjectPath: (meta.sourceProjectPath || '').trim(),
      comfyPrompt: inferred.comfyPrompt,
      folderPath: vaultDir,
      isLooseFile: true,
      hasMetaFile,
      createdAt: meta.createdAt || stat.birthtime.toISOString() || new Date().toISOString(),
      updatedAt: meta.updatedAt || stat.mtime.toISOString() || new Date().toISOString(),
      totalSize: fileInfo.size,
    };

    this.scanCache.setCachedAsset(cacheKey, sig, item);
    return item;
  }

  scan(forceFull = false): AssetItem[] {
    const vaultDir = this.getVaultDir();
    const items: AssetItem[] = [];
    const activeKeys = new Set<string>();

    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(vaultDir, { withFileTypes: true });
    } catch {
      this.cache = [];
      return [];
    }

    for (const ent of entries) {
      if (ent.name.startsWith('.') || IGNORED_DIRS.has(ent.name)) continue;
      if (ent.name.endsWith('.asset.json') || ent.name === '_catalog.json') continue;

      const fullPath = path.join(vaultDir, ent.name);
      if (ent.isDirectory()) {
        activeKeys.add(`dir::${ent.name}`);
        const item = this.buildFolderAssetItem(ent.name, fullPath, forceFull);
        if (item) items.push(item);
      } else if (ent.isFile()) {
        activeKeys.add(`file::${ent.name}`);
        const item = this.buildLooseFileAssetItem(ent.name, vaultDir, forceFull);
        if (item) items.push(item);
      }
    }

    this.scanCache.pruneStaleAssets(activeKeys);
    this.scanCache.flushPngCache();

    items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    this.cache = items;
    return items;
  }

  /**
   * Refreshes only a single asset in O(1) without rescanning sibling folders in the vault.
   */
  private refreshSingleAssetInCache(id: string): AssetItem | undefined {
    const vaultDir = this.getVaultDir();
    let refreshed: AssetItem | null = null;
    if (id.startsWith('__file__/')) {
      const fileName = id.slice('__file__/'.length);
      this.scanCache.invalidateAsset(`file::${fileName}`);
      refreshed = this.buildLooseFileAssetItem(fileName, vaultDir, true);
    } else {
      const fullPath = path.join(vaultDir, id);
      this.scanCache.invalidateAsset(`dir::${id}`);
      if (fs.existsSync(fullPath)) {
        refreshed = this.buildFolderAssetItem(id, fullPath, true);
      }
    }
    this.scanCache.flushPngCache();

    const nextCache = this.cache.filter((a) => a.id !== id);
    if (refreshed) nextCache.push(refreshed);
    nextCache.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    this.cache = nextCache;
    return refreshed || undefined;
  }

  list(): AssetItem[] {
    if (this.cache.length === 0) return this.scan();
    return this.cache;
  }

  getById(id: string): AssetItem | undefined {
    const trimmed = id.trim();
    const list = this.list();
    const exact = list.find((i) => i.id === trimmed || i.slug === trimmed);
    if (exact) return exact;
    const scanned = this.scan();
    return scanned.find((i) => i.id === trimmed || i.slug === trimmed);
  }

  buildBootstrap(previewBaseUrl: string, options?: { rescan?: boolean }): VaultBootstrap {
    const assets = options?.rescan === false && this.cache.length > 0 ? this.cache : this.scan();
    const settings = this.store.getSettings();

    const collectionSet = new Set<string>(settings.customTaxonomy.collections);
    const usageSet = new Set<string>([...DEFAULT_USAGE_TAGS, ...settings.customTaxonomy.usageTags]);
    const styleSet = new Set<string>([...DEFAULT_STYLE_TAGS, ...settings.customTaxonomy.styleTags]);
    const genreSet = new Set<string>([...DEFAULT_GENRE_TAGS, ...settings.customTaxonomy.genreTags]);
    const toolSet = new Set<string>([...DEFAULT_SOURCE_TOOLS, ...settings.customTaxonomy.sourceTools]);

    const categoryCounts: Record<string, number> = { all: assets.length };
    const collectionCounts: Record<string, number> = {};
    const usageCounts: Record<string, number> = {};
    const styleCounts: Record<string, number> = {};
    const genreCounts: Record<string, number> = {};
    const sourceCounts: Record<string, number> = {};

    for (const a of assets) {
      categoryCounts[a.category] = (categoryCounts[a.category] || 0) + 1;
      for (const c of a.collections) {
        collectionSet.add(c);
        collectionCounts[c] = (collectionCounts[c] || 0) + 1;
      }
      for (const t of a.usageTags) {
        usageSet.add(t);
        usageCounts[t] = (usageCounts[t] || 0) + 1;
      }
      for (const t of a.styleTags) {
        styleSet.add(t);
        styleCounts[t] = (styleCounts[t] || 0) + 1;
      }
      for (const t of a.genreTags) {
        genreSet.add(t);
        genreCounts[t] = (genreCounts[t] || 0) + 1;
      }
      if (a.sourceTool) {
        toolSet.add(a.sourceTool);
        sourceCounts[a.sourceTool] = (sourceCounts[a.sourceTool] || 0) + 1;
      }
    }

    return {
      settings,
      previewBaseUrl,
      assets,
      allCollections: Array.from(collectionSet),
      allUsageTags: Array.from(usageSet),
      allStyleTags: Array.from(styleSet),
      allGenreTags: Array.from(genreSet),
      allSourceTools: Array.from(toolSet),
      categoryCounts,
      collectionCounts,
      usageCounts,
      styleCounts,
      genreCounts,
      sourceCounts,
    };
  }

  search(params: AssetSearchParams): AssetItem[] {
    return filterAssets(this.scan(), params);
  }

  private getMetaPathForItem(item: AssetItem): string {
    if (item.isLooseFile) {
      const fileName = item.id.replace(/^__file__\//, '');
      return path.join(this.getVaultDir(), `${fileName}.asset.json`);
    }
    return path.join(item.folderPath, META_FILENAME);
  }

  private readMetaDisk(metaPath: string): AssetMetaDisk {
    if (!fs.existsSync(metaPath)) return {};
    try {
      return JSON.parse(fs.readFileSync(metaPath, 'utf8')) as AssetMetaDisk;
    } catch {
      return {};
    }
  }

  private writeMetaDisk(metaPath: string, data: AssetMetaDisk): void {
    fs.writeFileSync(metaPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  }

  updateAsset(id: string, patch: Partial<AssetMetaDisk>): AssetItem {
    const item = this.getById(id);
    if (!item) throw new Error(`找不到素材: ${id}`);

    const metaPath = this.getMetaPathForItem(item);
    const existing = this.readMetaDisk(metaPath);

    const now = new Date().toISOString();
    const mergedSpriteMap: Record<string, Partial<SpriteConfig>> = {
      ...(existing.spriteMap || {}),
      ...(patch.spriteMap || {}),
    };
    const mergedFileRoles: Record<string, DiskFileRole> | undefined =
      patch.fileRoles !== undefined
        ? { ...(existing.fileRoles || {}), ...patch.fileRoles }
        : existing.fileRoles;
    const mergedFileLabels: Record<string, string> | undefined =
      patch.fileLabels !== undefined
        ? { ...(existing.fileLabels || {}), ...patch.fileLabels }
        : existing.fileLabels;

    const nextSlug =
      patch.slug !== undefined
        ? patch.slug.trim()
          ? sanitizeCleanExportSlug(patch.slug)
          : undefined
        : existing.slug;

    const rawNext: AssetMetaDisk = {
      name: patch.name !== undefined ? patch.name.trim() || item.name : existing.name || item.name,
      ...(nextSlug ? { slug: nextSlug } : {}),
      category: patch.category !== undefined ? patch.category : existing.category || item.category,
      collections:
        patch.collections !== undefined
          ? Array.from(new Set(patch.collections.map((c) => c.trim()).filter(Boolean)))
          : existing.collections || item.collections,
      usageTags:
        patch.usageTags !== undefined
          ? normalizeTaxonomyTags(patch.usageTags, 'usage') || []
          : existing.usageTags || item.usageTags,
      styleTags:
        patch.styleTags !== undefined
          ? normalizeTaxonomyTags(patch.styleTags, 'style') || []
          : existing.styleTags || item.styleTags,
      genreTags:
        patch.genreTags !== undefined
          ? normalizeTaxonomyTags(patch.genreTags, 'genre') || []
          : existing.genreTags || item.genreTags,
      sourceTool: patch.sourceTool !== undefined ? patch.sourceTool : existing.sourceTool ?? item.sourceTool,
      notes: patch.notes !== undefined ? patch.notes : existing.notes ?? item.notes,
      palette: patch.palette !== undefined ? patch.palette : existing.palette || item.palette,
      favorite: patch.favorite !== undefined ? patch.favorite : existing.favorite ?? item.favorite,
      primaryFile: patch.primaryFile !== undefined ? patch.primaryFile : existing.primaryFile || item.primaryFile,
      previewFile: patch.previewFile !== undefined ? patch.previewFile : existing.previewFile || item.previewFile,
      preview3dFile:
        patch.preview3dFile !== undefined ? patch.preview3dFile : existing.preview3dFile || item.preview3dFile,
      sprite: patch.sprite !== undefined ? { ...item.sprite, ...patch.sprite } : existing.sprite || item.sprite,
      ...(Object.keys(mergedSpriteMap).length > 0 ? { spriteMap: mergedSpriteMap } : {}),
      ...(mergedFileRoles && Object.keys(mergedFileRoles).length > 0 ? { fileRoles: mergedFileRoles } : {}),
      ...(mergedFileLabels && Object.keys(mergedFileLabels).length > 0 ? { fileLabels: mergedFileLabels } : {}),
      spec:
        patch.spec !== undefined
          ? cleanSpec({ ...item.spec, ...patch.spec })
          : existing.spec || item.spec,
      ...(patch.relations !== undefined
        ? normalizeRelations(patch.relations, item.id).length > 0
          ? { relations: normalizeRelations(patch.relations, item.id) }
          : {}
        : existing.relations && existing.relations.length > 0
          ? { relations: normalizeRelations(existing.relations, item.id) }
          : {}),
      sourceProjectPath:
        patch.sourceProjectPath !== undefined
          ? patch.sourceProjectPath.trim()
          : existing.sourceProjectPath ?? item.sourceProjectPath,
      comfyPrompt: patch.comfyPrompt !== undefined ? patch.comfyPrompt : existing.comfyPrompt ?? item.comfyPrompt,
      createdAt: existing.createdAt || item.createdAt || now,
      updatedAt: now,
    };

    const next = remapAndCleanMetaPaths(rawNext, item.files);

    this.writeMetaDisk(metaPath, next);
    if (next.collections && next.collections.length > 0) {
      for (const c of next.collections) this.store.addCustomTag('collections', c);
    }
    const refreshed = this.refreshSingleAssetInCache(item.id);
    if (!refreshed) throw new Error('更新后未能重新读取素材');
    return refreshed;
  }

  /**
   * Model-friendly incremental asset maintenance:
   * - Add or overwrite new files (`addPaths`) into an existing asset folder without creating `_2` duplicates
   * - Sync modified files from `sourceProjectPath` (`syncFromSource`)
   * - Patch metadata, spec, collections, spriteMap, or per-file roles
   */
  modifyExistingAsset(params: {
    id: string;
    addPaths?: string[];
    syncFromSource?: boolean;
    normalizeLayout?: boolean;
    renameFolderToSlug?: boolean;
    autoRepair?: boolean;
    patch?: Partial<AssetMetaDisk>;
    appendNotes?: string;
  }): {
    asset: AssetItem;
    addedFiles: string[];
    syncedFiles: string[];
    movedFiles: FileMovePlanItem[];
    repairedCodes: FormatIssueCode[];
  } {
    const item = this.getById(params.id);
    if (!item) throw new Error(`找不到素材: ${params.id}`);

    const addedFiles: string[] = [];
    let syncedFiles: string[] = [];
    const folderUsesStandardBuckets =
      !item.isLooseFile &&
      ['main', 'engine', 'gallery', 'source'].some((sub) => fs.existsSync(path.join(item.folderPath, sub)));

    const willMutateDiskFiles =
      Boolean(params.addPaths && params.addPaths.length > 0) ||
      Boolean(params.syncFromSource) ||
      Boolean(params.normalizeLayout) ||
      Boolean(params.autoRepair);
    if (willMutateDiskFiles && !item.isLooseFile) {
      const reasons: string[] = [];
      if (params.addPaths?.length) reasons.push(`追加/覆盖 ${params.addPaths.length} 个路径`);
      if (params.syncFromSource) reasons.push('源工程同步');
      if (params.normalizeLayout || params.autoRepair) reasons.push('标准化与格式修复');
      createAssetSnapshot(item.folderPath, `增量更新前 (${reasons.join(' + ')})`);
    }

    if (params.addPaths && params.addPaths.length > 0) {
      if (item.isLooseFile) {
        throw new Error('单文件素材不支持直接追加多文件，请先标准化转为目录素材');
      }
      for (const rawPath of params.addPaths) {
        const clean = rawPath.trim();
        if (!clean || !fs.existsSync(clean)) {
          throw new Error(`要追加的本地路径不存在: ${rawPath}`);
        }
        const st = fs.statSync(clean);
        const base = path.basename(clean);
        // Check if an existing file with same basename already lives in a bucket (e.g. main/foo.png) so overwrite lands in place!
        const existingMatch = item.files.find((f) => f.name.toLowerCase() === base.toLowerCase());
        const targetRel = existingMatch ? existingMatch.relPath : base;
        const dst = this.safeJoinInside(item.folderPath, targetRel);
        if (st.isDirectory()) {
          this.copyRecursiveFiltered(clean, dst);
        } else {
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          fs.copyFileSync(clean, dst);
        }
        addedFiles.push(base);
      }
      // Refresh folder scan first so updateAsset's remapAndCleanMetaPaths sees newly added files!
      this.refreshSingleAssetInCache(item.id);
    }

    if (params.syncFromSource) {
      const freshBeforeSync = this.getById(item.id) || item;
      const overrideDir = params.patch?.sourceProjectPath?.trim() || undefined;
      const syncRes = syncMatchingFilesFromSourceProject(freshBeforeSync, overrideDir);
      syncedFiles = syncRes.syncedFiles;
    }

    const mergedPatch: Partial<AssetMetaDisk> = { ...(params.patch || {}) };
    if (params.appendNotes?.trim()) {
      const baseNotes = (mergedPatch.notes !== undefined ? mergedPatch.notes : item.notes).trim();
      mergedPatch.notes = baseNotes ? `${baseNotes}\n\n${params.appendNotes.trim()}` : params.appendNotes.trim();
    }

    let updated = this.updateAsset(item.id, mergedPatch);
    let movedFiles: FileMovePlanItem[] = [];
    let repairedCodes: FormatIssueCode[] = [];

    const shouldNormalize =
      Boolean(params.normalizeLayout) ||
      Boolean(params.autoRepair) ||
      (folderUsesStandardBuckets && addedFiles.length > 0);

    if (shouldNormalize || params.renameFolderToSlug) {
      const rep = this.repairAndNormalizeAsset({
        id: updated.id,
        normalizeLayout: shouldNormalize,
        renameFolderToSlug: params.renameFolderToSlug,
        issueCodes: params.autoRepair ? undefined : ['flat_unorganized_layout', 'quoted_or_stale_meta_keys'],
        skipSnapshot: willMutateDiskFiles,
      });
      updated = rep.asset;
      movedFiles = rep.movedFiles;
      repairedCodes = rep.repairedCodes;
    }

    return { asset: updated, addedFiles, syncedFiles, movedFiles, repairedCodes };
  }

  diagnoseAsset(id: string): AssetHealthReport {
    const item = this.getById(id);
    if (!item) throw new Error(`找不到素材: ${id}`);
    const rawMeta = this.readMetaDisk(this.getMetaPathForItem(item));
    return diagnoseAssetFormat(item, rawMeta);
  }

  diagnoseAllAssets(): VaultHealthSummary {
    const items = this.list();
    const summaries: VaultHealthAssetSummary[] = [];
    let totalIssues = 0;
    let totalMovesPlanned = 0;
    let nonAsciiFolders = 0;

    for (const item of items) {
      const rawMeta = this.readMetaDisk(this.getMetaPathForItem(item));
      const rep = diagnoseAssetFormat(item, rawMeta);
      if (rep.issues.length > 0 || rep.movePlan.length > 0) {
        totalIssues += rep.issues.length;
        totalMovesPlanned += rep.movePlan.length;
        if (rep.hasNonAsciiFolder) nonAsciiFolders += 1;
        summaries.push({
          assetId: item.id,
          name: item.name,
          slug: rep.suggestedSlug,
          category: item.category,
          isStandardLayout: rep.isStandardLayout,
          hasNonAsciiFolder: rep.hasNonAsciiFolder,
          moveCount: rep.movePlan.length,
          issues: rep.issues,
        });
      }
    }

    return {
      totalAssets: items.length,
      healthyAssets: items.length - summaries.length,
      assetsWithIssues: summaries.length,
      totalIssues,
      totalMovesPlanned,
      nonAsciiFolders,
      items: summaries,
    };
  }

  batchRepairAllAssets(params: {
    assetIds?: string[];
    normalizeLayout?: boolean;
    renameFolderToSlug?: boolean;
    fixFormatIssues?: boolean;
  }): {
    processedAssets: number;
    totalMovedFiles: number;
    totalRenamedFolders: number;
    totalRepairedIssues: number;
    idRemap: Record<string, string>;
    summary: VaultHealthSummary;
  } {
    const allItems = [...this.list()];
    const targetSet =
      params.assetIds && params.assetIds.length > 0 ? new Set(params.assetIds) : null;

    let processedAssets = 0;
    let totalMovedFiles = 0;
    let totalRenamedFolders = 0;
    let totalRepairedIssues = 0;
    const idRemap: Record<string, string> = {};

    const formatOnlyCodes: FormatIssueCode[] = [
      'quoted_or_stale_meta_keys',
      'misconfigured_preview_sprite',
      'misconfigured_static_base_sprite',
      'unconfigured_pixel_strip',
      'suboptimal_showcase_default',
      'category_mismatch',
    ];

    for (const item of allItems) {
      if (targetSet && !targetSet.has(item.id)) continue;
      const rawMeta = this.readMetaDisk(this.getMetaPathForItem(item));
      const rep = diagnoseAssetFormat(item, rawMeta);
      if (rep.issues.length === 0 && rep.movePlan.length === 0) continue;

      const codesToRun: FormatIssueCode[] = [];
      if (params.fixFormatIssues !== false) {
        codesToRun.push(...formatOnlyCodes);
      }
      if (params.normalizeLayout !== false) {
        codesToRun.push('loose_single_file', 'flat_unorganized_layout');
      }
      if (params.renameFolderToSlug) {
        codesToRun.push('non_ascii_folder_name');
      }
      if (codesToRun.length === 0) continue;

      const res = this.repairAndNormalizeAsset({
        id: item.id,
        normalizeLayout: params.normalizeLayout !== false,
        renameFolderToSlug: Boolean(params.renameFolderToSlug),
        issueCodes: codesToRun,
      });

      if (
        res.movedFiles.length > 0 ||
        res.renamedFolder ||
        res.repairedCodes.length > 0
      ) {
        processedAssets += 1;
        totalMovedFiles += res.movedFiles.length;
        if (res.renamedFolder) totalRenamedFolders += 1;
        totalRepairedIssues += res.repairedCodes.length;
        if (res.asset.id !== item.id) {
          idRemap[item.id] = res.asset.id;
        }
      }
    }

    // Ensure full cache consistency after batch directory moves/renames
    this.scan(true);
    const nextSummary = this.diagnoseAllAssets();

    return {
      processedAssets,
      totalMovedFiles,
      totalRenamedFolders,
      totalRepairedIssues,
      idRemap,
      summary: nextSummary,
    };
  }

  repairAndNormalizeAsset(params: {
    id: string;
    normalizeLayout?: boolean;
    renameFolderToSlug?: boolean;
    issueCodes?: FormatIssueCode[];
    customSpriteOverrides?: Record<string, { cols: number; rows: number; fps: number }>;
    skipSnapshot?: boolean;
  }): {
    asset: AssetItem;
    report: AssetHealthReport;
    movedFiles: FileMovePlanItem[];
    repairedCodes: FormatIssueCode[];
    renamedFolder: boolean;
  } {
    const item = this.getById(params.id);
    if (!item) throw new Error(`找不到素材: ${params.id}`);

    const vaultDir = this.getVaultDir();
    const rawMeta = this.readMetaDisk(this.getMetaPathForItem(item));
    const oldId = item.id;
    const wasLoose = item.isLooseFile;

    if (!params.skipSnapshot && !wasLoose) {
      createAssetSnapshot(item.folderPath, '标准化整理/格式修复前');
    }

    const execRes = executeNormalizeAndRepairOnDisk({
      item,
      rawMeta,
      vaultDir,
      normalizeLayout: params.normalizeLayout,
      renameFolderToSlug: params.renameFolderToSlug,
      issueCodes: params.issueCodes,
      customSpriteOverrides: params.customSpriteOverrides,
    });

    if (wasLoose) {
      const fileName = oldId.replace(/^__file__\//, '');
      this.scanCache.invalidateAsset(`file::${fileName}`);
      this.cache = this.cache.filter((a) => a.id !== oldId);
    } else if (execRes.finalFolderId !== oldId) {
      this.scanCache.invalidateAsset(`dir::${oldId}`);
      this.cache = this.cache.filter((a) => a.id !== oldId);
    }

    // Keep cross-asset relations intact when an asset folder ID is renamed or promoted from a loose file
    if (execRes.finalFolderId !== oldId) {
      this.remapIncomingRelationTarget(oldId, execRes.finalFolderId);
    }

    const refreshed = this.refreshSingleAssetInCache(execRes.finalFolderId);
    if (!refreshed) throw new Error('整理与修复后未能重新读取素材');
    const nextReport = this.diagnoseAsset(refreshed.id);

    return {
      asset: refreshed,
      report: nextReport,
      movedFiles: execRes.movedFiles,
      repairedCodes: execRes.repairedCodes,
      renamedFolder: execRes.renamedFolder,
    };
  }

  private remapIncomingRelationTarget(oldTargetId: string, newTargetId: string): void {
    for (const other of this.list()) {
      if (other.id === oldTargetId || other.id === newTargetId) continue;
      if (!other.relations?.some((r) => r.targetId === oldTargetId)) continue;
      const nextRels = other.relations.map((r) =>
        r.targetId === oldTargetId ? { ...r, targetId: newTargetId } : r,
      );
      this.updateAsset(other.id, { relations: nextRels });
    }
  }

  listAssetVersions(id: string): AssetSnapshotInfo[] {
    const item = this.getById(id);
    if (!item) throw new Error(`找不到素材: ${id}`);
    if (item.isLooseFile) return [];
    return listAssetSnapshots(item.folderPath);
  }

  rollbackAssetVersion(
    id: string,
    versionId: string,
  ): {
    asset: AssetItem;
    restored: AssetSnapshotInfo;
    safetyBackup: AssetSnapshotInfo | null;
    versions: AssetSnapshotInfo[];
  } {
    const item = this.getById(id);
    if (!item) throw new Error(`找不到素材: ${id}`);
    if (item.isLooseFile) {
      throw new Error('散落单文件暂无历史快照，请先标准化转为目录包');
    }
    const { restored, safetyBackup } = restoreAssetSnapshot(item.folderPath, versionId);
    const refreshed = this.refreshSingleAssetInCache(item.id);
    if (!refreshed) throw new Error('版本回退后未能重新读取素材');
    const versions = listAssetSnapshots(refreshed.folderPath);
    return { asset: refreshed, restored, safetyBackup, versions };
  }

  writeAssetFiles(params: {
    id: string;
    files: Array<{ relPath: string; base64: string }>;
    setPreviewFile?: string;
    palette?: string[];
    notesAppend?: string;
  }): AssetItem {
    let item = this.getById(params.id);
    if (!item) throw new Error(`找不到素材: ${params.id}`);
    if (item.isLooseFile) {
      const promoted = this.repairAndNormalizeAsset({ id: item.id, normalizeLayout: true, skipSnapshot: true });
      item = promoted.asset;
    }

    // Snapshot before overwriting deliverables/models/textures (skip snapshot churn for pure cover.png updates)
    const isCoverOnlyWrite =
      params.files.length > 0 &&
      params.files.every((f) => /(^|\/)cover\.png$/i.test(f.relPath.replace(/\\/g, '/')));
    if (!isCoverOnlyWrite) {
      const names = params.files.slice(0, 2).map((f) => path.posix.basename(f.relPath.replace(/\\/g, '/'))).join(', ');
      createAssetSnapshot(
        item.folderPath,
        `库内覆盖文件前 (${names}${params.files.length > 2 ? ` 等 ${params.files.length} 项` : ''})`,
      );
    }

    for (const f of params.files) {
      const rel = f.relPath.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!rel) continue;
      const dst = this.safeJoinInside(item.folderPath, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, Buffer.from(f.base64, 'base64'));
    }

    this.refreshSingleAssetInCache(item.id);
    const patch: Partial<AssetMetaDisk> = {};
    if (params.setPreviewFile) patch.previewFile = params.setPreviewFile;
    if (params.palette && params.palette.length > 0) patch.palette = params.palette;
    if (params.notesAppend?.trim()) {
      const base = item.notes.trim();
      patch.notes = base ? `${base}\n\n${params.notesAppend.trim()}` : params.notesAppend.trim();
    }
    return this.updateAsset(item.id, patch);
  }

  saveVariantAsset(params: {
    sourceAssetId: string;
    name: string;
    slug?: string;
    files: Array<{ relPath: string; base64: string }>;
    palette?: string[];
    notesAppend?: string;
  }): AssetItem {
    const src = this.getById(params.sourceAssetId);
    if (!src) throw new Error(`找不到源素材: ${params.sourceAssetId}`);

    const cleanName = params.name.trim() || `${src.name} (变体)`;
    const desiredSlug = sanitizeCleanExportSlug(params.slug?.trim() || `${src.slug || src.id}_variant`);
    const { folderId, targetDir } = this.allocateFolder(desiredSlug);

    // Copy original deliverable & engine files first, then overlay modified variant files
    const overrideSet = new Set(params.files.map((f) => f.relPath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()));
    for (const f of src.files) {
      if (f.role === 'source') continue;
      if (overrideSet.has(f.relPath.toLowerCase())) continue;
      // Skip old static preview posters if we're generating a new recolored variant, unless it's an interactive HTML
      if (f.role === 'preview' && f.kind !== 'html') continue;
      const srcFull = this.resolveAssetFilePath(src.id, f.relPath);
      const dstFull = this.safeJoinInside(targetDir, f.relPath);
      if (fs.existsSync(srcFull)) {
        fs.mkdirSync(path.dirname(dstFull), { recursive: true });
        fs.copyFileSync(srcFull, dstFull);
      }
    }

    for (const wf of params.files) {
      const rel = wf.relPath.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!rel) continue;
      const dstFull = this.safeJoinInside(targetDir, rel);
      fs.mkdirSync(path.dirname(dstFull), { recursive: true });
      fs.writeFileSync(dstFull, Buffer.from(wf.base64, 'base64'));
    }

    const srcMeta = this.readMetaDisk(this.getMetaPathForItem(src));
    const variantNote = params.notesAppend?.trim()
      ? `${src.notes ? src.notes.trim() + '\n\n' : ''}【配色/参数变体】衍生自 ${src.name} (${src.id})：${params.notesAppend.trim()}`
      : `${src.notes ? src.notes.trim() + '\n\n' : ''}【配色/参数变体】衍生自 ${src.name} (${src.id})`;

    return this.finalizeImportedFolder(
      folderId,
      targetDir,
      cleanName,
      {
        slug: folderId,
        category: src.category,
        collections: src.collections,
        usageTags: src.usageTags,
        styleTags: src.styleTags,
        genreTags: src.genreTags,
        sourceTool: src.sourceTool,
        notes: variantNote,
        palette: params.palette && params.palette.length > 0 ? params.palette : src.palette,
        spec: src.spec,
        sourceProjectPath: src.sourceProjectPath,
        spriteMap: srcMeta.spriteMap || src.spriteMap,
        fileRoles: srcMeta.fileRoles,
        fileLabels: srcMeta.fileLabels || src.fileLabels,
      },
      true,
    );
  }

  syncAssetFromSource(id: string): { asset: AssetItem; syncedFiles: string[]; sourceDir: string } {
    const item = this.getById(id);
    if (!item) throw new Error(`找不到素材: ${id}`);
    const preSnap = !item.isLooseFile ? createAssetSnapshot(item.folderPath, '从源工程同步前') : null;
    const res = syncMatchingFilesFromSourceProject(item);
    if (res.syncedFiles.length === 0 && preSnap) {
      deleteAssetSnapshot(item.folderPath, preSnap.id);
    }
    const refreshed =
      res.syncedFiles.length > 0
        ? this.updateAsset(item.id, {})
        : this.refreshSingleAssetInCache(item.id) || item;
    return { asset: refreshed, syncedFiles: res.syncedFiles, sourceDir: res.sourceDir };
  }

  private writeAssetCollectionsPreserveTime(item: AssetItem, nextCollections: string[]): void {
    const metaPath = this.getMetaPathForItem(item);
    const existing = this.readMetaDisk(metaPath);
    const cleanCols = Array.from(new Set(nextCollections.map((c) => c.trim()).filter(Boolean)));
    const next: AssetMetaDisk = {
      ...existing,
      name: existing.name || item.name,
      category: existing.category || item.category,
      collections: cleanCols,
      createdAt: existing.createdAt || item.createdAt || new Date().toISOString(),
      updatedAt: existing.updatedAt || item.updatedAt || new Date().toISOString(),
    };
    this.writeMetaDisk(metaPath, next);
    this.scanCache.invalidateAsset(item.isLooseFile ? `file::${item.id.slice('__file__/'.length)}` : `dir::${item.id}`);
  }

  createCollection(name: string): { name: string } {
    const clean = name.trim();
    if (!clean) throw new Error('合集名称不能为空');
    this.store.addCustomTag('collections', clean);
    return { name: clean };
  }

  renameCollection(oldName: string, newName: string): {
    oldName: string;
    newName: string;
    updatedAssets: number;
    merged: boolean;
  } {
    const oldClean = oldName.trim();
    const newClean = newName.trim();
    if (!oldClean || !newClean) throw new Error('合集名称不能为空');
    if (oldClean === newClean) {
      return { oldName: oldClean, newName: newClean, updatedAssets: 0, merged: false };
    }

    const items = this.scan();
    const existingCols = new Set<string>([
      ...this.store.getSettings().customTaxonomy.collections,
      ...items.flatMap((a) => a.collections),
    ]);
    const merged = existingCols.has(newClean);

    this.store.renameCustomTag('collections', oldClean, newClean);

    let updatedAssets = 0;
    for (const item of items) {
      if (!item.collections.includes(oldClean)) continue;
      const nextCols = Array.from(
        new Set(item.collections.map((c) => (c === oldClean ? newClean : c)).filter(Boolean)),
      );
      this.writeAssetCollectionsPreserveTime(item, nextCols);
      updatedAssets += 1;
    }

    this.scan();
    return { oldName: oldClean, newName: newClean, updatedAssets, merged };
  }

  deleteCollection(name: string): { deletedName: string; updatedAssets: number } {
    const clean = name.trim();
    if (!clean) throw new Error('合集名称不能为空');

    this.store.removeCustomTag('collections', clean);

    const items = this.scan();
    let updatedAssets = 0;
    for (const item of items) {
      if (!item.collections.includes(clean)) continue;
      const nextCols = item.collections.filter((c) => c !== clean);
      this.writeAssetCollectionsPreserveTime(item, nextCols);
      updatedAssets += 1;
    }

    this.scan();
    return { deletedName: clean, updatedAssets };
  }

  updateFileSprite(id: string, relPath: string, spritePatch: Partial<SpriteConfig>): AssetItem {
    const item = this.getById(id);
    if (!item) throw new Error(`找不到素材: ${id}`);
    const base = item.spriteMap[relPath] || defaultSpriteConfig({ enabled: false, pixelated: item.category === 'pixel' });
    const nextFileCfg: SpriteConfig = defaultSpriteConfig({ ...base, ...spritePatch });
    return this.updateAsset(item.id, {
      sprite: { ...item.sprite, enabled: false },
      spriteMap: { [relPath]: nextFileCfg },
    });
  }

  updateFileRole(id: string, relPath: string, role: FileRole): AssetItem {
    const item = this.getById(id);
    if (!item) throw new Error(`找不到素材: ${id}`);
    return this.updateAsset(item.id, {
      fileRoles: { [relPath]: role },
    });
  }

  batchUpdateAssets(
    ids: string[],
    patch: {
      addCollection?: string;
      removeCollection?: string;
      moveFromCollection?: string;
      moveToCollection?: string;
      clearCollections?: boolean;
      category?: AssetCategory;
      addUsageTag?: string;
      addStyleTag?: string;
      addRelation?: AssetRelation;
      removeRelationTargetId?: string;
    },
  ): number {
    let count = 0;
    const addCol = patch.addCollection?.trim();
    const remCol = patch.removeCollection?.trim();
    const moveFrom = patch.moveFromCollection?.trim();
    const moveTo = patch.moveToCollection?.trim();
    const addUsage = patch.addUsageTag?.trim();
    const addStyle = patch.addStyleTag?.trim();
    const addRel = patch.addRelation?.targetId?.trim() ? patch.addRelation : undefined;
    const remRelTarget = patch.removeRelationTargetId?.trim();

    if (addCol) this.store.addCustomTag('collections', addCol);
    if (moveTo) this.store.addCustomTag('collections', moveTo);
    if (addUsage) this.store.addCustomTag('usageTags', addUsage);
    if (addStyle) this.store.addCustomTag('styleTags', addStyle);

    for (const id of ids) {
      const item = this.getById(id);
      if (!item) continue;
      const nextPatch: Partial<AssetMetaDisk> = {};
      if (patch.category) nextPatch.category = patch.category;
      if (patch.clearCollections) {
        nextPatch.collections = [];
      } else if (moveTo) {
        let cols: string[];
        if (!moveFrom || moveFrom === '*') {
          cols = [moveTo];
        } else {
          cols = item.collections.filter((c) => c !== moveFrom);
          if (!cols.includes(moveTo)) cols.push(moveTo);
        }
        nextPatch.collections = cols;
      } else if (addCol || remCol) {
        let cols = [...item.collections];
        if (addCol && !cols.includes(addCol)) cols.push(addCol);
        if (remCol) cols = cols.filter((c) => c !== remCol);
        nextPatch.collections = cols;
      }
      if (addUsage && !item.usageTags.includes(addUsage)) {
        nextPatch.usageTags = [...item.usageTags, addUsage];
      }
      if (addStyle && !item.styleTags.includes(addStyle)) {
        nextPatch.styleTags = [...item.styleTags, addStyle];
      }
      if (addRel && addRel.targetId !== item.id) {
        const merged = normalizeRelations([...(item.relations || []), addRel], item.id);
        if (merged.length !== (item.relations || []).length) {
          nextPatch.relations = merged;
        }
      } else if (remRelTarget && (item.relations || []).some((r) => r.targetId === remRelTarget)) {
        nextPatch.relations = (item.relations || []).filter((r) => r.targetId !== remRelTarget);
      }
      if (Object.keys(nextPatch).length > 0) {
        this.updateAsset(item.id, nextPatch);
        count += 1;
      }
    }
    return count;
  }

  diagnosePreviewHealth(item: AssetItem): string[] {
    const hints: string[] = [];
    const stageImgs = item.files.filter((f) => isPrimaryStageRole(f.role) && f.kind === 'image');

    if (
      stageImgs.length > 0 &&
      stageImgs.every((f) => f.width && f.height && Math.max(f.width, f.height) <= 64) &&
      item.category !== 'pixel' &&
      item.category !== 'ui'
    ) {
      hints.push('检测到所有预览图尺寸均 ≤ 64px，但大类非 pixel/ui；建议设为 pixel 或确认像素锐利模式以获得清晰放大预览。');
    }

    const unconfiguredStrips = item.files.filter(
      (f) =>
        f.role === 'deliverable' &&
        f.kind === 'image' &&
        f.ext !== '.gif' &&
        f.width &&
        f.height &&
        f.width / f.height >= 2.8 &&
        f.height <= 256 &&
        !item.spriteMap?.[f.relPath]?.enabled,
    );
    if (unconfiguredStrips.length > 0) {
      const names = unconfiguredStrips.slice(0, 2).map((f) => `${f.name}(${f.width}×${f.height})`).join('、');
      hints.push(`检测到宽幅序列帧图 ${names} 尚未配置 sprite_map；补充列/行/FPS 后可自动裁剪首帧封面并独立切片播帧。`);
    }

    const htmlFile = item.files.find((f) => f.kind === 'html');
    if (htmlFile) {
      try {
        const full = this.resolveAssetFilePath(item.id, htmlFile.relPath);
        const raw = fs.readFileSync(full, 'utf8');
        const headTail = raw.length > 32768 ? raw.slice(0, 16384) + '\n' + raw.slice(-16384) : raw;
        const hasResponsive =
          /ResizeObserver|innerWidth|innerHeight|clientWidth|clientHeight|100vw|100vh|width:\s*100%|viewBox/i.test(headTail);
        if (!hasResponsive) {
          hints.push(`交互预览 ${htmlFile.name} 未检测到视口自适应代码，建议画布按 100% 容器自适应，避免在侧边栏中显示过小或裁切。`);
        }
      } catch {
        // ignore read error
      }
    }

    return hints;
  }

  exportToProject(params: {
    assetId: string;
    targetDir: string;
    includePreview?: boolean;
    subfolderName?: string;
    generateGodotTres?: boolean;
    includeRelated?: boolean;
  }): ExportToProjectResult & {
    exportedRelated?: Array<{
      id: string;
      name: string;
      slug: string;
      role: AssetRelationRole;
      exportedDir: string;
      copiedFiles: string[];
    }>;
  } {
    const item = this.getById(params.assetId);
    if (!item) throw new Error(`找不到素材: ${params.assetId}`);
    const primaryRes = executeExportToProject({
      item,
      targetDir: params.targetDir,
      includePreview: params.includePreview,
      subfolderName: params.subfolderName,
      generateGodotTres: params.generateGodotTres,
      resolveFilePath: (relPath) => this.resolveAssetFilePath(item.id, relPath),
    });

    if (!params.includeRelated || !item.relations || item.relations.length === 0) {
      return primaryRes;
    }

    const exportedRelated: Array<{
      id: string;
      name: string;
      slug: string;
      role: AssetRelationRole;
      exportedDir: string;
      copiedFiles: string[];
    }> = [];
    const seen = new Set<string>([item.id]);

    for (const rel of item.relations) {
      if (seen.has(rel.targetId)) continue;
      const target = this.getById(rel.targetId);
      if (!target || seen.has(target.id)) continue;
      seen.add(target.id);
      const relRes = executeExportToProject({
        item: target,
        targetDir: params.targetDir,
        includePreview: params.includePreview,
        generateGodotTres: params.generateGodotTres,
        resolveFilePath: (relPath) => this.resolveAssetFilePath(target.id, relPath),
      });
      exportedRelated.push({
        id: target.id,
        name: target.name,
        slug: relRes.exportSlug,
        role: rel.role,
        exportedDir: relRes.exportedDir,
        copiedFiles: relRes.copiedFiles,
      });
    }

    return {
      ...primaryRes,
      ...(exportedRelated.length > 0 ? { exportedRelated } : {}),
    };
  }

  deleteAsset(id: string): { trashedTo: string } {
    const item = this.getById(id);
    if (!item) throw new Error(`找不到素材: ${id}`);

    const vaultDir = this.getVaultDir();
    const trashDir = path.join(vaultDir, '_trash');
    fs.mkdirSync(trashDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

    if (item.isLooseFile) {
      const fileName = item.id.replace(/^__file__\//, '');
      const src = path.join(vaultDir, fileName);
      const dst = path.join(trashDir, `${stamp}_${fileName}`);
      if (fs.existsSync(src)) fs.renameSync(src, dst);
      const sidecar = path.join(vaultDir, `${fileName}.asset.json`);
      if (fs.existsSync(sidecar)) fs.renameSync(sidecar, path.join(trashDir, `${stamp}_${fileName}.asset.json`));
      this.scanCache.invalidateAsset(`file::${fileName}`);
      this.cache = this.cache.filter((a) => a.id !== item.id);
      return { trashedTo: dst };
    }

    const dst = path.join(trashDir, `${stamp}_${item.id}`);
    fs.renameSync(item.folderPath, dst);
    this.scanCache.invalidateAsset(`dir::${item.id}`);
    this.cache = this.cache.filter((a) => a.id !== item.id);
    return { trashedTo: dst };
  }

  private allocateFolder(desiredFolderId: string): { folderId: string; targetDir: string } {
    const vaultDir = this.getVaultDir();
    const baseSlug = sanitizeSlug(desiredFolderId);
    let folderId = baseSlug;
    let idx = 2;
    while (fs.existsSync(path.join(vaultDir, folderId))) {
      folderId = `${baseSlug}_${idx}`;
      idx += 1;
    }
    const targetDir = path.join(vaultDir, folderId);
    fs.mkdirSync(targetDir, { recursive: true });
    return { folderId, targetDir };
  }

  private safeJoinInside(baseDir: string, relPath: string): string {
    const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const resolved = path.resolve(baseDir, cleanRel);
    const normBase = path.resolve(baseDir);
    if (resolved !== normBase && !resolved.startsWith(normBase + path.sep)) {
      throw new Error(`非法文件路径: ${relPath}`);
    }
    return resolved;
  }

  uploadFiles(params: {
    name?: string;
    slug?: string;
    files: Array<{ relPath: string; base64: string }>;
    meta?: Partial<AssetMetaDisk>;
    autoNormalize?: boolean;
  }): AssetItem {
    if (!params.files || params.files.length === 0) {
      throw new Error('没有提供可导入的文件');
    }

    const firstFile = params.files[0].relPath.replace(/\\/g, '/');
    const inferredName =
      params.name?.trim() ||
      (firstFile.includes('/') ? firstFile.split('/')[0] : path.basename(firstFile, path.extname(firstFile)));

    const desiredFolder = params.slug?.trim() ? sanitizeCleanExportSlug(params.slug) : inferredName;
    const { folderId, targetDir } = this.allocateFolder(desiredFolder);

    const splitPaths = params.files.map((f) => f.relPath.replace(/\\/g, '/').replace(/^\/+/, '').split('/'));
    const stripFirst =
      splitPaths.every((parts) => parts.length > 1) &&
      new Set(splitPaths.map((parts) => parts[0])).size === 1;

    for (let i = 0; i < params.files.length; i += 1) {
      const parts = stripFirst ? splitPaths[i].slice(1) : splitPaths[i];
      const rel = parts.join('/');
      if (!rel) continue;
      const dest = this.safeJoinInside(targetDir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, Buffer.from(params.files[i].base64, 'base64'));
    }

    return this.finalizeImportedFolder(
      folderId,
      targetDir,
      params.name?.trim() || inferredName,
      {
        ...params.meta,
        ...(params.slug?.trim() ? { slug: sanitizeCleanExportSlug(params.slug) } : {}),
      },
      params.autoNormalize !== false,
    );
  }

  private copyRecursiveFiltered(src: string, dst: string): void {
    const stat = fs.statSync(src);
    if (stat.isDirectory()) {
      fs.mkdirSync(dst, { recursive: true });
      for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
        if (ent.name.startsWith('.') || IGNORED_DIRS.has(ent.name)) continue;
        this.copyRecursiveFiltered(path.join(src, ent.name), path.join(dst, ent.name));
      }
    } else if (stat.isFile()) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
    }
  }

  importLocalPaths(params: {
    paths: string[];
    name?: string;
    slug?: string;
    meta?: Partial<AssetMetaDisk>;
    autoNormalize?: boolean;
  }): AssetItem {
    const validPaths = params.paths.map((p) => p.trim()).filter((p) => p && fs.existsSync(p));
    if (validPaths.length === 0) {
      throw new Error('指定的本地路径不存在或无法访问');
    }

    const first = validPaths[0];
    const firstStat = fs.statSync(first);
    const inferredName =
      params.name?.trim() ||
      (firstStat.isDirectory() ? path.basename(first) : path.basename(first, path.extname(first)));

    const desiredFolder = params.slug?.trim() ? sanitizeCleanExportSlug(params.slug) : inferredName;
    const { folderId, targetDir } = this.allocateFolder(desiredFolder);

    if (validPaths.length === 1 && firstStat.isDirectory()) {
      this.copyRecursiveFiltered(first, targetDir);
    } else {
      for (const p of validPaths) {
        const st = fs.statSync(p);
        const base = path.basename(p);
        if (st.isDirectory()) {
          this.copyRecursiveFiltered(p, path.join(targetDir, base));
        } else {
          fs.copyFileSync(p, path.join(targetDir, base));
        }
      }
    }

    return this.finalizeImportedFolder(
      folderId,
      targetDir,
      params.name?.trim() || inferredName,
      {
        ...params.meta,
        ...(params.slug?.trim() ? { slug: sanitizeCleanExportSlug(params.slug) } : {}),
      },
      params.autoNormalize !== false,
    );
  }

  private finalizeImportedFolder(
    folderId: string,
    targetDir: string,
    displayName: string,
    metaPatch?: Partial<AssetMetaDisk>,
    autoNormalize = true,
  ): AssetItem {
    const now = new Date().toISOString();
    const { files, comfyPromptDetected, detectedComfy } = this.collectFilesRecursive(targetDir, metaPatch?.fileRoles);
    const inferred = inferDefaults(folderId, files, metaPatch || {}, comfyPromptDetected, detectedComfy);
    const picked = pickBestFiles(files, metaPatch || {});
    const cleanSlug = metaPatch?.slug ? sanitizeCleanExportSlug(metaPatch.slug) : undefined;

    const rawMeta: AssetMetaDisk = {
      name: displayName,
      ...(cleanSlug ? { slug: cleanSlug } : {}),
      category: metaPatch?.category || inferred.category,
      collections: metaPatch?.collections || inferred.collections,
      usageTags: normalizeTaxonomyTags(metaPatch?.usageTags || inferred.usageTags, 'usage') || [],
      styleTags: normalizeTaxonomyTags(metaPatch?.styleTags || inferred.styleTags, 'style') || [],
      genreTags: normalizeTaxonomyTags(metaPatch?.genreTags || [], 'genre') || [],
      sourceTool: metaPatch?.sourceTool || inferred.sourceTool,
      notes: metaPatch?.notes || '',
      palette: metaPatch?.palette || [],
      favorite: Boolean(metaPatch?.favorite),
      primaryFile: metaPatch?.primaryFile || picked.primaryFile,
      previewFile: metaPatch?.previewFile || picked.previewFile,
      preview3dFile: metaPatch?.preview3dFile || picked.preview3dFile,
      sprite: metaPatch?.sprite ? defaultSpriteConfig(metaPatch.sprite) : { ...inferred.sprite, enabled: false },
      ...(metaPatch?.spriteMap ? { spriteMap: metaPatch.spriteMap } : {}),
      ...(metaPatch?.fileRoles ? { fileRoles: metaPatch.fileRoles } : {}),
      ...(metaPatch?.fileLabels ? { fileLabels: metaPatch.fileLabels } : {}),
      ...(metaPatch?.spec && Object.keys(cleanSpec(metaPatch.spec)).length > 0 ? { spec: cleanSpec(metaPatch.spec) } : {}),
      ...(metaPatch?.relations && normalizeRelations(metaPatch.relations, folderId).length > 0
        ? { relations: normalizeRelations(metaPatch.relations, folderId) }
        : {}),
      ...(metaPatch?.sourceProjectPath ? { sourceProjectPath: metaPatch.sourceProjectPath.trim() } : {}),
      comfyPrompt: metaPatch?.comfyPrompt || inferred.comfyPrompt,
      createdAt: now,
      updatedAt: now,
    };

    const meta = remapAndCleanMetaPaths(rawMeta, files);
    this.writeMetaDisk(path.join(targetDir, META_FILENAME), meta);
    if (meta.collections && meta.collections.length > 0) {
      for (const c of meta.collections) this.store.addCustomTag('collections', c);
    }
    let created = this.refreshSingleAssetInCache(folderId);
    if (!created) throw new Error('导入后未能扫描到新素材');

    if (autoNormalize && created.files.length >= 2) {
      const normRes = this.repairAndNormalizeAsset({
        id: created.id,
        normalizeLayout: true,
        issueCodes: ['flat_unorganized_layout', 'quoted_or_stale_meta_keys'],
        skipSnapshot: true,
      });
      created = normRes.asset;
    }
    return created;
  }

  resolveAssetFilePath(assetId: string, relPath: string): string {
    const item = this.getById(assetId);
    if (!item) throw new Error(`找不到素材: ${assetId}`);
    return this.safeJoinInside(item.folderPath, relPath);
  }

  readFileData(assetId: string, relPath: string, asText = false): {
    mimeType: string;
    size: number;
    base64?: string;
    text?: string;
    truncated?: boolean;
  } {
    const full = this.resolveAssetFilePath(assetId, relPath);
    if (!fs.existsSync(full)) throw new Error(`文件不存在: ${relPath}`);
    const stat = fs.statSync(full);
    const mimeType = getMimeType(full);

    if (asText) {
      const ext = path.extname(full).toLowerCase();
      const maxText = ext === '.html' || ext === '.htm' ? 6 * 1024 * 1024 : 512 * 1024;
      const buf = fs.readFileSync(full);
      const truncated = buf.length > maxText;
      const text = (truncated ? buf.subarray(0, maxText) : buf).toString('utf8');
      return { mimeType, size: stat.size, text, truncated };
    }

    const maxBytes = 25 * 1024 * 1024;
    if (stat.size > maxBytes) {
      throw new Error(`文件体积超过 25MB (${(stat.size / 1024 / 1024).toFixed(1)}MB)，请点击“本地打开”查看`);
    }
    const base64 = fs.readFileSync(full).toString('base64');
    return { mimeType, size: stat.size, base64 };
  }

  async generateBlendPreview(assetId: string, blendRelPath?: string): Promise<{
    asset: AssetItem;
    previewRelPath: string;
    log: string;
  }> {
    const item = this.getById(assetId);
    if (!item) throw new Error(`找不到素材: ${assetId}`);

    const blendFile =
      (blendRelPath && item.files.find((f) => f.relPath === blendRelPath)) ||
      item.files.find((f) => f.kind === 'blend');
    if (!blendFile) throw new Error('该素材下没有找到 .blend 文件');

    const settings = this.store.getSettings();
    const blenderExe = settings.blenderPath || 'D:\\Blender\\blender.exe';
    const fullBlend = this.resolveAssetFilePath(item.id, blendFile.relPath);
    const stem = path.basename(fullBlend, path.extname(fullBlend));
    const useGalleryBucket =
      !item.isLooseFile &&
      (item.files.some(
        (f) => f.relPath.startsWith('gallery/') || f.relPath.startsWith('main/') || f.relPath.startsWith('source/'),
      ) ||
        fs.existsSync(path.join(item.folderPath, 'gallery')));
    const outDir = useGalleryBucket ? path.join(item.folderPath, 'gallery') : path.dirname(fullBlend);
    fs.mkdirSync(outDir, { recursive: true });
    const outGlbFull = path.join(outDir, `${stem}_preview.glb`);
    const outGlbRel = path.relative(item.folderPath, outGlbFull).replace(/\\/g, '/');

    const log = await runHeadlessBlenderGlbExport({
      blenderExe,
      fullBlend,
      outGlbFull,
    });

    const updated = this.updateAsset(item.id, { preview3dFile: outGlbRel });
    return { asset: updated, previewRelPath: outGlbRel, log };
  }

  openLocal(target: {
    assetId?: string;
    relPath?: string;
    mode: 'folder' | 'default' | 'blender' | 'vault' | 'source_project';
  }): { ok: boolean; targetPath: string } {
    const settings = this.store.getSettings();
    const vaultDir = this.getVaultDir();
    let item: AssetItem | undefined;
    let resolvedFilePath: string | undefined;

    if (target.assetId) {
      item = this.getById(target.assetId);
      if (!item && target.mode !== 'vault') {
        throw new Error(`找不到素材: ${target.assetId}`);
      }
      if (item && target.mode !== 'vault' && target.mode !== 'source_project') {
        if (target.relPath) {
          resolvedFilePath = this.resolveAssetFilePath(item.id, target.relPath);
        } else if (item.isLooseFile) {
          resolvedFilePath = this.resolveAssetFilePath(item.id, item.primaryFile);
        } else {
          resolvedFilePath = item.folderPath;
        }
      }
    }

    return launchLocalTarget({
      mode: target.mode,
      vaultDir,
      settings,
      item,
      resolvedFilePath,
    });
  }

  async pickNativeDialog(kind: 'files' | 'folder', title?: string, initialDir?: string): Promise<string[]> {
    return openNativeFileDialog(kind, title, initialDir);
  }
}
