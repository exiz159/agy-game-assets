import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_GENRE_TAGS,
  DEFAULT_SOURCE_TOOLS,
  DEFAULT_STYLE_TAGS,
  DEFAULT_USAGE_TAGS,
} from '../shared/taxonomy.js';
import type {
  AssetCategory,
  AssetFileInfo,
  AssetItem,
  AssetMetaDisk,
  FileKind,
  SpriteConfig,
  VaultBootstrap,
} from '../shared/types.js';
import { inspectPngFile } from './pngMeta.js';
import { SettingsStore } from './store.js';

const META_FILENAME = 'asset.json';
const IGNORED_DIRS = new Set(['_trash', '.git', 'node_modules', '.godot', '__pycache__', '.vscode']);

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov']);
const MODEL3D_EXTS = new Set(['.glb', '.gltf', '.obj', '.stl']);
const BLEND_EXTS = new Set(['.blend']);
const AUDIO_EXTS = new Set(['.wav', '.mp3', '.ogg', '.flac', '.m4a']);
const HTML_EXTS = new Set(['.html', '.htm']);
const LIVE2D_EXTS = new Set(['.moc3', '.moc', '.cmo3']);
const CODE_EXTS = new Set([
  '.gd',
  '.gdshader',
  '.glsl',
  '.frag',
  '.vert',
  '.shader',
  '.tscn',
  '.tres',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.css',
  '.json',
  '.md',
  '.txt',
  '.py',
  '.cs',
]);

export function classifyFileKind(filename: string): FileKind {
  const lower = filename.toLowerCase();
  const ext = path.extname(lower);
  if (lower.endsWith('.model3.json') || LIVE2D_EXTS.has(ext)) return 'live2d';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (MODEL3D_EXTS.has(ext)) return 'model3d';
  if (BLEND_EXTS.has(ext)) return 'blend';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (HTML_EXTS.has(ext)) return 'html';
  if (CODE_EXTS.has(ext)) return 'code';
  return 'other';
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

function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  return cleaned.slice(0, 64) || `asset_${Date.now()}`;
}

function defaultSpriteConfig(partial?: Partial<SpriteConfig>): SpriteConfig {
  return {
    enabled: Boolean(partial?.enabled),
    cols: Math.max(1, Math.min(64, Number(partial?.cols) || 4)),
    rows: Math.max(1, Math.min(64, Number(partial?.rows) || 1)),
    frameCount: Math.max(0, Number(partial?.frameCount) || 0),
    fps: Math.max(1, Math.min(60, Number(partial?.fps) || 8)),
    scale: Math.max(1, Math.min(12, Number(partial?.scale) || 4)),
    pixelated: partial?.pixelated !== undefined ? Boolean(partial.pixelated) : true,
    frameFiles: Array.isArray(partial?.frameFiles) ? partial.frameFiles : undefined,
  };
}

function collectFilesRecursive(rootDir: string, maxFiles = 200): AssetFileInfo[] {
  const out: AssetFileInfo[] = [];

  function walk(current: string) {
    if (out.length >= maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (out.length >= maxFiles) break;
      if (ent.name.startsWith('.') || IGNORED_DIRS.has(ent.name)) continue;
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        if (ent.name === META_FILENAME) continue;
        let size = 0;
        try {
          size = fs.statSync(full).size;
        } catch {
          size = 0;
        }
        const relPath = path.relative(rootDir, full).replace(/\\/g, '/');
        out.push({
          name: ent.name,
          relPath,
          ext: path.extname(ent.name).toLowerCase(),
          size,
          kind: classifyFileKind(ent.name),
        });
      }
    }
  }

  walk(rootDir);
  out.sort((a, b) => a.relPath.localeCompare(b.relPath, 'zh-CN'));
  return out;
}

function pickBestFiles(files: AssetFileInfo[], meta: AssetMetaDisk): {
  primaryFile: string;
  previewFile: string;
  preview3dFile: string;
} {
  const relSet = new Set(files.map((f) => f.relPath));

  const preview3dFile =
    (meta.preview3dFile && relSet.has(meta.preview3dFile) && meta.preview3dFile) ||
    files.find((f) => f.kind === 'model3d' && /_preview\.glb$/i.test(f.name))?.relPath ||
    files.find((f) => f.kind === 'model3d')?.relPath ||
    '';

  const previewFile =
    (meta.previewFile && relSet.has(meta.previewFile) && meta.previewFile) ||
    files.find((f) => f.kind === 'video')?.relPath ||
    files.find((f) => f.kind === 'image' && /preview|cover|thumb|封面/i.test(f.name))?.relPath ||
    files.find((f) => f.kind === 'image' && f.ext === '.gif')?.relPath ||
    files.find((f) => f.kind === 'image')?.relPath ||
    '';

  const primaryFile =
    (meta.primaryFile && relSet.has(meta.primaryFile) && meta.primaryFile) ||
    files.find((f) => f.kind === 'html')?.relPath ||
    preview3dFile ||
    files.find((f) => f.kind === 'blend')?.relPath ||
    files.find((f) => f.kind === 'live2d')?.relPath ||
    files.find((f) => f.kind === 'video')?.relPath ||
    files.find((f) => f.kind === 'audio')?.relPath ||
    previewFile ||
    files.find((f) => f.kind === 'code')?.relPath ||
    files[0]?.relPath ||
    '';

  return { primaryFile, previewFile, preview3dFile };
}

function inferDefaults(
  folderName: string,
  folderPath: string,
  files: AssetFileInfo[],
  existingMeta: AssetMetaDisk,
): {
  category: AssetCategory;
  sourceTool: string;
  comfyPrompt: string;
  sprite: SpriteConfig;
  usageTags: string[];
  styleTags: string[];
} {
  const lowerAll = `${folderName} ${files.map((f) => f.relPath).join(' ')}`.toLowerCase();
  const hasKind = (k: FileKind) => files.some((f) => f.kind === k);

  let comfyPrompt = existingMeta.comfyPrompt || '';
  let detectedComfy = false;
  let pngDims: { width: number; height: number } | null = null;

  const firstPng = files.find((f) => f.ext === '.png');
  if (firstPng) {
    const info = inspectPngFile(path.join(folderPath, firstPng.relPath));
    if (info) {
      pngDims = { width: info.width, height: info.height };
      if (info.isComfyUI) {
        detectedComfy = true;
        if (!comfyPrompt && info.comfyPrompt) comfyPrompt = info.comfyPrompt;
      }
    }
  }

  let category: AssetCategory = existingMeta.category || 'other';
  if (!existingMeta.category) {
    if (hasKind('live2d') || /live2d|spine/i.test(lowerAll)) {
      category = 'live2d';
    } else if (hasKind('model3d') || hasKind('blend')) {
      category = 'model3d';
    } else if (
      hasKind('html') ||
      files.some((f) => ['.gdshader', '.glsl', '.frag', '.vert', '.shader'].includes(f.ext)) ||
      /vfx|pixelfx|effect|shader|particle|slash|explosion|特效|刀光|火焰|粒子/i.test(lowerAll)
    ) {
      category = 'vfx';
    } else if (hasKind('audio') && !hasKind('image') && !hasKind('video')) {
      category = 'audio';
    } else if (/ui|hud|button|panel|icon_frame|界面|按钮|血条/i.test(lowerAll) && hasKind('image')) {
      category = 'ui';
    } else if (hasKind('image')) {
      const looksPixel =
        /pixel|sprite|sheet|aseprite|tileset|walk|idle|run|attack|像素|序列帧|瓦片/i.test(lowerAll) ||
        (pngDims !== null && !detectedComfy && Math.min(pngDims.width, pngDims.height) <= 256 && Math.max(pngDims.width, pngDims.height) <= 1024);
      category = looksPixel ? 'pixel' : 'image2d';
    } else if (hasKind('video')) {
      category = /vfx|effect|特效/i.test(lowerAll) ? 'vfx' : 'image2d';
    }
  }

  let sourceTool = existingMeta.sourceTool || '';
  if (!sourceTool) {
    if (detectedComfy) sourceTool = 'ComfyUI';
    else if (hasKind('blend')) sourceTool = 'Blender';
    else if (hasKind('live2d')) sourceTool = 'Live2D';
    else if (files.some((f) => f.ext === '.aseprite' || f.ext === '.ase')) sourceTool = 'Aseprite';
    else if (files.some((f) => ['.gd', '.tscn', '.tres', '.gdshader'].includes(f.ext))) sourceTool = 'Godot';
    else if (hasKind('html') || hasKind('code')) sourceTool = '程序代码';
  }

  const sprite = defaultSpriteConfig(existingMeta.sprite);
  if (existingMeta.sprite === undefined && (category === 'pixel' || category === 'vfx')) {
    const imgFiles = files.filter((f) => f.kind === 'image' && f.ext !== '.gif');
    if (imgFiles.length >= 2 && imgFiles.length <= 32) {
      sprite.enabled = true;
      sprite.frameFiles = imgFiles.map((f) => f.relPath);
      sprite.frameCount = imgFiles.length;
    } else if (pngDims && pngDims.width >= pngDims.height * 2 && pngDims.height <= 256) {
      const cols = Math.min(32, Math.max(2, Math.round(pngDims.width / pngDims.height)));
      sprite.enabled = true;
      sprite.cols = cols;
      sprite.rows = 1;
      sprite.frameCount = cols;
    }
  }

  const usageTags = Array.isArray(existingMeta.usageTags) ? [...existingMeta.usageTags] : [];
  const styleTags = Array.isArray(existingMeta.styleTags) ? [...existingMeta.styleTags] : [];

  return { category, sourceTool, comfyPrompt, sprite, usageTags, styleTags };
}

export class AssetVault {
  private readonly store: SettingsStore;
  private cache: AssetItem[] = [];

  constructor(store: SettingsStore) {
    this.store = store;
  }

  getVaultDir(): string {
    return this.store.ensureVaultDir();
  }

  scan(): AssetItem[] {
    const vaultDir = this.getVaultDir();
    const items: AssetItem[] = [];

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
        const files = collectFilesRecursive(fullPath);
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
        if (files.length === 0 && !hasMetaFile) continue;

        let stat: fs.Stats | null = null;
        try {
          stat = fs.statSync(fullPath);
        } catch {
          stat = null;
        }

        const inferred = inferDefaults(ent.name, fullPath, files, meta);
        const picked = pickBestFiles(files, meta);
        const totalSize = files.reduce((acc, f) => acc + f.size, 0);

        items.push({
          id: ent.name,
          name: meta.name?.trim() || ent.name,
          category: inferred.category,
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
          comfyPrompt: inferred.comfyPrompt,
          folderPath: fullPath,
          isLooseFile: false,
          hasMetaFile,
          createdAt: meta.createdAt || stat?.birthtime.toISOString() || new Date().toISOString(),
          updatedAt: meta.updatedAt || stat?.mtime.toISOString() || new Date().toISOString(),
          totalSize,
        });
      } else if (ent.isFile()) {
        let stat: fs.Stats | null = null;
        try {
          stat = fs.statSync(fullPath);
        } catch {
          stat = null;
        }
        const sidecarPath = path.join(vaultDir, `${ent.name}.asset.json`);
        let meta: AssetMetaDisk = {};
        let hasMetaFile = false;
        if (fs.existsSync(sidecarPath)) {
          try {
            meta = JSON.parse(fs.readFileSync(sidecarPath, 'utf8')) as AssetMetaDisk;
            hasMetaFile = true;
          } catch {
            meta = {};
          }
        }
        const fileInfo: AssetFileInfo = {
          name: ent.name,
          relPath: ent.name,
          ext: path.extname(ent.name).toLowerCase(),
          size: stat?.size || 0,
          kind: classifyFileKind(ent.name),
        };
        const files = [fileInfo];
        const stem = path.basename(ent.name, path.extname(ent.name));
        const inferred = inferDefaults(stem, vaultDir, files, meta);
        const picked = pickBestFiles(files, meta);

        items.push({
          id: `__file__/${ent.name}`,
          name: meta.name?.trim() || stem,
          category: inferred.category,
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
          comfyPrompt: inferred.comfyPrompt,
          folderPath: vaultDir,
          isLooseFile: true,
          hasMetaFile,
          createdAt: meta.createdAt || stat?.birthtime.toISOString() || new Date().toISOString(),
          updatedAt: meta.updatedAt || stat?.mtime.toISOString() || new Date().toISOString(),
          totalSize: fileInfo.size,
        });
      }
    }

    items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    this.cache = items;
    return items;
  }

  list(): AssetItem[] {
    if (this.cache.length === 0) return this.scan();
    return this.cache;
  }

  getById(id: string): AssetItem | undefined {
    const found = this.list().find((i) => i.id === id);
    if (found) return found;
    return this.scan().find((i) => i.id === id);
  }

  buildBootstrap(previewBaseUrl: string): VaultBootstrap {
    const assets = this.scan();
    const settings = this.store.getSettings();

    const usageSet = new Set<string>([...DEFAULT_USAGE_TAGS, ...settings.customTaxonomy.usageTags]);
    const styleSet = new Set<string>([...DEFAULT_STYLE_TAGS, ...settings.customTaxonomy.styleTags]);
    const genreSet = new Set<string>([...DEFAULT_GENRE_TAGS, ...settings.customTaxonomy.genreTags]);
    const toolSet = new Set<string>([...DEFAULT_SOURCE_TOOLS, ...settings.customTaxonomy.sourceTools]);

    const categoryCounts: Record<string, number> = { all: assets.length };
    for (const a of assets) {
      categoryCounts[a.category] = (categoryCounts[a.category] || 0) + 1;
      for (const t of a.usageTags) usageSet.add(t);
      for (const t of a.styleTags) styleSet.add(t);
      for (const t of a.genreTags) genreSet.add(t);
      if (a.sourceTool) toolSet.add(a.sourceTool);
    }

    return {
      settings,
      previewBaseUrl,
      assets,
      allUsageTags: Array.from(usageSet),
      allStyleTags: Array.from(styleSet),
      allGenreTags: Array.from(genreSet),
      allSourceTools: Array.from(toolSet),
      categoryCounts,
    };
  }

  search(params: {
    query?: string;
    category?: string;
    usageTag?: string;
    styleTag?: string;
    genreTag?: string;
    sourceTool?: string;
    favoriteOnly?: boolean;
  }): AssetItem[] {
    const items = this.scan();
    const q = (params.query || '').trim().toLowerCase();
    return items.filter((item) => {
      if (params.favoriteOnly && !item.favorite) return false;
      if (params.category && params.category !== 'all' && item.category !== params.category) return false;
      if (params.usageTag && !item.usageTags.includes(params.usageTag)) return false;
      if (params.styleTag && !item.styleTags.includes(params.styleTag)) return false;
      if (params.genreTag && !item.genreTags.includes(params.genreTag)) return false;
      if (params.sourceTool && item.sourceTool !== params.sourceTool) return false;
      if (q) {
        const hay = [
          item.name,
          item.id,
          item.notes,
          item.sourceTool,
          item.comfyPrompt,
          ...item.usageTags,
          ...item.styleTags,
          ...item.genreTags,
          ...item.files.map((f) => f.name),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  private getMetaPathForItem(item: AssetItem): string {
    if (item.isLooseFile) {
      const fileName = item.id.replace(/^__file__\//, '');
      return path.join(this.getVaultDir(), `${fileName}.asset.json`);
    }
    return path.join(item.folderPath, META_FILENAME);
  }

  private writeMetaDisk(metaPath: string, data: AssetMetaDisk): void {
    fs.writeFileSync(metaPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  }

  updateAsset(id: string, patch: Partial<AssetMetaDisk>): AssetItem {
    const item = this.getById(id);
    if (!item) throw new Error(`找不到素材: ${id}`);

    const metaPath = this.getMetaPathForItem(item);
    let existing: AssetMetaDisk = {};
    if (fs.existsSync(metaPath)) {
      try {
        existing = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as AssetMetaDisk;
      } catch {
        existing = {};
      }
    }

    const now = new Date().toISOString();
    const next: AssetMetaDisk = {
      name: patch.name !== undefined ? patch.name.trim() || item.name : existing.name || item.name,
      category: patch.category !== undefined ? patch.category : existing.category || item.category,
      usageTags: patch.usageTags !== undefined ? patch.usageTags : existing.usageTags || item.usageTags,
      styleTags: patch.styleTags !== undefined ? patch.styleTags : existing.styleTags || item.styleTags,
      genreTags: patch.genreTags !== undefined ? patch.genreTags : existing.genreTags || item.genreTags,
      sourceTool: patch.sourceTool !== undefined ? patch.sourceTool : existing.sourceTool ?? item.sourceTool,
      notes: patch.notes !== undefined ? patch.notes : existing.notes ?? item.notes,
      palette: patch.palette !== undefined ? patch.palette : existing.palette || item.palette,
      favorite: patch.favorite !== undefined ? patch.favorite : existing.favorite ?? item.favorite,
      primaryFile: patch.primaryFile !== undefined ? patch.primaryFile : existing.primaryFile || item.primaryFile,
      previewFile: patch.previewFile !== undefined ? patch.previewFile : existing.previewFile || item.previewFile,
      preview3dFile: patch.preview3dFile !== undefined ? patch.preview3dFile : existing.preview3dFile || item.preview3dFile,
      sprite: patch.sprite !== undefined ? { ...item.sprite, ...patch.sprite } : existing.sprite || item.sprite,
      comfyPrompt: patch.comfyPrompt !== undefined ? patch.comfyPrompt : existing.comfyPrompt ?? item.comfyPrompt,
      createdAt: existing.createdAt || item.createdAt || now,
      updatedAt: now,
    };

    this.writeMetaDisk(metaPath, next);
    const refreshed = this.scan().find((a) => a.id === id);
    if (!refreshed) throw new Error('更新后未能重新读取素材');
    return refreshed;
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
      this.scan();
      return { trashedTo: dst };
    }

    const dst = path.join(trashDir, `${stamp}_${item.id}`);
    fs.renameSync(item.folderPath, dst);
    this.scan();
    return { trashedTo: dst };
  }

  private allocateFolder(desiredName: string): { slug: string; targetDir: string } {
    const vaultDir = this.getVaultDir();
    const baseSlug = sanitizeSlug(desiredName);
    let slug = baseSlug;
    let idx = 2;
    while (fs.existsSync(path.join(vaultDir, slug))) {
      slug = `${baseSlug}_${idx}`;
      idx += 1;
    }
    const targetDir = path.join(vaultDir, slug);
    fs.mkdirSync(targetDir, { recursive: true });
    return { slug, targetDir };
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
    files: Array<{ relPath: string; base64: string }>;
    meta?: Partial<AssetMetaDisk>;
  }): AssetItem {
    if (!params.files || params.files.length === 0) {
      throw new Error('没有提供可导入的文件');
    }

    const firstFile = params.files[0].relPath.replace(/\\/g, '/');
    const inferredName =
      params.name?.trim() ||
      (firstFile.includes('/') ? firstFile.split('/')[0] : path.basename(firstFile, path.extname(firstFile)));

    const { slug, targetDir } = this.allocateFolder(inferredName);

    // Strip shared leading folder prefix if all uploaded files came from one picked directory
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

    const now = new Date().toISOString();
    const scannedFiles = collectFilesRecursive(targetDir);
    const inferred = inferDefaults(slug, targetDir, scannedFiles, params.meta || {});
    const picked = pickBestFiles(scannedFiles, params.meta || {});

    const meta: AssetMetaDisk = {
      name: params.name?.trim() || inferredName,
      category: params.meta?.category || inferred.category,
      usageTags: params.meta?.usageTags || inferred.usageTags,
      styleTags: params.meta?.styleTags || inferred.styleTags,
      genreTags: params.meta?.genreTags || [],
      sourceTool: params.meta?.sourceTool || inferred.sourceTool,
      notes: params.meta?.notes || '',
      palette: params.meta?.palette || [],
      favorite: Boolean(params.meta?.favorite),
      primaryFile: params.meta?.primaryFile || picked.primaryFile,
      previewFile: params.meta?.previewFile || picked.previewFile,
      preview3dFile: params.meta?.preview3dFile || picked.preview3dFile,
      sprite: params.meta?.sprite ? defaultSpriteConfig(params.meta.sprite) : inferred.sprite,
      comfyPrompt: params.meta?.comfyPrompt || inferred.comfyPrompt,
      createdAt: now,
      updatedAt: now,
    };

    this.writeMetaDisk(path.join(targetDir, META_FILENAME), meta);
    const created = this.scan().find((a) => a.id === slug);
    if (!created) throw new Error('导入后未能扫描到新素材');
    return created;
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
    meta?: Partial<AssetMetaDisk>;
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

    const { slug, targetDir } = this.allocateFolder(inferredName);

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

    const now = new Date().toISOString();
    const scannedFiles = collectFilesRecursive(targetDir);
    const inferred = inferDefaults(slug, targetDir, scannedFiles, params.meta || {});
    const picked = pickBestFiles(scannedFiles, params.meta || {});

    const meta: AssetMetaDisk = {
      name: params.name?.trim() || inferredName,
      category: params.meta?.category || inferred.category,
      usageTags: params.meta?.usageTags || inferred.usageTags,
      styleTags: params.meta?.styleTags || inferred.styleTags,
      genreTags: params.meta?.genreTags || [],
      sourceTool: params.meta?.sourceTool || inferred.sourceTool,
      notes: params.meta?.notes || '',
      palette: params.meta?.palette || [],
      favorite: Boolean(params.meta?.favorite),
      primaryFile: params.meta?.primaryFile || picked.primaryFile,
      previewFile: params.meta?.previewFile || picked.previewFile,
      preview3dFile: params.meta?.preview3dFile || picked.preview3dFile,
      sprite: params.meta?.sprite ? defaultSpriteConfig(params.meta.sprite) : inferred.sprite,
      comfyPrompt: params.meta?.comfyPrompt || inferred.comfyPrompt,
      createdAt: now,
      updatedAt: now,
    };

    this.writeMetaDisk(path.join(targetDir, META_FILENAME), meta);
    const created = this.scan().find((a) => a.id === slug);
    if (!created) throw new Error('导入后未能扫描到新素材');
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
      const maxText = 512 * 1024;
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
    if (!fs.existsSync(blenderExe)) {
      throw new Error(`未找到 Blender 可执行文件 (${blenderExe})，请先在右上角设置中配置 Blender 路径`);
    }

    const fullBlend = this.resolveAssetFilePath(assetId, blendFile.relPath);
    const stem = path.basename(fullBlend, path.extname(fullBlend));
    const outGlbFull = path.join(path.dirname(fullBlend), `${stem}_preview.glb`);
    const outGlbRel = path.relative(item.folderPath, outGlbFull).replace(/\\/g, '/');

    const pyExpr = [
      'import bpy, sys',
      `out_path = r"""${outGlbFull}"""`,
      'bpy.ops.export_scene.gltf(filepath=out_path, export_format="GLB", export_apply=True)',
      'print("EXPORT_GLB_OK:", out_path)',
    ].join('; ');

    const log = await new Promise<string>((resolve, reject) => {
      const child = spawn(blenderExe, ['--background', fullBlend, '--python-expr', pyExpr], {
        windowsHide: true,
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => {
        stdout += String(d);
      });
      child.stderr.on('data', (d) => {
        stderr += String(d);
      });
      child.on('error', (err) => reject(err));
      child.on('close', (code) => {
        if (code === 0 && fs.existsSync(outGlbFull)) {
          resolve((stdout + '\n' + stderr).slice(-1500));
        } else {
          reject(new Error(`Blender 导出失败 (code=${code}): ${(stderr || stdout).slice(-600)}`));
        }
      });
    });

    const updated = this.updateAsset(assetId, { preview3dFile: outGlbRel });
    return { asset: updated, previewRelPath: outGlbRel, log };
  }

  openLocal(target: {
    assetId?: string;
    relPath?: string;
    mode: 'folder' | 'default' | 'blender' | 'godot' | 'vault';
  }): { ok: boolean; targetPath: string } {
    const settings = this.store.getSettings();
    let targetPath = this.getVaultDir();

    if (target.mode !== 'vault' && target.assetId) {
      const item = this.getById(target.assetId);
      if (!item) throw new Error(`找不到素材: ${target.assetId}`);
      if (target.relPath) {
        targetPath = this.resolveAssetFilePath(target.assetId, target.relPath);
      } else if (item.isLooseFile) {
        targetPath = this.resolveAssetFilePath(target.assetId, item.primaryFile);
      } else {
        targetPath = item.folderPath;
      }
    }

    if (target.mode === 'folder' || target.mode === 'vault') {
      const isFile = fs.existsSync(targetPath) && fs.statSync(targetPath).isFile();
      const args = isFile ? ['/select,', targetPath] : [targetPath];
      spawn('explorer.exe', args, { detached: true, stdio: 'ignore' }).unref();
      return { ok: true, targetPath };
    }

    if (target.mode === 'blender') {
      const exe = settings.blenderPath || 'D:\\Blender\\blender.exe';
      if (!fs.existsSync(exe)) throw new Error(`未找到 Blender: ${exe}`);
      spawn(exe, [targetPath], { detached: true, stdio: 'ignore' }).unref();
      return { ok: true, targetPath };
    }

    if (target.mode === 'godot') {
      const exe = settings.godotPath;
      if (!exe || !fs.existsSync(exe)) throw new Error(`未找到 Godot: ${exe || '未配置'}`);
      const isDir = fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory();
      const args = isDir ? ['--path', targetPath, '--editor'] : [targetPath];
      spawn(exe, args, { detached: true, stdio: 'ignore' }).unref();
      return { ok: true, targetPath };
    }

    // Default system opener on Windows
    spawn('cmd.exe', ['/c', 'start', '""', targetPath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
    return { ok: true, targetPath };
  }

  async pickNativeDialog(kind: 'files' | 'folder'): Promise<string[]> {
    const script =
      kind === 'folder'
        ? [
            'Add-Type -AssemblyName System.Windows.Forms',
            '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
            '$dlg.Description = "选择要导入游戏素材库的文件夹"',
            '$dlg.UseDescriptionForTitle = $true',
            'if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }',
          ].join('; ')
        : [
            'Add-Type -AssemblyName System.Windows.Forms',
            '$dlg = New-Object System.Windows.Forms.OpenFileDialog',
            '$dlg.Title = "选择要导入游戏素材库的文件"',
            '$dlg.Multiselect = $true',
            '$dlg.Filter = "所有文件 (*.*)|*.*"',
            'if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $dlg.FileNames | ForEach-Object { Write-Output $_ } }',
          ].join('; ');

    return await new Promise<string[]>((resolve) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', script], {
        windowsHide: true,
      });
      let stdout = '';
      child.stdout.on('data', (d) => {
        stdout += String(d);
      });
      child.on('close', () => {
        const lines = stdout
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        resolve(lines);
      });
      child.on('error', () => resolve([]));
    });
  }
}
