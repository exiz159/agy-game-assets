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
  AssetSpec,
  FileKind,
  FileRole,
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
const SHADER_AND_ENGINE_EXTS = new Set([
  '.gdshader',
  '.glsl',
  '.frag',
  '.vert',
  '.shader',
  '.tscn',
  '.tres',
  '.aseprite',
  '.ase',
]);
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

const ENGINE_TEX_RE =
  /(^|[/_-])(mask|masks|normal|nrm|roughness|metallic|orm|ao|bump|height|specular|emissive|alpha|depth|eye_closed|rig_data)([_.-]|$)/i;
const COVER_OR_STATIC_RE = /(preview|cover|thumb|封面|showcase|keyframe|cutout)/i;
const SHEET_HINT_RE = /(sheet|strip|frames|spritesheet|spin|impact|fire|recoil|reload|walk|run|attack|idle|序列)/i;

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

export function classifyFileRole(
  relPath: string,
  kind: FileKind,
  ext: string,
  overrides?: Record<string, FileRole>,
): FileRole {
  if (overrides && overrides[relPath]) return overrides[relPath];
  const norm = relPath.replace(/\\/g, '/').toLowerCase();
  const base = path.basename(norm);

  if (norm.startsWith('scripts/') || norm.startsWith('src/') || norm.startsWith('runtime/')) {
    return 'source';
  }
  if (base === 'rig.json' || base === 'pack.json' || base.endsWith('.model3.json')) {
    return 'engine';
  }
  if (SHADER_AND_ENGINE_EXTS.has(ext) || kind === 'blend' || kind === 'live2d') {
    return 'engine';
  }
  if (kind === 'code') {
    return 'source';
  }
  if (
    kind === 'image' &&
    (ENGINE_TEX_RE.test(norm) ||
      norm.startsWith('masks/') ||
      norm.startsWith('textures/masks/') ||
      norm.startsWith('parts/') ||
      norm.startsWith('live2d/'))
  ) {
    return 'engine';
  }
  if (norm.startsWith('shaders/') || base.endsWith('.import')) {
    return 'engine';
  }
  return 'showcase';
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

export function defaultSpriteConfig(partial?: Partial<SpriteConfig>, defaultPixelated = true): SpriteConfig {
  return {
    enabled: Boolean(partial?.enabled),
    cols: Math.max(1, Math.min(64, Number(partial?.cols) || 4)),
    rows: Math.max(1, Math.min(64, Number(partial?.rows) || 1)),
    frameCount: Math.max(0, Number(partial?.frameCount) || 0),
    fps: Math.max(1, Math.min(60, Number(partial?.fps) || 8)),
    scale: Math.max(1, Math.min(12, Number(partial?.scale) || 4)),
    pixelated: partial?.pixelated !== undefined ? Boolean(partial.pixelated) : defaultPixelated,
    frameFiles: Array.isArray(partial?.frameFiles) ? partial.frameFiles : undefined,
  };
}

function cleanSpec(spec?: AssetSpec): AssetSpec {
  if (!spec || typeof spec !== 'object') return {};
  const out: AssetSpec = {};
  if (spec.baseSize?.trim()) out.baseSize = spec.baseSize.trim();
  if (spec.perspective?.trim()) out.perspective = spec.perspective.trim();
  if (spec.facing?.trim()) out.facing = spec.facing.trim();
  if (spec.outline?.trim()) out.outline = spec.outline.trim();
  if (spec.anchors?.trim()) out.anchors = spec.anchors.trim();
  if (spec.engineTarget?.trim()) out.engineTarget = spec.engineTarget.trim();
  return out;
}

function collectFilesRecursive(
  rootDir: string,
  fileRolesOverride?: Record<string, FileRole>,
  maxFiles = 200,
): { files: AssetFileInfo[]; comfyPromptDetected: string; detectedComfy: boolean } {
  const out: AssetFileInfo[] = [];
  let comfyPromptDetected = '';
  let detectedComfy = false;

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
        const ext = path.extname(ent.name).toLowerCase();
        const kind = classifyFileKind(ent.name);
        const role = classifyFileRole(relPath, kind, ext, fileRolesOverride);

        let width: number | undefined;
        let height: number | undefined;
        if (ext === '.png') {
          const info = inspectPngFile(full);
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
  }

  walk(rootDir);
  out.sort((a, b) => a.relPath.localeCompare(b.relPath, 'zh-CN'));
  return { files: out, comfyPromptDetected, detectedComfy };
}

function pickBestPreviewImage(pool: AssetFileInfo[]): string {
  const images = pool.filter((f) => f.kind === 'image');
  if (images.length === 0) return '';

  const explicitCover = images.find((f) => /(^|[_-])(preview|cover|thumb|封面|showcase)([_.-]|$)/i.test(f.name));
  if (explicitCover) return explicitCover.relPath;

  const gif = images.find((f) => f.ext === '.gif');
  if (gif) return gif.relPath;

  // Score candidate images so well-proportioned readable images win over ultra-wide strips or 16x16 raw icons
  const scored = images.map((f) => {
    let score = 0;
    const w = f.width || 0;
    const h = f.height || 0;
    if (w > 0 && h > 0) {
      const ratio = w / h;
      const maxDim = Math.max(w, h);
      if (ratio >= 0.35 && ratio <= 3.0) score += 30;
      else if (ratio > 4.0 || ratio < 0.25) score -= 25;
      if (maxDim >= 192) score += 20;
      else if (maxDim >= 64) score += 8;
      else score -= 12;
    }
    if (SHEET_HINT_RE.test(f.name)) score -= 10;
    return { f, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.f.relPath || images[0].relPath;
}

function pickBestFiles(
  files: AssetFileInfo[],
  meta: AssetMetaDisk,
): {
  primaryFile: string;
  previewFile: string;
  preview3dFile: string;
} {
  const relSet = new Set(files.map((f) => f.relPath));
  const showcaseFiles = files.filter((f) => f.role === 'showcase');
  const pool = showcaseFiles.length > 0 ? showcaseFiles : files;

  const preview3dFile =
    (meta.preview3dFile && relSet.has(meta.preview3dFile) && meta.preview3dFile) ||
    files.find((f) => f.kind === 'model3d' && /_preview\.glb$/i.test(f.name))?.relPath ||
    files.find((f) => f.kind === 'model3d')?.relPath ||
    '';

  const previewFile =
    (meta.previewFile && relSet.has(meta.previewFile) && meta.previewFile) ||
    pool.find((f) => f.kind === 'video')?.relPath ||
    pickBestPreviewImage(pool) ||
    pickBestPreviewImage(files) ||
    '';

  const primaryFile =
    (meta.primaryFile && relSet.has(meta.primaryFile) && meta.primaryFile) ||
    pool.find((f) => f.kind === 'html')?.relPath ||
    preview3dFile ||
    files.find((f) => f.kind === 'blend')?.relPath ||
    files.find((f) => f.kind === 'live2d')?.relPath ||
    pool.find((f) => f.kind === 'video')?.relPath ||
    pool.find((f) => f.kind === 'audio')?.relPath ||
    previewFile ||
    files.find((f) => f.kind === 'code')?.relPath ||
    files[0]?.relPath ||
    '';

  return { primaryFile, previewFile, preview3dFile };
}

function buildPerFileSpriteMap(
  files: AssetFileInfo[],
  category: AssetCategory,
  legacySprite: SpriteConfig,
  rawMap?: Record<string, Partial<SpriteConfig>>,
): Record<string, SpriteConfig> {
  const out: Record<string, SpriteConfig> = {};
  const isPixelLike = category === 'pixel' || category === 'vfx';

  for (const f of files) {
    if (f.kind !== 'image') continue;
    // Only default to nearest-neighbor pixelated rendering for pixel/vfx or tiny <=128px sprites,
    // NEVER crush HD 2D illustrations or Live2D portraits with jagged pixelated downsampling!
    const fileDefaultPixelated =
      isPixelLike || Boolean(f.width && f.height && Math.max(f.width, f.height) <= 128);

    // 1. Explicit per-file configuration always wins
    if (rawMap && rawMap[f.relPath]) {
      out[f.relPath] = defaultSpriteConfig(rawMap[f.relPath], fileDefaultPixelated);
      continue;
    }

    // 2. Never auto-slice GIFs, cover/preview images, or engine masks
    if (f.ext === '.gif' || f.role !== 'showcase' || COVER_OR_STATIC_RE.test(f.name)) {
      out[f.relPath] = defaultSpriteConfig(
        {
          ...legacySprite,
          enabled: false,
          pixelated: fileDefaultPixelated,
          frameFiles: undefined,
        },
        fileDefaultPixelated,
      );
      continue;
    }

    // 3. Explicit frame-count tag in filename (e.g. spritesheet_10f_96x96.png)
    const explicitFrames = /(?:^|[_-])(\d{1,2})f(?:[_.-]|$)/i.exec(f.name);
    if (explicitFrames) {
      const cols = Math.max(2, Math.min(64, parseInt(explicitFrames[1], 10)));
      out[f.relPath] = defaultSpriteConfig({
        enabled: true,
        cols,
        rows: 1,
        frameCount: cols,
        fps: legacySprite.fps || 12,
        scale: legacySprite.scale || 4,
        pixelated: legacySprite.pixelated ?? isPixelLike,
      });
      continue;
    }

    // 4. Inherit legacy sprite config ONLY if the file actually looks like a sheet and divides evenly
    if (legacySprite.enabled && SHEET_HINT_RE.test(f.name)) {
      const cols = legacySprite.cols || 4;
      const dividesCleanly = !f.width || f.width % cols === 0;
      if (dividesCleanly && (!f.width || !f.height || f.width >= f.height * 2)) {
        out[f.relPath] = defaultSpriteConfig({ ...legacySprite, enabled: true });
        continue;
      }
    }

    // 5. Auto-detect square-frame horizontal strips (e.g. 128x32 -> 4x1, 64x16 -> 4x1)
    if (
      isPixelLike &&
      SHEET_HINT_RE.test(f.name) &&
      f.width &&
      f.height &&
      f.height <= 128 &&
      f.width >= f.height * 2 &&
      f.width % f.height === 0
    ) {
      const ratio = f.width / f.height;
      if (ratio >= 2 && ratio <= 16) {
        out[f.relPath] = defaultSpriteConfig({
          enabled: true,
          cols: ratio,
          rows: 1,
          frameCount: ratio,
          fps: legacySprite.fps || 12,
          scale: legacySprite.scale || 4,
          pixelated: true,
        });
        continue;
      }
    }

    // 6. Default: clean static image (zero accidental slicing or jagged pixelation!)
    out[f.relPath] = defaultSpriteConfig(
      {
        ...legacySprite,
        enabled: false,
        pixelated: fileDefaultPixelated,
        frameFiles: undefined,
      },
      fileDefaultPixelated,
    );
  }

  return out;
}

function inferDefaults(
  folderName: string,
  files: AssetFileInfo[],
  existingMeta: AssetMetaDisk,
  comfyPromptDetected: string,
  detectedComfy: boolean,
): {
  category: AssetCategory;
  sourceTool: string;
  comfyPrompt: string;
  sprite: SpriteConfig;
  spriteMap: Record<string, SpriteConfig>;
  collections: string[];
  usageTags: string[];
  styleTags: string[];
} {
  const lowerAll = `${folderName} ${files.map((f) => f.relPath).join(' ')}`.toLowerCase();
  const hasKind = (k: FileKind) => files.some((f) => f.kind === k);

  const comfyPrompt = existingMeta.comfyPrompt || comfyPromptDetected || '';
  const firstPng = files.find((f) => f.ext === '.png' && f.width && f.height);
  const pngDims = firstPng && firstPng.width && firstPng.height ? { width: firstPng.width, height: firstPng.height } : null;

  let category: AssetCategory = existingMeta.category || 'other';
  const looksBananaLive2d =
    files.some((f) => f.name.toLowerCase() === 'rig.json') &&
    files.some((f) => f.relPath.toLowerCase().startsWith('parts/'));
  if (!existingMeta.category) {
    if (hasKind('live2d') || looksBananaLive2d || /live2d|spine|skeleton2d/i.test(lowerAll)) {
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
        (pngDims !== null &&
          !detectedComfy &&
          Math.min(pngDims.width, pngDims.height) <= 256 &&
          Math.max(pngDims.width, pngDims.height) <= 1024);
      category = looksPixel ? 'pixel' : 'image2d';
    } else if (hasKind('video')) {
      category = /vfx|effect|特效/i.test(lowerAll) ? 'vfx' : 'image2d';
    }
  }

  let sourceTool = existingMeta.sourceTool || '';
  if (!sourceTool) {
    if (detectedComfy) sourceTool = 'ComfyUI';
    else if (hasKind('blend')) sourceTool = 'Blender';
    else if (hasKind('live2d') || looksBananaLive2d) sourceTool = 'Live2D';
    else if (files.some((f) => f.ext === '.aseprite' || f.ext === '.ase')) sourceTool = 'Aseprite';
    else if (files.some((f) => ['.gd', '.tscn', '.tres', '.gdshader'].includes(f.ext))) sourceTool = 'Godot';
    else if (hasKind('html') || hasKind('code')) sourceTool = '程序代码';
  }

  const isPixelLike = category === 'pixel' || category === 'vfx';
  const sprite = defaultSpriteConfig(existingMeta.sprite, isPixelLike);
  const spriteMap = buildPerFileSpriteMap(files, category, sprite, existingMeta.spriteMap);

  const collections = Array.isArray(existingMeta.collections)
    ? Array.from(new Set(existingMeta.collections.map((c) => c.trim()).filter(Boolean)))
    : [];
  const usageTags = Array.isArray(existingMeta.usageTags) ? [...existingMeta.usageTags] : [];
  const styleTags = Array.isArray(existingMeta.styleTags) ? [...existingMeta.styleTags] : [];

  return { category, sourceTool, comfyPrompt, sprite, spriteMap, collections, usageTags, styleTags };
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

        const { files, comfyPromptDetected, detectedComfy } = collectFilesRecursive(fullPath, meta.fileRoles);
        if (files.length === 0 && !hasMetaFile) continue;

        let stat: fs.Stats | null = null;
        try {
          stat = fs.statSync(fullPath);
        } catch {
          stat = null;
        }

        const inferred = inferDefaults(ent.name, files, meta, comfyPromptDetected, detectedComfy);
        const picked = pickBestFiles(files, meta);
        const totalSize = files.reduce((acc, f) => acc + f.size, 0);

        items.push({
          id: ent.name,
          name: meta.name?.trim() || ent.name,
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
          spec: cleanSpec(meta.spec),
          sourceProjectPath: (meta.sourceProjectPath || '').trim(),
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
        const ext = path.extname(ent.name).toLowerCase();
        const kind = classifyFileKind(ent.name);
        let width: number | undefined;
        let height: number | undefined;
        let comfyPromptDetected = '';
        let detectedComfy = false;
        if (ext === '.png') {
          const info = inspectPngFile(fullPath);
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
          name: ent.name,
          relPath: ent.name,
          ext,
          size: stat?.size || 0,
          kind,
          role: classifyFileRole(ent.name, kind, ext, meta.fileRoles),
          ...(width ? { width } : {}),
          ...(height ? { height } : {}),
        };
        const files = [fileInfo];
        const stem = path.basename(ent.name, path.extname(ent.name));
        const inferred = inferDefaults(stem, files, meta, comfyPromptDetected, detectedComfy);
        const picked = pickBestFiles(files, meta);

        items.push({
          id: `__file__/${ent.name}`,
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
          spec: cleanSpec(meta.spec),
          sourceProjectPath: (meta.sourceProjectPath || '').trim(),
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

  search(params: {
    query?: string;
    category?: string;
    collection?: string;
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
      if (params.collection && !item.collections.includes(params.collection)) return false;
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
          item.sourceProjectPath,
          item.spec.baseSize || '',
          item.spec.perspective || '',
          item.spec.facing || '',
          item.spec.engineTarget || '',
          ...item.collections,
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
    const mergedFileRoles: Record<string, FileRole> | undefined =
      patch.fileRoles !== undefined
        ? { ...(existing.fileRoles || {}), ...patch.fileRoles }
        : existing.fileRoles;

    const next: AssetMetaDisk = {
      name: patch.name !== undefined ? patch.name.trim() || item.name : existing.name || item.name,
      category: patch.category !== undefined ? patch.category : existing.category || item.category,
      collections:
        patch.collections !== undefined
          ? Array.from(new Set(patch.collections.map((c) => c.trim()).filter(Boolean)))
          : existing.collections || item.collections,
      usageTags: patch.usageTags !== undefined ? patch.usageTags : existing.usageTags || item.usageTags,
      styleTags: patch.styleTags !== undefined ? patch.styleTags : existing.styleTags || item.styleTags,
      genreTags: patch.genreTags !== undefined ? patch.genreTags : existing.genreTags || item.genreTags,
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
      spec: patch.spec !== undefined ? cleanSpec(patch.spec) : existing.spec || item.spec,
      sourceProjectPath:
        patch.sourceProjectPath !== undefined
          ? patch.sourceProjectPath.trim()
          : existing.sourceProjectPath ?? item.sourceProjectPath,
      comfyPrompt: patch.comfyPrompt !== undefined ? patch.comfyPrompt : existing.comfyPrompt ?? item.comfyPrompt,
      createdAt: existing.createdAt || item.createdAt || now,
      updatedAt: now,
    };

    this.writeMetaDisk(metaPath, next);
    if (next.collections && next.collections.length > 0) {
      for (const c of next.collections) this.store.addCustomTag('collections', c);
    }
    const refreshed = this.scan().find((a) => a.id === id);
    if (!refreshed) throw new Error('更新后未能重新读取素材');
    return refreshed;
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
    // Store per-file config cleanly and ensure legacy global sprite.enabled doesn't hijack other files
    return this.updateAsset(id, {
      sprite: { ...item.sprite, enabled: false },
      spriteMap: { [relPath]: nextFileCfg },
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
    },
  ): number {
    let count = 0;
    const addCol = patch.addCollection?.trim();
    const remCol = patch.removeCollection?.trim();
    const moveFrom = patch.moveFromCollection?.trim();
    const moveTo = patch.moveToCollection?.trim();
    const addUsage = patch.addUsageTag?.trim();
    const addStyle = patch.addStyleTag?.trim();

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
      if (Object.keys(nextPatch).length > 0) {
        this.updateAsset(id, nextPatch);
        count += 1;
      }
    }
    return count;
  }

  diagnosePreviewHealth(item: AssetItem): string[] {
    const hints: string[] = [];
    const showcaseImgs = item.files.filter((f) => f.role === 'showcase' && f.kind === 'image');

    if (
      showcaseImgs.length > 0 &&
      showcaseImgs.every((f) => f.width && f.height && Math.max(f.width, f.height) <= 64) &&
      item.category !== 'pixel' &&
      item.category !== 'ui'
    ) {
      hints.push('检测到所有预览图尺寸均 ≤ 64px，但大类非 pixel/ui；建议设为 pixel 或确认像素锐利模式以获得清晰放大预览。');
    }

    const unconfiguredStrips = showcaseImgs.filter(
      (f) =>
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

    const htmlFile = item.files.find((f) => f.role === 'showcase' && f.kind === 'html');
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
  }): {
    exportedDir: string;
    copiedFiles: string[];
    skippedFiles: string[];
    isGodotProject: boolean;
  } {
    const item = this.getById(params.assetId);
    if (!item) throw new Error(`找不到素材: ${params.assetId}`);
    const cleanTarget = params.targetDir.trim();
    if (!cleanTarget) throw new Error('请指定目标游戏工程目录');

    const resolvedTarget = path.resolve(cleanTarget);
    const isGodotProject = fs.existsSync(path.join(resolvedTarget, 'project.godot'));
    const slug = sanitizeSlug(params.subfolderName?.trim() || item.id.replace(/^__file__\//, ''));
    const exportedDir = isGodotProject
      ? path.join(resolvedTarget, 'assets', slug)
      : path.join(resolvedTarget, slug);

    fs.mkdirSync(exportedDir, { recursive: true });

    const copiedFiles: string[] = [];
    const skippedFiles: string[] = [];

    for (const f of item.files) {
      const isPreviewShell =
        f.kind === 'html' ||
        f.role === 'source' ||
        (!params.includePreview &&
          f.kind === 'image' &&
          /(^|[_-])(preview|cover|thumb|showcase|keyframe)([_.-]|$)/i.test(f.name) &&
          item.files.some((o) => o.kind === 'image' && o.relPath !== f.relPath && o.role === 'showcase'));

      if (isPreviewShell && !params.includePreview) {
        skippedFiles.push(f.relPath);
        continue;
      }

      const src = this.resolveAssetFilePath(item.id, f.relPath);
      const dst = this.safeJoinInside(exportedDir, f.relPath);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      copiedFiles.push(f.relPath);
    }

    // Fallback: if everything got filtered (e.g. standalone HTML/code asset), copy all non-meta files
    if (copiedFiles.length === 0) {
      skippedFiles.length = 0;
      for (const f of item.files) {
        const src = this.resolveAssetFilePath(item.id, f.relPath);
        const dst = this.safeJoinInside(exportedDir, f.relPath);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
        copiedFiles.push(f.relPath);
      }
    }

    return { exportedDir, copiedFiles, skippedFiles, isGodotProject };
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

    return this.finalizeImportedFolder(slug, targetDir, params.name?.trim() || inferredName, params.meta);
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

    return this.finalizeImportedFolder(slug, targetDir, params.name?.trim() || inferredName, params.meta);
  }

  private finalizeImportedFolder(
    slug: string,
    targetDir: string,
    displayName: string,
    metaPatch?: Partial<AssetMetaDisk>,
  ): AssetItem {
    const now = new Date().toISOString();
    const { files, comfyPromptDetected, detectedComfy } = collectFilesRecursive(targetDir, metaPatch?.fileRoles);
    const inferred = inferDefaults(slug, files, metaPatch || {}, comfyPromptDetected, detectedComfy);
    const picked = pickBestFiles(files, metaPatch || {});

    const meta: AssetMetaDisk = {
      name: displayName,
      category: metaPatch?.category || inferred.category,
      collections: metaPatch?.collections || inferred.collections,
      usageTags: metaPatch?.usageTags || inferred.usageTags,
      styleTags: metaPatch?.styleTags || inferred.styleTags,
      genreTags: metaPatch?.genreTags || [],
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
      ...(metaPatch?.spec && Object.keys(cleanSpec(metaPatch.spec)).length > 0 ? { spec: cleanSpec(metaPatch.spec) } : {}),
      ...(metaPatch?.sourceProjectPath ? { sourceProjectPath: metaPatch.sourceProjectPath.trim() } : {}),
      comfyPrompt: metaPatch?.comfyPrompt || inferred.comfyPrompt,
      createdAt: now,
      updatedAt: now,
    };

    this.writeMetaDisk(path.join(targetDir, META_FILENAME), meta);
    if (meta.collections && meta.collections.length > 0) {
      for (const c of meta.collections) this.store.addCustomTag('collections', c);
    }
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
    mode: 'folder' | 'default' | 'blender' | 'godot' | 'vault' | 'source_project';
  }): { ok: boolean; targetPath: string } {
    const settings = this.store.getSettings();
    let targetPath = this.getVaultDir();

    if (target.mode === 'source_project' && target.assetId) {
      const item = this.getById(target.assetId);
      if (!item || !item.sourceProjectPath) throw new Error('该素材未设置关联源工程路径');
      if (!fs.existsSync(item.sourceProjectPath)) throw new Error(`源工程目录不存在: ${item.sourceProjectPath}`);
      targetPath = item.sourceProjectPath;
      spawn('explorer.exe', [targetPath], { detached: true, stdio: 'ignore' }).unref();
      return { ok: true, targetPath };
    }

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

    spawn('cmd.exe', ['/c', 'start', '""', targetPath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
    return { ok: true, targetPath };
  }

  async pickNativeDialog(kind: 'files' | 'folder', title?: string): Promise<string[]> {
    const folderDesc = (title || '选择要导入游戏素材库的文件夹').replace(/"/g, '');
    const fileTitle = (title || '选择要导入游戏素材库的文件').replace(/"/g, '');
    const script =
      kind === 'folder'
        ? [
            'Add-Type -AssemblyName System.Windows.Forms',
            '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
            `$dlg.Description = "${folderDesc}"`,
            '$dlg.UseDescriptionForTitle = $true',
            'if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.SelectedPath }',
          ].join('; ')
        : [
            'Add-Type -AssemblyName System.Windows.Forms',
            '$dlg = New-Object System.Windows.Forms.OpenFileDialog',
            `$dlg.Title = "${fileTitle}"`,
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
