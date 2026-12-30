import path from 'node:path';
import { cleanRelKey } from '../shared/semanticLabels.js';
import type {
  AssetCategory,
  AssetFileInfo,
  AssetMetaDisk,
  AssetSpec,
  DiskFileRole,
  FileKind,
  FileRole,
  SpriteConfig,
} from '../shared/types.js';
import { isPrimaryStageRole } from '../shared/taxonomy.js';

export const IGNORED_DIRS = new Set([
  '_trash',
  '_versions',
  '.git',
  'node_modules',
  '.godot',
  '__pycache__',
  '.vscode',
]);

/**
 * Parses explicit pixel/frame dimensions like "112x44", "64×32", or "112x44px" from `spec.baseSize`.
 */
export function parseSpecBaseSize(baseSize?: string): { width: number; height: number } | null {
  if (!baseSize?.trim()) return null;
  const m = /(\d{2,4})\s*[x×X*]\s*(\d{2,4})/.exec(baseSize);
  if (!m) return null;
  const width = parseInt(m[1], 10);
  const height = parseInt(m[2], 10);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return { width, height };
}

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov']);
const MODEL3D_EXTS = new Set(['.glb', '.gltf', '.obj', '.stl']);
const BLEND_EXTS = new Set(['.blend']);
const AUDIO_EXTS = new Set(['.wav', '.mp3', '.ogg', '.flac', '.m4a']);
const HTML_EXTS = new Set(['.html', '.htm']);
const LIVE2D_EXTS = new Set(['.moc3', '.moc', '.cmo3']);
const AUTHORING_SOURCE_EXTS = new Set(['.blend', '.aseprite', '.ase', '.psd', '.kra']);
const SHADER_AND_ENGINE_EXTS = new Set([
  '.gdshader',
  '.glsl',
  '.frag',
  '.vert',
  '.shader',
  '.import',
]);
const DELIVERABLE_SCENE_EXTS = new Set(['.tscn', '.tres']);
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
  '.mjs',
  '.jsx',
  '.css',
  '.json',
  '.md',
  '.txt',
  '.py',
  '.cs',
]);

const ENGINE_TEX_RE =
  /(^|[/_-])(mask|masks|normal|nrm|roughness|metallic|orm|ao|bump|height|specular|emissive|alpha|depth|eye_closed|rig_data|albedo|basecolor|diffuse)([_.-]|$)/i;
const EXPLICIT_PREVIEW_IMAGE_RE =
  /(^|[/_-])(preview|cover|thumb|thumbnail|封面|showcase|keyframe|compare|diorama|poster|turntable|contact_sheet)([_.-]|$)/i;
const MODEL3D_RENDER_POSTER_RE =
  /(^|[/_-])(preview|cover|thumb|showcase|keyframe|hero|compare|diorama|poster|turntable|strip|3q)([_.-]|$)/i;
const COVER_OR_STATIC_RE = /(preview|cover|thumb|封面|showcase|keyframe|cutout|hero|compare|diorama)/i;
const SHEET_HINT_RE = /(sheet|strip|frames|spritesheet|spin|impact|fire|recoil|reload|walk|run|attack|idle|序列)/i;
const SHOWCASE_MODEL_RE = /(showcase|diorama|_preview)/i;
const GENERIC_SLUG_STEM_RE =
  /^(preview|cover|thumb|showcase|index|main|app|demo|test|rig|pack|asset|readme|license|avatar|spritesheet.*|sheet.*|frames.*)$/i;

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

export function normalizeDiskRoleOverride(
  rawRole: DiskFileRole | undefined,
  kind: FileKind,
): FileRole | undefined {
  if (!rawRole) return undefined;
  if (rawRole === 'showcase') {
    return kind === 'html' ? 'preview' : 'deliverable';
  }
  return rawRole;
}

function lookupRoleOverride(
  relPath: string,
  kind: FileKind,
  overrides?: Record<string, DiskFileRole>,
): FileRole | undefined {
  if (!overrides) return undefined;
  if (overrides[relPath]) return normalizeDiskRoleOverride(overrides[relPath], kind);
  const baseName = path.posix.basename(relPath.replace(/\\/g, '/'));
  for (const [rawK, val] of Object.entries(overrides)) {
    const k = cleanRelKey(rawK);
    if (k.toLowerCase() === relPath.toLowerCase() || k.toLowerCase() === baseName.toLowerCase()) {
      return normalizeDiskRoleOverride(val, kind);
    }
  }
  return undefined;
}

export function normalizeOverrideMap(
  files: AssetFileInfo[],
  raw?: Record<string, DiskFileRole>,
): Record<string, FileRole> | undefined {
  if (!raw) return undefined;
  const out: Record<string, FileRole> = {};
  for (const f of files) {
    const matched = lookupRoleOverride(f.relPath, f.kind, raw);
    if (matched) out[f.relPath] = matched;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function classifyInitialFileRole(
  relPath: string,
  kind: FileKind,
  ext: string,
  overrides?: Record<string, DiskFileRole>,
): FileRole {
  const explicit = lookupRoleOverride(relPath, kind, overrides);
  if (explicit) return explicit;

  const norm = relPath.replace(/\\/g, '/').toLowerCase();
  const base = path.basename(norm);

  if (kind === 'html') return 'preview';
  if (kind === 'blend' || AUTHORING_SOURCE_EXTS.has(ext)) return 'source';
  if (base === 'license' || base.startsWith('license.') || base === 'readme.md') return 'source';

  // Standard v2.0 package buckets: main/ engine/ gallery/ source/
  if (norm.startsWith('source/') || norm.startsWith('scripts/') || norm.startsWith('src/')) {
    return 'source';
  }
  if (norm.startsWith('gallery/')) {
    return 'preview';
  }
  if (norm.startsWith('engine/')) {
    return 'engine';
  }
  if (norm.startsWith('main/')) {
    return 'deliverable';
  }

  // WebGL/Live2D runtime modules in runtime/ are runtime dependencies, not build scripts
  if (norm.startsWith('runtime/') && (ext === '.mjs' || ext === '.js' || ext === '.wasm')) {
    return 'engine';
  }

  if (base === 'rig.json' || base === 'pack.json' || base.endsWith('.model3.json')) {
    return 'engine';
  }
  if (DELIVERABLE_SCENE_EXTS.has(ext)) {
    return 'deliverable';
  }
  if (SHADER_AND_ENGINE_EXTS.has(ext) || kind === 'live2d' || ext === '.gd') {
    return 'engine';
  }
  if (norm.startsWith('shaders/')) {
    return 'engine';
  }
  if (kind === 'code') {
    return 'source';
  }

  if (kind === 'image') {
    if (
      ENGINE_TEX_RE.test(norm) ||
      norm.startsWith('masks/') ||
      norm.startsWith('textures/') ||
      norm.startsWith('materials/') ||
      norm.startsWith('parts/') ||
      norm.startsWith('live2d/')
    ) {
      return 'engine';
    }
    if (EXPLICIT_PREVIEW_IMAGE_RE.test(norm)) {
      return 'preview';
    }
  }

  return 'deliverable';
}

/**
 * Context-aware second pass across sibling files in an asset directory:
 * - 3D model packs: Cycles render sheets/posters and multi-item *_showcase.glb demote to 'preview'
 * - Live2D packs: root avatar.png / preview.png demote to 'preview' while parts/ + rig.json + runtime/ stay 'engine'
 * - Pixel/2D packs: exact integer-multiple (>=3x) upscaled static cover PNGs demote to 'preview'
 * - Guarantees an asset never loses all exportable files unless explicitly overridden
 */
export function refineAssetFileRoles(
  files: AssetFileInfo[],
  overrides?: Record<string, DiskFileRole>,
): void {
  const isLocked = (f: AssetFileInfo) => Boolean(lookupRoleOverride(f.relPath, f.kind, overrides));

  const modelFiles = files.filter((f) => f.kind === 'model3d');
  const hasGlbOrStl = modelFiles.some((f) => f.ext === '.glb' || f.ext === '.stl');
  const looksBananaLive2d =
    files.some((f) => f.name.toLowerCase() === 'rig.json') &&
    files.some((f) => f.relPath.toLowerCase().startsWith('parts/'));

  // 1. Multi-GLB pack: combined diorama/preview GLBs (e.g. *_showcase_3d.glb or *_preview.glb) are previews when real GLBs exist
  if (modelFiles.length >= 2) {
    const nonPreviewModels = modelFiles.filter((m) => !/(showcase|_preview\.glb$)/i.test(m.name));
    if (nonPreviewModels.length >= 1) {
      for (const m of modelFiles) {
        if (!isLocked(m) && /(showcase|_preview\.glb$)/i.test(m.name)) {
          m.role = 'preview';
        }
      }
    }
  }

  // 2. 3D model packs: root-level showcase renders/strips are preview posters, not game textures
  if (modelFiles.length > 0) {
    for (const f of files) {
      if (isLocked(f) || f.kind !== 'image' || f.role !== 'deliverable') continue;
      const norm = f.relPath.toLowerCase();
      const inTexSubdir =
        norm.startsWith('textures/') || norm.startsWith('materials/') || norm.startsWith('engine/');
      if (!inTexSubdir && (hasGlbOrStl || MODEL3D_RENDER_POSTER_RE.test(f.name))) {
        f.role = 'preview';
      }
    }
  }

  // 3. Live2D packs: root avatar/preview images are previews
  if (looksBananaLive2d || files.some((f) => f.kind === 'live2d')) {
    for (const f of files) {
      if (isLocked(f) || f.kind !== 'image' || f.role !== 'deliverable') continue;
      const norm = f.relPath.toLowerCase();
      if (!norm.includes('/') && /^(avatar|preview|cover|thumb|showcase)/i.test(f.name)) {
        f.role = 'preview';
      }
    }
  }

  // 4. Demo GIFs / videos alongside real deliverables or shaders are preview captures
  const hasNonMediaDeliverableOrShader = files.some(
    (f) =>
      (f.role === 'deliverable' && f.kind !== 'video' && f.ext !== '.gif') ||
      (f.role === 'engine' && SHADER_AND_ENGINE_EXTS.has(f.ext)),
  );
  if (hasNonMediaDeliverableOrShader) {
    for (const f of files) {
      if (isLocked(f) || f.role !== 'deliverable') continue;
      if (f.ext === '.gif' || f.kind === 'video') {
        f.role = 'preview';
      }
    }
  }

  // 5. Upscaled static cover detection (e.g. 640x320 poster alongside 64x32 base pixel sprite)
  const deliverablePngs = files.filter(
    (f) => f.role === 'deliverable' && f.kind === 'image' && f.width && f.height && !SHEET_HINT_RE.test(f.name),
  );
  if (deliverablePngs.length >= 2) {
    for (const big of deliverablePngs) {
      if (isLocked(big) || !big.width || !big.height) continue;
      const isExactUpscaleOfSmaller = deliverablePngs.some((small) => {
        if (small.relPath === big.relPath || !small.width || !small.height) return false;
        if (Math.max(small.width, small.height) > 256) return false;
        if (big.width! < small.width * 3 || big.height! < small.height * 3) return false;
        return (
          big.width! % small.width === 0 &&
          big.height! % small.height === 0 &&
          big.width! / small.width === big.height! / small.height
        );
      });
      if (isExactUpscaleOfSmaller) {
        big.role = 'preview';
      }
    }
  }

  // 6. Safety floor: if an image/media-only asset has ZERO deliverable/engine files (e.g. single preview.png), promote best visual file
  const hasExportable = files.some((f) => f.role === 'deliverable' || f.role === 'engine');
  if (!hasExportable) {
    const candidate = files.find(
      (f) => !isLocked(f) && f.kind !== 'html' && f.kind !== 'code' && f.kind !== 'blend',
    );
    if (candidate) {
      candidate.role = 'deliverable';
    }
  }
}

export function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '');
  return cleaned.slice(0, 64) || `asset_${Date.now()}`;
}

export function sanitizeCleanExportSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f（）()【】[\]+°、，,·!！?？]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '');
  return cleaned.slice(0, 64) || 'game_asset';
}

const ASCII_SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/i;

/**
 * Infers a clean engine-friendly ASCII slug when folder ID contains CJK/full-width punctuation.
 * Priority: explicit meta.slug -> ASCII folder ID -> descriptive ASCII filename stem -> cleaned folder ID.
 */
export function inferCleanAssetSlug(
  assetId: string,
  files: AssetFileInfo[],
  explicitSlug?: string,
): string {
  if (explicitSlug?.trim()) {
    return sanitizeCleanExportSlug(explicitSlug.trim());
  }
  const cleanId = assetId.replace(/^__file__\//, '');
  const idNoExt = cleanId.includes('.') ? path.basename(cleanId, path.extname(cleanId)) : cleanId;
  if (ASCII_SLUG_RE.test(idNoExt)) {
    return idNoExt.toLowerCase();
  }

  // Try extracting a descriptive ASCII stem from primary deliverable/shader/html filenames
  const candidates = [
    ...files.filter((f) => f.role === 'deliverable'),
    ...files.filter((f) => f.role === 'engine' && !f.relPath.includes('/')),
    ...files.filter((f) => f.kind === 'html'),
    ...files.filter((f) => f.kind === 'blend'),
  ];

  for (const f of candidates) {
    let stem = path.basename(f.name, f.ext);
    stem = stem
      .replace(/_?(preview|showcase|pack|cutout)$/i, '')
      .replace(/_?\d{1,4}x\d{1,4}$/i, '')
      .replace(/_?\d{1,2}f$/i, '')
      .replace(/^_+|_+$/g, '');
    if (stem.length >= 4 && ASCII_SLUG_RE.test(stem) && !GENERIC_SLUG_STEM_RE.test(stem)) {
      return stem.toLowerCase();
    }
  }

  return sanitizeCleanExportSlug(idNoExt);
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

export function cleanSpec(spec?: AssetSpec): AssetSpec {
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

function pickBestPreviewImage(pool: AssetFileInfo[]): string {
  const images = pool.filter((f) => f.kind === 'image');
  if (images.length === 0) return '';

  const explicitCover = images.find((f) => /(^|[_-])(cover|preview|thumb|封面|diorama_hero|hero|showcase)([_.-]|$)/i.test(f.name));
  if (explicitCover) return explicitCover.relPath;

  const gif = images.find((f) => f.ext === '.gif');
  if (gif) return gif.relPath;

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
    if (f.role === 'preview') score += 12;
    if (SHEET_HINT_RE.test(f.name)) score -= 10;
    return { f, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.f.relPath || images[0].relPath;
}

export function pickBestFiles(
  files: AssetFileInfo[],
  meta: AssetMetaDisk,
): {
  primaryFile: string;
  previewFile: string;
  preview3dFile: string;
} {
  const relSet = new Set(files.map((f) => f.relPath));
  const resolveMetaRel = (raw?: string): string => {
    if (!raw) return '';
    const cleaned = cleanRelKey(raw);
    if (relSet.has(cleaned)) return cleaned;
    const byBase = files.filter((f) => f.name.toLowerCase() === path.posix.basename(cleaned).toLowerCase());
    return byBase.length === 1 ? byBase[0].relPath : '';
  };

  const stageFiles = files.filter((f) => isPrimaryStageRole(f.role));
  const pool = stageFiles.length > 0 ? stageFiles : files;

  // Prefer multi-item showcase/diorama GLB for initial human preview stage when available!
  const showcaseModel = files.find((f) => f.kind === 'model3d' && SHOWCASE_MODEL_RE.test(f.name));
  const meta3d = resolveMetaRel(meta.preview3dFile);
  const firstDeliverableModel = files.find((f) => f.kind === 'model3d' && f.role === 'deliverable');

  // Note: If an older import auto-filled meta.preview3dFile with the alphabetical-first deliverable GLB
  // even though a *_showcase_3d.glb exists, prefer the showcase GLB for consistent multi-pack previewing!
  const shouldPreferShowcaseOverAutoFirst =
    Boolean(showcaseModel) &&
    (!meta3d || (firstDeliverableModel && meta3d === firstDeliverableModel.relPath));

  const preview3dFile =
    (shouldPreferShowcaseOverAutoFirst ? showcaseModel?.relPath : meta3d) ||
    showcaseModel?.relPath ||
    firstDeliverableModel?.relPath ||
    files.find((f) => f.kind === 'model3d')?.relPath ||
    '';

  const metaPreview = resolveMetaRel(meta.previewFile);
  const previewFile =
    metaPreview ||
    pool.find((f) => f.kind === 'video')?.relPath ||
    pickBestPreviewImage(pool) ||
    pickBestPreviewImage(files) ||
    '';

  const metaPrimary = resolveMetaRel(meta.primaryFile);
  const primaryFile =
    (shouldPreferShowcaseOverAutoFirst && metaPrimary === firstDeliverableModel?.relPath
      ? showcaseModel?.relPath
      : metaPrimary) ||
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

function lookupRawSpriteEntry(
  file: AssetFileInfo,
  rawMap?: Record<string, Partial<SpriteConfig>>,
): Partial<SpriteConfig> | undefined {
  if (!rawMap) return undefined;
  if (rawMap[file.relPath]) return rawMap[file.relPath];
  for (const [rawK, cfg] of Object.entries(rawMap)) {
    const k = cleanRelKey(rawK);
    if (k.toLowerCase() === file.relPath.toLowerCase() || k.toLowerCase() === file.name.toLowerCase()) {
      return cfg;
    }
  }
  return undefined;
}

export function buildPerFileSpriteMap(
  files: AssetFileInfo[],
  category: AssetCategory,
  legacySprite: SpriteConfig,
  rawMap?: Record<string, Partial<SpriteConfig>>,
  spec?: AssetSpec,
): Record<string, SpriteConfig> {
  const out: Record<string, SpriteConfig> = {};
  const isPixelLike = category === 'pixel' || category === 'vfx';
  const baseDims = parseSpecBaseSize(spec?.baseSize);

  for (const f of files) {
    if (f.kind !== 'image') continue;
    const fileDefaultPixelated =
      isPixelLike || Boolean(f.width && f.height && Math.max(f.width, f.height) <= 128);

    // Prevent 3D Cycles QA contact strips (role === 'preview' in model3d) from ever misbehaving as 2D game spritesheets
    const is3dPreviewPoster =
      category === 'model3d' &&
      (f.role === 'preview' || MODEL3D_RENDER_POSTER_RE.test(f.name));

    const explicitRaw = lookupRawSpriteEntry(f, rawMap);
    if (explicitRaw && !is3dPreviewPoster) {
      out[f.relPath] = defaultSpriteConfig(explicitRaw, fileDefaultPixelated);
      continue;
    }

    const matchesStaticBaseSize = Boolean(
      baseDims &&
        f.width === baseDims.width &&
        f.height === baseDims.height &&
        !/(?:^|[_-])(\d{1,2})f(?:[_.-]|$)/i.test(f.name),
    );

    if (
      f.ext === '.gif' ||
      f.role !== 'deliverable' ||
      is3dPreviewPoster ||
      COVER_OR_STATIC_RE.test(f.name) ||
      matchesStaticBaseSize
    ) {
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

    if (legacySprite.enabled && SHEET_HINT_RE.test(f.name)) {
      const cols = legacySprite.cols || 4;
      const dividesCleanly = !f.width || f.width % cols === 0;
      if (dividesCleanly && (!f.width || !f.height || f.width >= f.height * 2)) {
        out[f.relPath] = defaultSpriteConfig({ ...legacySprite, enabled: true });
        continue;
      }
    }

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

export function inferDefaults(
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
  const spriteMap = buildPerFileSpriteMap(files, category, sprite, existingMeta.spriteMap, existingMeta.spec);

  const collections = Array.isArray(existingMeta.collections)
    ? Array.from(new Set(existingMeta.collections.map((c) => c.trim()).filter(Boolean)))
    : [];
  const usageTags = Array.isArray(existingMeta.usageTags) ? [...existingMeta.usageTags] : [];
  const styleTags = Array.isArray(existingMeta.styleTags) ? [...existingMeta.styleTags] : [];

  return { category, sourceTool, comfyPrompt, sprite, spriteMap, collections, usageTags, styleTags };
}
