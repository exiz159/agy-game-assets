import fs from 'node:fs';
import path from 'node:path';
import { cleanRelKey } from '../shared/semanticLabels.js';
import type {
  AssetFileInfo,
  AssetFormatIssue,
  AssetHealthReport,
  AssetItem,
  AssetMetaDisk,
  DiskFileRole,
  FileMovePlanItem,
  FileRole,
  FormatIssueCode,
  SpriteConfig,
} from '../shared/types.js';
import { parseSpecBaseSize, sanitizeCleanExportSlug } from './classifier.js';

const PRESERVED_TOP_DIRS = new Set([
  'main',
  'engine',
  'gallery',
  'source',
  'parts',
  'runtime',
  'textures',
  'materials',
  'shaders',
  'masks',
  'live2d',
  'audio',
]);

const REF_CONTAINER_EXTS = new Set(['.html', '.htm', '.gltf', '.tscn', '.tres']);

function safeResolveInside(baseDir: string, relPath: string): string {
  const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const full = path.resolve(baseDir, clean);
  const base = path.resolve(baseDir);
  if (full !== base && !full.startsWith(base + path.sep)) {
    throw new Error(`非法相对路径: ${relPath}`);
  }
  return full;
}

/**
 * Scans .html, .gltf, rig.json, .tscn, .tres files in the asset folder to find relative filenames/paths
 * they reference, ensuring package normalization NEVER breaks working HTML/Live2D/glTF relative imports.
 */
export function collectReferencedProtectedFiles(item: AssetItem): Set<string> {
  const protectedSet = new Set<string>();
  if (item.isLooseFile) return protectedSet;

  // Live2D banana/Cubism packs rely on fixed relative rig.json + parts/ + runtime/ layout
  const hasLive2dRig = item.files.some(
    (f) => f.name.toLowerCase() === 'rig.json' || f.name.toLowerCase().endsWith('.model3.json'),
  );
  if (hasLive2dRig) {
    for (const f of item.files) {
      if (f.role === 'engine' || f.kind === 'html' || f.name.toLowerCase() === 'rig.json') {
        protectedSet.add(f.relPath);
      }
    }
  }

  const refContainers = item.files.filter(
    (f) =>
      REF_CONTAINER_EXTS.has(f.ext) ||
      f.name.toLowerCase() === 'rig.json' ||
      f.name.toLowerCase() === 'pack.json' ||
      f.name.toLowerCase().endsWith('.model3.json'),
  );

  if (refContainers.length === 0) return protectedSet;

  const combinedTexts: string[] = [];
  for (const cf of refContainers) {
    protectedSet.add(cf.relPath);
    try {
      const full = safeResolveInside(item.folderPath, cf.relPath);
      const st = fs.statSync(full);
      if (st.size <= 4 * 1024 * 1024) {
        combinedTexts.push(fs.readFileSync(full, 'utf8'));
      }
    } catch {
      // ignore unreadable container
    }
  }

  if (combinedTexts.length === 0) return protectedSet;
  const hay = combinedTexts.join('\n');

  for (const f of item.files) {
    if (protectedSet.has(f.relPath)) continue;
    if (hay.includes(f.relPath) || hay.includes(f.name)) {
      protectedSet.add(f.relPath);
    }
  }

  return protectedSet;
}

function targetSubfolderForFile(f: AssetFileInfo): {
  bucket: FileMovePlanItem['bucket'];
  targetDir: string;
} {
  // Interactive HTML stays at package root so relative URLs and quick browser opening stay clean
  if (f.kind === 'html') {
    return { bucket: 'root', targetDir: '' };
  }
  if (f.role === 'deliverable') {
    return { bucket: 'main', targetDir: 'main' };
  }
  if (f.role === 'engine') {
    return { bucket: 'engine', targetDir: 'engine' };
  }
  if (f.role === 'preview') {
    return { bucket: 'gallery', targetDir: 'gallery' };
  }
  return { bucket: 'source', targetDir: 'source' };
}

/**
 * Computes a collision-free, non-destructive package normalization plan into:
 * - root: asset.json + *.html (+ any files referenced by relative path in HTML/glTF/rig.json)
 * - main/: primary deliverable outputs (.glb, sprite sheets, cutouts, audio, .tscn/.tres)
 * - engine/ (textures/, shaders/): engine runtime dependencies (.gdshader, PBR maps, masks)
 * - gallery/: preview posters, Cycles QA strips, comparison sheets, *_showcase_3d.glb, demo .gif/.mp4
 * - source/: authoring source files & build scripts (.blend, .py, .aseprite, .psd, docs)
 */
export function planPackageNormalization(item: AssetItem): {
  moves: FileMovePlanItem[];
  protectedFiles: string[];
  isStandardLayout: boolean;
} {
  if (item.isLooseFile) {
    const f = item.files[0];
    const moves: FileMovePlanItem[] = f
      ? [
          {
            fromRel: f.relPath,
            toRel: `main/${f.name}`,
            role: f.role,
            bucket: 'main',
          },
        ]
      : [];
    return { moves, protectedFiles: [], isStandardLayout: false };
  }

  const protectedSet = collectReferencedProtectedFiles(item);
  const occupied = new Set<string>(item.files.map((f) => f.relPath.toLowerCase()));
  const moves: FileMovePlanItem[] = [];

  for (const f of item.files) {
    const normRel = f.relPath.replace(/\\/g, '/');
    if (protectedSet.has(normRel)) continue;

    const segments = normRel.split('/');
    if (segments.length > 1 && PRESERVED_TOP_DIRS.has(segments[0].toLowerCase())) {
      // Already organized in a recognized canonical subdirectory
      continue;
    }

    const { bucket, targetDir } = targetSubfolderForFile(f);
    const desiredRel = targetDir ? `${targetDir}/${f.name}` : f.name;
    if (desiredRel.toLowerCase() === normRel.toLowerCase()) continue;

    occupied.delete(normRel.toLowerCase());
    let finalRel = desiredRel;
    let suffix = 2;
    while (occupied.has(finalRel.toLowerCase())) {
      const stem = f.name.slice(0, f.name.length - f.ext.length);
      finalRel = targetDir ? `${targetDir}/${stem}_${suffix}${f.ext}` : `${stem}_${suffix}${f.ext}`;
      suffix += 1;
    }
    occupied.add(finalRel.toLowerCase());

    moves.push({
      fromRel: normRel,
      toRel: finalRel,
      role: f.role,
      bucket,
    });
  }

  return {
    moves,
    protectedFiles: Array.from(protectedSet).sort(),
    isStandardLayout: moves.length === 0,
  };
}

/**
 * Remaps all file-keyed metadata (`primaryFile`, `previewFile`, `preview3dFile`, `spriteMap`, `fileRoles`, `fileLabels`),
 * cleaning stray quotes and resolving unique basenames to actual relative paths on disk.
 */
export function remapAndCleanMetaPaths(
  rawMeta: AssetMetaDisk,
  currentFiles: Array<Pick<AssetFileInfo, 'name' | 'relPath'>>,
  moveMap?: Map<string, string>,
): AssetMetaDisk {
  const next: AssetMetaDisk = { ...rawMeta };
  const exactRels = new Map<string, string>();
  const byBase = new Map<string, string[]>();

  for (const f of currentFiles) {
    exactRels.set(f.relPath.toLowerCase(), f.relPath);
    const arr = byBase.get(f.name.toLowerCase()) || [];
    arr.push(f.relPath);
    byBase.set(f.name.toLowerCase(), arr);
  }

  const resolveRel = (rawKey?: string): string | undefined => {
    if (!rawKey) return undefined;
    let k = cleanRelKey(rawKey);
    if (!k) return undefined;
    if (moveMap?.has(k)) {
      k = moveMap.get(k)!;
    }
    const exact = exactRels.get(k.toLowerCase());
    if (exact) return exact;
    const base = path.posix.basename(k).toLowerCase();
    const baseMatches = byBase.get(base);
    if (baseMatches && baseMatches.length === 1) {
      return baseMatches[0];
    }
    return undefined;
  };

  if (next.primaryFile) {
    next.primaryFile = resolveRel(next.primaryFile) || cleanRelKey(next.primaryFile);
  }
  if (next.previewFile) {
    next.previewFile = resolveRel(next.previewFile) || cleanRelKey(next.previewFile);
  }
  if (next.preview3dFile) {
    next.preview3dFile = resolveRel(next.preview3dFile) || cleanRelKey(next.preview3dFile);
  }

  if (next.fileRoles) {
    const cleanedRoles: Record<string, DiskFileRole> = {};
    for (const [k, role] of Object.entries(next.fileRoles)) {
      const target = resolveRel(k);
      if (target && role) cleanedRoles[target] = role;
    }
    next.fileRoles = Object.keys(cleanedRoles).length > 0 ? cleanedRoles : undefined;
  }

  if (next.spriteMap) {
    const cleanedSprites: Record<string, Partial<SpriteConfig>> = {};
    for (const [k, cfg] of Object.entries(next.spriteMap)) {
      const target = resolveRel(k);
      if (!target || !cfg) continue;
      const nextCfg: Partial<SpriteConfig> = { ...cfg };
      if (Array.isArray(nextCfg.frameFiles)) {
        nextCfg.frameFiles = nextCfg.frameFiles
          .map((ff) => resolveRel(ff))
          .filter((ff): ff is string => Boolean(ff));
      }
      cleanedSprites[target] = nextCfg;
    }
    next.spriteMap = Object.keys(cleanedSprites).length > 0 ? cleanedSprites : undefined;
  }

  if (next.fileLabels) {
    const cleanedLabels: Record<string, string> = {};
    for (const [k, label] of Object.entries(next.fileLabels)) {
      const cleanLabel = (label || '').trim();
      if (!cleanLabel) continue;
      const target = resolveRel(k) || cleanRelKey(k);
      if (target) cleanedLabels[target] = cleanLabel;
    }
    next.fileLabels = Object.keys(cleanedLabels).length > 0 ? cleanedLabels : undefined;
  }

  return next;
}

function removeEmptySubdirs(rootDir: string): void {
  const walk = (curr: string): boolean => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(curr, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const ent of entries) {
      if (ent.isDirectory()) {
        const sub = path.join(curr, ent.name);
        if (walk(sub)) {
          try {
            fs.rmdirSync(sub);
          } catch {
            // ignore
          }
        }
      }
    }
    try {
      return curr !== rootDir && fs.readdirSync(curr).length === 0;
    } catch {
      return false;
    }
  };
  walk(rootDir);
}

const STRIP_NAME_HINT_RE =
  /(sheet|strip|frames|spritesheet|spin|impact|fire|recoil|reload|walk|run|attack|idle|slash|burst|swing|jab|thrust|morph|transform|序列|\d{1,2}f(?:[_.-]|$))/i;

function inferSuggestedStripCols(
  file: AssetFileInfo,
  siblings: AssetFileInfo[],
  baseDims?: { width: number; height: number } | null,
): number | null {
  const explicitMatch = /(?:^|[_-])(\d{1,2})f(?:[_.-]|$)/i.exec(file.name);
  if (explicitMatch) {
    return Math.max(2, Math.min(64, parseInt(explicitMatch[1], 10)));
  }
  const w = file.width || 0;
  const h = file.height || 0;
  if (w <= 0 || h <= 0) return null;

  // If image dimensions equal spec.baseSize, it is a static single-frame weapon/item sprite (e.g. 112x44 long spear-rifle)
  if (baseDims && w === baseDims.width && h === baseDims.height) {
    return null;
  }

  // Prefer exact integer multiples of spec.baseSize.width
  if (baseDims && w >= baseDims.width * 2 && w % baseDims.width === 0) {
    const ratio = w / baseDims.width;
    if (ratio >= 2 && ratio <= 64) return ratio;
  }

  // Check if there is a static base sprite sibling whose width divides w cleanly
  const staticSiblings = siblings.filter(
    (s) =>
      s.relPath !== file.relPath &&
      s.role === 'deliverable' &&
      s.kind === 'image' &&
      s.width &&
      s.height &&
      s.width >= 8 &&
      w >= s.width * 2 &&
      w % s.width === 0,
  );
  if (staticSiblings.length > 0) {
    const ratio = w / staticSiblings[0].width!;
    if (ratio >= 2 && ratio <= 64) return ratio;
  }

  // Exact square-frame strip (e.g. 384x64 -> 6 frames of 64x64)
  if (w % h === 0 && w / h >= 2 && w / h <= 32) {
    return w / h;
  }

  // Only fall back to approximate aspect division when filename strongly indicates an animated strip
  if (STRIP_NAME_HINT_RE.test(file.name) && w / h >= 3.5) {
    const approx = Math.max(2, Math.min(32, Math.round(w / h)));
    if (w % approx === 0) return approx;
  }

  return null;
}

/**
 * Inspects an asset package for structural, metadata, preview, and sprite-sheet format anomalies.
 */
export function diagnoseAssetFormat(item: AssetItem, rawMeta: AssetMetaDisk): AssetHealthReport {
  const plan = planPackageNormalization(item);
  const issues: AssetFormatIssue[] = [];
  const hasNonAsciiFolder = !item.isLooseFile && !/^[a-z0-9][a-z0-9_-]*$/i.test(item.id);
  const suggestedSlug = sanitizeCleanExportSlug(item.slug || item.id);

  if (item.isLooseFile) {
    issues.push({
      code: 'loose_single_file',
      severity: 'info',
      title: '散落单文件未封装为标准目录包',
      detail: `当前为根目录散落文件 (${item.primaryFile})，可一键封装为标准目录 ${suggestedSlug}/main/ 并生成 asset.json。`,
      autoFixable: true,
    });
  } else if (plan.moves.length >= 2) {
    issues.push({
      code: 'flat_unorganized_layout',
      severity: 'info',
      title: `目录内有 ${plan.moves.length} 个文件未按标准分层归档`,
      detail: `可一键按角色整理至 main/（成品）、engine/（贴图与Shader）、gallery/（质检与展示图集）、source/（源工程与脚本）${plan.protectedFiles.length > 0 ? `，并自动原地保护 ${plan.protectedFiles.length} 个 HTML/配置关联文件` : ''}。`,
      autoFixable: true,
    });
  }

  if (hasNonAsciiFolder) {
    issues.push({
      code: 'non_ascii_folder_name',
      severity: 'info',
      title: '旧版物理文件夹名含中文或全角符号',
      detail: `当前文件夹名为「${item.id}」，可一键重命名为跨平台干净英文标识「${suggestedSlug}」。`,
      autoFixable: true,
    });
  }

  // Check quoted or stale keys in raw asset.json
  const relSet = new Set(item.files.map((f) => f.relPath));
  const checkDirtyKeys = (rec?: Record<string, unknown>) =>
    rec ? Object.keys(rec).some((k) => /^["'`]/.test(k) || !relSet.has(k)) : false;
  if (
    checkDirtyKeys(rawMeta.fileRoles) ||
    checkDirtyKeys(rawMeta.spriteMap) ||
    checkDirtyKeys(rawMeta.fileLabels)
  ) {
    issues.push({
      code: 'quoted_or_stale_meta_keys',
      severity: 'warning',
      title: '元数据包含转义引号或失效文件路径键名',
      detail: 'asset.json 中的 fileRoles / spriteMap 存在多余引号或旧路径键名，一键修复可自动清洗对齐。',
      autoFixable: true,
    });
  }

  // Check 3D QA strips or preview posters falsely marked as animated 2D sprite sheets
  const badPreviewSprites = item.files.filter((f) => {
    const rawEnabled = rawMeta.spriteMap?.[f.relPath]?.enabled || item.spriteMap?.[f.relPath]?.enabled;
    if (!rawEnabled) return false;
    if (f.role === 'preview') return true;
    if (item.category === 'model3d' && /(strip|compare|showcase|hero)/i.test(f.name)) return true;
    return false;
  });
  for (const bf of badPreviewSprites) {
    issues.push({
      code: 'misconfigured_preview_sprite',
      severity: 'warning',
      title: `预览/质检拼图「${bf.name}」误开启了 2D 序列帧播帧`,
      detail: '该图片为多帧对比/质检展板而非游戏运行时序列帧，建议关闭其 2D 切片配置并归为预览角色。',
      autoFixable: true,
      targetRelPath: bf.relPath,
    });
  }

  // Check static long-aspect base sprites falsely configured as multi-column strips (e.g. 112x44 sliced into 3x1 = 37.33px!)
  const baseDims = parseSpecBaseSize(item.spec?.baseSize);
  if (item.category !== 'model3d') {
    for (const f of item.files) {
      if (f.role !== 'deliverable' || f.kind !== 'image' || !f.width || !f.height) continue;
      const cfg = item.spriteMap?.[f.relPath];
      if (!cfg?.enabled || cfg.cols <= 1) continue;
      const explicitFrames = /(?:^|[_-])(\d{1,2})f(?:[_.-]|$)/i.test(f.name);
      if (explicitFrames) continue;

      const isBaseSizeMatch = Boolean(baseDims && f.width === baseDims.width && f.height === baseDims.height);
      const nonDivisibleCols = f.width % cfg.cols !== 0;
      if (isBaseSizeMatch || (nonDivisibleCols && f.width / f.height < 3.5)) {
        issues.push({
          code: 'misconfigured_static_base_sprite',
          severity: 'warning',
          title: `静态原图「${f.name}」被误切片为 ${cfg.cols}×${cfg.rows}`,
          detail: `该图尺寸为 ${f.width}×${f.height}px${isBaseSizeMatch ? `（与基准尺寸 ${item.spec.baseSize} 一致）` : `（无法被 ${cfg.cols} 列整除）`}，应恢复为完整静态图而非多帧切片。`,
          autoFixable: true,
          targetRelPath: f.relPath,
        });
      }
    }
  }

  // Check unconfigured wide deliverable pixel sprite sheets (strictly avoiding false positives on long static weapons!)
  if (item.category !== 'model3d') {
    const unconfiguredStrips = item.files.filter(
      (f) =>
        f.role === 'deliverable' &&
        f.kind === 'image' &&
        f.ext !== '.gif' &&
        f.width &&
        f.height &&
        f.width / f.height >= 2.5 &&
        f.height <= 256 &&
        !item.spriteMap?.[f.relPath]?.enabled,
    );
    for (const sf of unconfiguredStrips) {
      // Skip static sprites that match spec.baseSize or lack both clean frame division and strip naming hints
      if (baseDims && sf.width === baseDims.width && sf.height === baseDims.height) continue;
      const cols = inferSuggestedStripCols(sf, item.files, baseDims);
      if (!cols || cols < 2) continue;
      if (!STRIP_NAME_HINT_RE.test(sf.name) && sf.width! / sf.height! < 3.5 && (!baseDims || sf.width! % baseDims.width !== 0)) {
        continue;
      }
      issues.push({
        code: 'unconfigured_pixel_strip',
        severity: 'warning',
        title: `宽幅序列帧「${sf.name}」尚未启用切片播帧`,
        detail: `尺寸 ${sf.width}×${sf.height}px，推荐按 ${cols} 列 × 1 行 @ 12 FPS 开启序列帧切片。`,
        autoFixable: true,
        targetRelPath: sf.relPath,
        suggestedSprite: { cols, rows: 1, fps: 12 },
      });
    }
  }

  // Check multi-GLB showcase default or static screenshot overriding interactive 3D/HTML primary stage
  const showcaseGlb = item.files.find(
    (f) => f.kind === 'model3d' && /(showcase|diorama|_preview)/i.test(f.name),
  );
  const firstGlb = showcaseGlb || item.files.find((f) => f.kind === 'model3d');
  const htmlViewer = item.files.find((f) => f.kind === 'html');
  if (showcaseGlb && item.preview3dFile !== showcaseGlb.relPath) {
    issues.push({
      code: 'suboptimal_showcase_default',
      severity: 'warning',
      title: '多模型套件默认未指向「同台总览」模型',
      detail: `检测到总览模型 ${showcaseGlb.name}，但当前默认打开单体 ${item.preview3dFile || '(未指定)'}；修复后首屏默认展示同台总览（仍跳过导出总览文件）。`,
      autoFixable: true,
      targetRelPath: showcaseGlb.relPath,
    });
  } else if (
    (firstGlb || htmlViewer) &&
    item.primaryFile &&
    item.files.find((f) => f.relPath === item.primaryFile)?.kind === 'image'
  ) {
    const target = firstGlb?.relPath || htmlViewer!.relPath;
    issues.push({
      code: 'suboptimal_showcase_default',
      severity: 'warning',
      title: '主预览被锁定为静态截图而非交互模型/页面',
      detail: `当前主文件为静态图 ${item.primaryFile}，可修复为交互主文件 ${target}。`,
      autoFixable: true,
      targetRelPath: target,
    });
  }

  // Check tiny pixel art categorized as image2d
  const delivImgs = item.files.filter((f) => f.role === 'deliverable' && f.kind === 'image');
  if (
    item.category === 'image2d' &&
    delivImgs.length > 0 &&
    delivImgs.every((f) => f.width && f.height && Math.max(f.width, f.height) <= 64)
  ) {
    issues.push({
      code: 'category_mismatch',
      severity: 'warning',
      title: '小尺寸像素素材被归类为普通 2D 图片',
      detail: '所有成品贴图均 ≤ 64px，修正为「像素 / 序列帧 (pixel)」后可默认开启整数倍锐利放大与像素工具。',
      autoFixable: true,
    });
  }

  return {
    assetId: item.id,
    isStandardLayout: plan.isStandardLayout,
    hasNonAsciiFolder,
    suggestedSlug,
    issues,
    movePlan: plan.moves,
    protectedFiles: plan.protectedFiles,
  };
}

/**
 * Executes physical directory standardization and/or targeted format issue repairs atomically on disk.
 */
export function executeNormalizeAndRepairOnDisk(params: {
  item: AssetItem;
  rawMeta: AssetMetaDisk;
  vaultDir: string;
  normalizeLayout?: boolean;
  renameFolderToSlug?: boolean;
  issueCodes?: FormatIssueCode[];
  customSpriteOverrides?: Record<string, { cols: number; rows: number; fps: number }>;
}): {
  finalFolderId: string;
  finalFolderPath: string;
  movedFiles: FileMovePlanItem[];
  repairedCodes: FormatIssueCode[];
  renamedFolder: boolean;
  nextMeta: AssetMetaDisk;
} {
  const { item, vaultDir } = params;
  const report = diagnoseAssetFormat(item, params.rawMeta);
  const targetCodes = new Set<FormatIssueCode>(
    params.issueCodes && params.issueCodes.length > 0
      ? params.issueCodes
      : report.issues.map((i) => i.code),
  );

  const shouldNormalize =
    Boolean(params.normalizeLayout) ||
    targetCodes.has('loose_single_file') ||
    (Boolean(params.issueCodes) && targetCodes.has('flat_unorganized_layout'));
  const shouldRenameFolder =
    Boolean(params.renameFolderToSlug) ||
    (Boolean(params.issueCodes) && targetCodes.has('non_ascii_folder_name'));

  let workingFolderId = item.id;
  let workingFolderPath = item.folderPath;
  let renamedFolder = false;
  const movedFiles: FileMovePlanItem[] = [];
  const moveMap = new Map<string, string>();
  const repairedCodes: FormatIssueCode[] = [];

  // 1. Handle loose single file -> promote into a dedicated standard folder
  if (item.isLooseFile && shouldNormalize) {
    const fileName = item.id.replace(/^__file__\//, '');
    const desiredBase = report.suggestedSlug || 'game_asset';
    let folderId = desiredBase;
    let idx = 2;
    while (fs.existsSync(path.join(vaultDir, folderId))) {
      folderId = `${desiredBase}_${idx}`;
      idx += 1;
    }
    const newDir = path.join(vaultDir, folderId);
    fs.mkdirSync(path.join(newDir, 'main'), { recursive: true });
    const srcFile = path.join(vaultDir, fileName);
    const dstRel = `main/${fileName}`;
    if (fs.existsSync(srcFile)) {
      fs.renameSync(srcFile, path.join(newDir, 'main', fileName));
    }
    const sidecar = path.join(vaultDir, `${fileName}.asset.json`);
    if (fs.existsSync(sidecar)) {
      fs.rmSync(sidecar, { force: true });
    }
    workingFolderId = folderId;
    workingFolderPath = newDir;
    movedFiles.push({
      fromRel: fileName,
      toRel: dstRel,
      role: item.files[0]?.role || 'deliverable',
      bucket: 'main',
    });
    moveMap.set(fileName, dstRel);
    repairedCodes.push('loose_single_file');
  } else if (!item.isLooseFile && shouldNormalize && report.movePlan.length > 0) {
    // 2. Move flat/unorganized files into main/ engine/ gallery/ source/
    for (const mv of report.movePlan) {
      const srcFull = safeResolveInside(workingFolderPath, mv.fromRel);
      const dstFull = safeResolveInside(workingFolderPath, mv.toRel);
      if (!fs.existsSync(srcFull)) continue;
      fs.mkdirSync(path.dirname(dstFull), { recursive: true });
      fs.renameSync(srcFull, dstFull);
      movedFiles.push(mv);
      moveMap.set(mv.fromRel, mv.toRel);
    }
    removeEmptySubdirs(workingFolderPath);
    if (movedFiles.length > 0) {
      repairedCodes.push('flat_unorganized_layout');
    }
  }

  // 3. Optionally rename non-ASCII physical folder to clean English slug
  if (!item.isLooseFile && shouldRenameFolder && report.hasNonAsciiFolder) {
    const desiredBase = report.suggestedSlug || 'game_asset';
    if (desiredBase.toLowerCase() !== workingFolderId.toLowerCase()) {
      let nextId = desiredBase;
      let idx = 2;
      while (fs.existsSync(path.join(vaultDir, nextId))) {
        nextId = `${desiredBase}_${idx}`;
        idx += 1;
      }
      const nextDir = path.join(vaultDir, nextId);
      fs.renameSync(workingFolderPath, nextDir);
      workingFolderId = nextId;
      workingFolderPath = nextDir;
      renamedFolder = true;
      repairedCodes.push('non_ascii_folder_name');
    }
  }

  // Build post-move file list for accurate metadata remapping
  const currentFiles = item.files.map((f) => {
    const nextRel = moveMap.get(f.relPath) || f.relPath;
    return {
      ...f,
      relPath: nextRel,
      name: path.posix.basename(nextRel),
    };
  });

  let nextMeta = remapAndCleanMetaPaths(params.rawMeta, currentFiles, moveMap);
  if (!nextMeta.slug) {
    nextMeta.slug = report.suggestedSlug;
  }
  if (targetCodes.has('quoted_or_stale_meta_keys') && report.issues.some((i) => i.code === 'quoted_or_stale_meta_keys')) {
    repairedCodes.push('quoted_or_stale_meta_keys');
  }

  // 4. Repair misconfigured preview sprite strips (e.g. 3D Cycles anim_reload_strip.png)
  if (targetCodes.has('misconfigured_preview_sprite')) {
    const badIssues = report.issues.filter((i) => i.code === 'misconfigured_preview_sprite' && i.targetRelPath);
    if (badIssues.length > 0) {
      const spriteMap = { ...(nextMeta.spriteMap || {}) };
      const fileRoles = { ...(nextMeta.fileRoles || {}) };
      for (const bi of badIssues) {
        const rel = moveMap.get(bi.targetRelPath!) || bi.targetRelPath!;
        delete spriteMap[rel];
        fileRoles[rel] = 'preview';
      }
      nextMeta.spriteMap = Object.keys(spriteMap).length > 0 ? spriteMap : undefined;
      nextMeta.fileRoles = fileRoles;
      repairedCodes.push('misconfigured_preview_sprite');
    }
  }

  // 4b. Repair static long-aspect base sprites falsely sliced into N columns (e.g. 112x44 sliced 3x1)
  if (targetCodes.has('misconfigured_static_base_sprite')) {
    const staticIssues = report.issues.filter(
      (i) => i.code === 'misconfigured_static_base_sprite' && i.targetRelPath,
    );
    if (staticIssues.length > 0) {
      const spriteMap = { ...(nextMeta.spriteMap || {}) };
      for (const si of staticIssues) {
        const rel = moveMap.get(si.targetRelPath!) || si.targetRelPath!;
        spriteMap[rel] = {
          ...(spriteMap[rel] || {}),
          enabled: false,
          cols: 1,
          rows: 1,
          frameCount: 1,
          pixelated: true,
        };
      }
      nextMeta.spriteMap = spriteMap;
      repairedCodes.push('misconfigured_static_base_sprite');
    }
  }

  // 5. Repair unconfigured wide pixel sprite sheets
  if (targetCodes.has('unconfigured_pixel_strip')) {
    const stripIssues = report.issues.filter((i) => i.code === 'unconfigured_pixel_strip' && i.targetRelPath);
    if (stripIssues.length > 0) {
      const spriteMap = { ...(nextMeta.spriteMap || {}) };
      for (const si of stripIssues) {
        const origRel = si.targetRelPath!;
        const rel = moveMap.get(origRel) || origRel;
        const custom = params.customSpriteOverrides?.[origRel] || params.customSpriteOverrides?.[rel];
        const cols = custom?.cols || si.suggestedSprite?.cols || 4;
        const rows = custom?.rows || si.suggestedSprite?.rows || 1;
        const fps = custom?.fps || si.suggestedSprite?.fps || 12;
        spriteMap[rel] = {
          enabled: true,
          cols,
          rows,
          frameCount: cols * rows,
          fps,
          scale: 4,
          pixelated: true,
        };
      }
      nextMeta.spriteMap = spriteMap;
      repairedCodes.push('unconfigured_pixel_strip');
    }
  }

  // 6. Repair suboptimal showcase default / static image primaryFile
  if (targetCodes.has('suboptimal_showcase_default')) {
    const showIssue = report.issues.find((i) => i.code === 'suboptimal_showcase_default' && i.targetRelPath);
    if (showIssue?.targetRelPath) {
      const rel = moveMap.get(showIssue.targetRelPath) || showIssue.targetRelPath;
      const targetFile = currentFiles.find((f) => f.relPath === rel);
      if (targetFile?.kind === 'model3d') {
        nextMeta.preview3dFile = rel;
        nextMeta.primaryFile = rel;
      } else if (targetFile) {
        nextMeta.primaryFile = rel;
      }
      repairedCodes.push('suboptimal_showcase_default');
    }
  }

  // 7. Repair category mismatch (<=64px image2d -> pixel)
  if (targetCodes.has('category_mismatch') && report.issues.some((i) => i.code === 'category_mismatch')) {
    nextMeta.category = 'pixel';
    repairedCodes.push('category_mismatch');
  }

  nextMeta.name = nextMeta.name || item.name;
  nextMeta.createdAt = nextMeta.createdAt || item.createdAt || new Date().toISOString();
  nextMeta.updatedAt = new Date().toISOString();

  fs.writeFileSync(path.join(workingFolderPath, 'asset.json'), JSON.stringify(nextMeta, null, 2) + '\n', 'utf8');

  return {
    finalFolderId: workingFolderId,
    finalFolderPath: workingFolderPath,
    movedFiles,
    repairedCodes: Array.from(new Set(repairedCodes)),
    renamedFolder,
    nextMeta,
  };
}
