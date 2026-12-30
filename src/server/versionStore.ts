import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AssetSnapshotInfo } from '../shared/types.js';
import { IGNORED_DIRS } from './classifier.js';

export const VERSIONS_DIR_NAME = '_versions';
const MAX_SNAPSHOTS_PER_ASSET = 8;
const MAX_SINGLE_FILE_BACKUP_BYTES = 32 * 1024 * 1024;
const MAX_TOTAL_SNAPSHOT_BYTES = 160 * 1024 * 1024;

function assertValidVersionId(versionId: string): string {
  const clean = versionId.trim();
  if (!clean || !/^[a-zA-Z0-9_-]{4,80}$/.test(clean)) {
    throw new Error(`非法的版本快照 ID: ${versionId}`);
  }
  return clean;
}

function getVersionsRoot(folderPath: string): string {
  return path.join(folderPath, VERSIONS_DIR_NAME);
}

function collectCurrentSnapshotTargets(folderPath: string): Array<{ relPath: string; fullPath: string; size: number }> {
  const out: Array<{ relPath: string; fullPath: string; size: number }> = [];

  const walk = (curr: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(curr, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.') || IGNORED_DIRS.has(ent.name)) continue;
      const full = path.join(curr, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        let size = 0;
        try {
          size = fs.statSync(full).size;
        } catch {
          size = 0;
        }
        const relPath = path.relative(folderPath, full).replace(/\\/g, '/');
        out.push({ relPath, fullPath: full, size });
      }
    }
  };

  walk(folderPath);
  out.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return out;
}

function pruneOldSnapshots(folderPath: string): void {
  const snapshots = listAssetSnapshots(folderPath);
  if (snapshots.length <= MAX_SNAPSHOTS_PER_ASSET) return;
  const versionsRoot = getVersionsRoot(folderPath);
  for (const old of snapshots.slice(MAX_SNAPSHOTS_PER_ASSET)) {
    try {
      fs.rmSync(path.join(versionsRoot, old.id), { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

/**
 * Captures a lightweight local rollback snapshot inside `<assetFolder>/_versions/<id>/`
 * prior to destructive writes, recolors, source syncs, or directory reorganizations.
 * Always keeps at most `MAX_SNAPSHOTS_PER_ASSET` latest snapshots.
 */
export function createAssetSnapshot(folderPath: string, reason: string): AssetSnapshotInfo | null {
  if (!folderPath || !fs.existsSync(folderPath)) return null;
  try {
    if (!fs.statSync(folderPath).isDirectory()) return null;
  } catch {
    return null;
  }

  const targets = collectCurrentSnapshotTargets(folderPath);
  if (targets.length === 0) return null;

  const now = new Date();
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace('T', '_')
    .replace(/\.\d+Z$/, '');
  const rand = crypto.randomBytes(2).toString('hex');
  const id = `${stamp}_${rand}`;

  const versionsRoot = getVersionsRoot(folderPath);
  const snapDir = path.join(versionsRoot, id);
  const filesRoot = path.join(snapDir, 'files');
  fs.mkdirSync(filesRoot, { recursive: true });

  const backedUpFiles: string[] = [];
  const skippedLargeFiles: string[] = [];
  let totalSize = 0;

  for (const t of targets) {
    const isMeta = t.relPath.toLowerCase() === 'asset.json';
    if (
      !isMeta &&
      (t.size > MAX_SINGLE_FILE_BACKUP_BYTES || totalSize + t.size > MAX_TOTAL_SNAPSHOT_BYTES)
    ) {
      skippedLargeFiles.push(t.relPath);
      continue;
    }
    const dst = path.join(filesRoot, t.relPath);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(t.fullPath, dst);
    backedUpFiles.push(t.relPath);
    totalSize += t.size;
  }

  const info: AssetSnapshotInfo = {
    id,
    createdAt: now.toISOString(),
    reason: reason.trim() || '自动修改前快照',
    fileCount: backedUpFiles.length,
    totalSize,
    files: backedUpFiles,
    ...(skippedLargeFiles.length > 0 ? { skippedLargeFiles } : {}),
  };

  fs.writeFileSync(path.join(snapDir, 'snapshot.json'), JSON.stringify(info, null, 2) + '\n', 'utf8');
  pruneOldSnapshots(folderPath);
  return info;
}

export function deleteAssetSnapshot(folderPath: string, versionId: string): boolean {
  try {
    const cleanId = assertValidVersionId(versionId);
    const snapDir = path.join(getVersionsRoot(folderPath), cleanId);
    if (!fs.existsSync(snapDir)) return false;
    fs.rmSync(snapDir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

export function listAssetSnapshots(folderPath: string): AssetSnapshotInfo[] {
  const versionsRoot = getVersionsRoot(folderPath);
  if (!fs.existsSync(versionsRoot)) return [];

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(versionsRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const list: AssetSnapshotInfo[] = [];
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const metaFile = path.join(versionsRoot, ent.name, 'snapshot.json');
    if (!fs.existsSync(metaFile)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as AssetSnapshotInfo;
      if (parsed && parsed.id) {
        list.push(parsed);
      }
    } catch {
      // ignore malformed snapshot
    }
  }

  list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return list;
}

/**
 * Restores an asset directory to a saved snapshot while first capturing a safety snapshot
 * of the current state (so even a rollback itself can be undone).
 * Preserves any huge files listed in `skippedLargeFiles` untouched on disk.
 */
export function restoreAssetSnapshot(
  folderPath: string,
  versionId: string,
): { restored: AssetSnapshotInfo; safetyBackup: AssetSnapshotInfo | null } {
  const cleanId = assertValidVersionId(versionId);
  const versionsRoot = getVersionsRoot(folderPath);
  const snapDir = path.join(versionsRoot, cleanId);
  const metaPath = path.join(snapDir, 'snapshot.json');
  const filesRoot = path.join(snapDir, 'files');

  if (!fs.existsSync(metaPath) || !fs.existsSync(filesRoot)) {
    throw new Error(`找不到指定的历史快照: ${cleanId}`);
  }

  const targetInfo = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as AssetSnapshotInfo;
  const preserveSet = new Set((targetInfo.skippedLargeFiles || []).map((r) => r.toLowerCase()));

  // Safety net: snapshot current live state before overwriting
  const safetyBackup = createAssetSnapshot(folderPath, `回退至 ${cleanId} 前自动保护`);

  // Remove current deliverable/meta files (except _versions, dot-dirs, and preserved skippedLargeFiles)
  const currentTargets = collectCurrentSnapshotTargets(folderPath);
  for (const cur of currentTargets) {
    if (preserveSet.has(cur.relPath.toLowerCase())) continue;
    try {
      fs.rmSync(cur.fullPath, { force: true });
    } catch {
      // ignore
    }
  }

  // Clean empty subdirectories left behind outside _versions
  const cleanEmptyDirs = (curr: string): boolean => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(curr, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.') || IGNORED_DIRS.has(ent.name)) continue;
      if (ent.isDirectory()) {
        const sub = path.join(curr, ent.name);
        if (cleanEmptyDirs(sub)) {
          try {
            fs.rmdirSync(sub);
          } catch {
            // ignore
          }
        }
      }
    }
    try {
      return curr !== folderPath && fs.readdirSync(curr).length === 0;
    } catch {
      return false;
    }
  };
  cleanEmptyDirs(folderPath);

  // Restore files from snapshot
  const restoreWalk = (curr: string) => {
    const entries = fs.readdirSync(curr, { withFileTypes: true });
    for (const ent of entries) {
      const src = path.join(curr, ent.name);
      const rel = path.relative(filesRoot, src).replace(/\\/g, '/');
      const dst = path.join(folderPath, rel);
      if (ent.isDirectory()) {
        fs.mkdirSync(dst, { recursive: true });
        restoreWalk(src);
      } else if (ent.isFile()) {
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
      }
    }
  };
  restoreWalk(filesRoot);

  return { restored: targetInfo, safetyBackup };
}
