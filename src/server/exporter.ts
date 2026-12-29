import fs from 'node:fs';
import path from 'node:path';
import type { AssetFileInfo, AssetItem } from '../shared/types.js';
import { isEngineExportRole } from '../shared/taxonomy.js';
import { IGNORED_DIRS, sanitizeCleanExportSlug } from './classifier.js';

export interface ExportToProjectParams {
  item: AssetItem;
  targetDir: string;
  includePreview?: boolean;
  subfolderName?: string;
  generateGodotTres?: boolean;
  resolveFilePath: (relPath: string) => string;
}

export interface ExportToProjectResult {
  exportedDir: string;
  exportSlug: string;
  copiedFiles: string[];
  generatedFiles: string[];
  skippedFiles: string[];
  warnings: string[];
  isGodotProject: boolean;
}

function safeJoinInside(baseDir: string, relPath: string): string {
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolved = path.resolve(baseDir, cleanRel);
  const normBase = path.resolve(baseDir);
  if (resolved !== normBase && !resolved.startsWith(normBase + path.sep)) {
    throw new Error(`非法文件路径: ${relPath}`);
  }
  return resolved;
}

/**
 * Maps internal standard package buckets (`main/foo.glb`, `engine/shaders/bar.gdshader`, `engine/textures/a.png`)
 * into clean game-engine relative paths (`foo.glb`, `shaders/bar.gdshader`, `textures/a.png`) on export.
 * Note: single-dir `engine/shaders/x.gdshader` or `engine/x.gdshader` unwraps cleanly without polluting root with `main/`.
 */
export function toCleanExportRelPath(vaultRelPath: string): string {
  const norm = vaultRelPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (norm.startsWith('main/')) {
    return norm.slice('main/'.length);
  }
  if (norm.startsWith('engine/')) {
    return norm.slice('engine/'.length);
  }
  if (norm.startsWith('gallery/')) {
    return norm.slice('gallery/'.length);
  }
  return norm;
}

/**
 * Generates a valid Godot 4.x SpriteFrames (.tres) resource from configured per-file spriteMap strips
 * so exported pixel animations can be mounted directly onto AnimatedSprite2D without manual slicing.
 */
function buildGodotSpriteFramesTres(
  item: AssetItem,
  exportSlug: string,
  exportedRelByOrigRel: Map<string, string>,
): string | null {
  const activeSheets: Array<{
    file: AssetFileInfo;
    exportedRel: string;
    animName: string;
    cols: number;
    rows: number;
    frameCount: number;
    fps: number;
  }> = [];

  for (const f of item.files) {
    const exportedRel = exportedRelByOrigRel.get(f.relPath);
    if (!exportedRel || f.kind !== 'image' || !f.width || !f.height) continue;
    const cfg = item.spriteMap?.[f.relPath];
    if (!cfg || !cfg.enabled || (cfg.cols <= 1 && cfg.rows <= 1)) continue;
    const cols = Math.max(1, cfg.cols);
    const rows = Math.max(1, cfg.rows);
    const total = cfg.frameCount > 0 ? Math.min(cfg.frameCount, cols * rows) : cols * rows;
    if (total <= 1) continue;

    let stem = path.basename(f.name, f.ext).toLowerCase();
    stem = stem
      .replace(new RegExp(`^${exportSlug}_?`, 'i'), '')
      .replace(/_?\d{1,4}x\d{1,4}$/i, '')
      .replace(/_?\d{1,2}f$/i, '')
      .replace(/^(spritesheet|sheet|strip)_?/i, '')
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const animName = stem || (activeSheets.length === 0 ? 'default' : `anim_${activeSheets.length + 1}`);

    activeSheets.push({
      file: f,
      exportedRel,
      animName,
      cols,
      rows,
      frameCount: total,
      fps: Math.max(1, cfg.fps || 10),
    });
  }

  if (activeSheets.length === 0) return null;

  const extLines: string[] = [];
  const subLines: string[] = [];
  const animEntries: string[] = [];
  let subCounter = 1;

  activeSheets.forEach((sheet, sIdx) => {
    const extId = `${sIdx + 1}_tex`;
    const resPath = `res://assets/${exportSlug}/${sheet.exportedRel.replace(/\\/g, '/')}`;
    extLines.push(`[ext_resource type="Texture2D" path="${resPath}" id="${extId}"]`);

    const fw = Math.floor(sheet.file.width! / sheet.cols);
    const fh = Math.floor(sheet.file.height! / sheet.rows);
    const frameRefs: string[] = [];

    for (let i = 0; i < sheet.frameCount; i += 1) {
      const col = i % sheet.cols;
      const row = Math.floor(i / sheet.cols);
      const subId = `AtlasTexture_${subCounter++}`;
      subLines.push(
        `[sub_resource type="AtlasTexture" id="${subId}"]`,
        `atlas = ExtResource("${extId}")`,
        `region = Rect2(${col * fw}, ${row * fh}, ${fw}, ${fh})`,
        '',
      );
      frameRefs.push(`{\n"duration": 1.0,\n"texture": SubResource("${subId}")\n}`);
    }

    const isLoop = !/(fire|attack|slash|impact|hit|reload|burst|die|death)/i.test(sheet.animName);
    animEntries.push(
      `{\n"frames": [${frameRefs.join(', ')}],\n"loop": ${isLoop ? 'true' : 'false'},\n"name": &"${sheet.animName}",\n"speed": ${sheet.fps.toFixed(1)}\n}`,
    );
  });

  const loadSteps = 1 + extLines.length + (subCounter - 1);
  return [
    `[gd_resource type="SpriteFrames" load_steps=${loadSteps} format=3]`,
    '',
    ...extLines,
    '',
    ...subLines,
    '[resource]',
    `animations = [${animEntries.join(', ')}]`,
    '',
  ].join('\n');
}

export function executeExportToProject(params: ExportToProjectParams): ExportToProjectResult {
  const { item, resolveFilePath } = params;
  const cleanTarget = params.targetDir.trim();
  if (!cleanTarget) throw new Error('请指定目标游戏工程目录');

  const resolvedTarget = path.resolve(cleanTarget);
  const isGodotProject = fs.existsSync(path.join(resolvedTarget, 'project.godot'));
  const exportSlug = sanitizeCleanExportSlug(params.subfolderName?.trim() || item.slug || item.id);
  const exportedDir = isGodotProject
    ? path.join(resolvedTarget, 'assets', exportSlug)
    : path.join(resolvedTarget, exportSlug);

  fs.mkdirSync(exportedDir, { recursive: true });

  const copiedFiles: string[] = [];
  const exportedRelByOrigRel = new Map<string, string>();
  const generatedFiles: string[] = [];
  const skippedFiles: string[] = [];
  const warnings: string[] = [];

  const isBananaLive2d =
    item.files.some((f) => f.name.toLowerCase() === 'rig.json') &&
    !item.files.some((f) => f.ext === '.moc3');

  if (isGodotProject && isBananaLive2d) {
    warnings.push(
      '检测到该 Live2D 素材为 WebGL2 banana-live2d 格式（rig.json + parts/），Godot 原生无法直接解析 rig.json；如需在 Godot 使用，建议导出序列帧或使用 Godot 2D 骨骼/WebView 方案。',
    );
  }

  for (const f of item.files) {
    // Skip WebGL JS runtime when exporting into a native Godot project
    if (isGodotProject && isBananaLive2d && f.relPath.toLowerCase().startsWith('runtime/') && f.ext === '.mjs') {
      skippedFiles.push(f.relPath);
      continue;
    }

    const shouldCopy = params.includePreview
      ? f.role !== 'source'
      : isEngineExportRole(f.role);

    if (!shouldCopy) {
      skippedFiles.push(f.relPath);
      continue;
    }

    const src = resolveFilePath(f.relPath);
    const outRel = toCleanExportRelPath(f.relPath);
    const dst = safeJoinInside(exportedDir, outRel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    copiedFiles.push(outRel);
    exportedRelByOrigRel.set(f.relPath, outRel);
  }

  // Fallback: if an asset is purely standalone HTML/script with zero deliverable/engine files, export its files rather than an empty folder
  if (copiedFiles.length === 0 && item.files.length > 0) {
    skippedFiles.length = 0;
    for (const f of item.files) {
      const src = resolveFilePath(f.relPath);
      const outRel = toCleanExportRelPath(f.relPath);
      const dst = safeJoinInside(exportedDir, outRel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      copiedFiles.push(outRel);
      exportedRelByOrigRel.set(f.relPath, outRel);
    }
  }

  if (isGodotProject && params.generateGodotTres) {
    const tresContent = buildGodotSpriteFramesTres(item, exportSlug, exportedRelByOrigRel);
    if (tresContent) {
      const tresName = `${exportSlug}_frames.tres`;
      fs.writeFileSync(path.join(exportedDir, tresName), tresContent, 'utf8');
      generatedFiles.push(tresName);
    }
  }

  return {
    exportedDir,
    exportSlug,
    copiedFiles,
    generatedFiles,
    skippedFiles,
    warnings,
    isGodotProject,
  };
}

/**
 * Refreshes matching existing files inside an asset folder from its linked sourceProjectPath
 * without creating a duplicate `_2` asset folder.
 */
export function syncMatchingFilesFromSourceProject(
  item: AssetItem,
  overrideSourceDir?: string,
): { syncedFiles: string[]; sourceDir: string } {
  if (item.isLooseFile) {
    throw new Error('单文件散落素材不支持目录级源工程同步，请先转为文件夹素材');
  }
  const sourceDir = (overrideSourceDir || item.sourceProjectPath || '').trim();
  if (!sourceDir) {
    throw new Error('该素材未设置关联源工程路径（sourceProjectPath）');
  }
  if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
    throw new Error(`源工程目录不存在或无法访问: ${sourceDir}`);
  }

  // Index files in source project by relative path AND unique basename for flexible matching
  const byRel = new Map<string, string>();
  const byBase = new Map<string, string[]>();

  function walkSource(curr: string, depth: number) {
    if (depth > 5) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(curr, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.') || IGNORED_DIRS.has(ent.name) || ent.name === 'asset.json') continue;
      const full = path.join(curr, ent.name);
      if (ent.isDirectory()) {
        walkSource(full, depth + 1);
      } else if (ent.isFile()) {
        const rel = path.relative(sourceDir, full).replace(/\\/g, '/');
        byRel.set(rel.toLowerCase(), full);
        const key = ent.name.toLowerCase();
        const arr = byBase.get(key) || [];
        arr.push(full);
        byBase.set(key, arr);
      }
    }
  }

  walkSource(sourceDir, 0);

  const syncedFiles: string[] = [];
  for (const f of item.files) {
    const cleanRel = toCleanExportRelPath(f.relPath).toLowerCase();
    const exactSrc = byRel.get(f.relPath.toLowerCase()) || byRel.get(cleanRel);
    const baseCandidates = byBase.get(f.name.toLowerCase());
    const srcFull = exactSrc || (baseCandidates && baseCandidates.length === 1 ? baseCandidates[0] : undefined);
    if (!srcFull) continue;

    const dstFull = safeJoinInside(item.folderPath, f.relPath);
    try {
      const srcStat = fs.statSync(srcFull);
      const dstStat = fs.existsSync(dstFull) ? fs.statSync(dstFull) : null;
      const changed =
        !dstStat || srcStat.size !== dstStat.size || Math.floor(srcStat.mtimeMs) > Math.floor(dstStat.mtimeMs);
      if (changed) {
        fs.mkdirSync(path.dirname(dstFull), { recursive: true });
        fs.copyFileSync(srcFull, dstFull);
        syncedFiles.push(f.relPath);
      }
    } catch {
      // ignore individual locked file
    }
  }

  return { syncedFiles, sourceDir };
}
