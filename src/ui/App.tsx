import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderKanban,
  FolderOpen,
  FolderPlus,
  Layers,
  LayoutGrid,
  ListChecks,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { getCategoryShortLabel, isPixelArtStyleAsset } from '../shared/taxonomy.js';
import type {
  AppPayload,
  AssetCategory,
  AssetItem,
  AssetRelation,
  FileRole,
  SpriteConfig,
  VaultBootstrap,
  VaultHealthSummary,
  VaultSettings,
} from '../shared/types.js';
import {
  buildAssetReferenceBlock,
  callAppTool,
  copyTextReliably,
  createVaultApp,
  readHostCaps,
  syncHostTheme,
  type HostCaps,
} from './bridge.js';
import { ASSET_DRAG_MIME, AssetCard } from './components/AssetCard.js';
import { BatchSelectionDock } from './components/BatchSelectionDock.js';
import { CollectionManageModal } from './components/CollectionManageModal.js';
import {
  CollectionQuickPopover,
  type CollectionQuickMenuState,
} from './components/CollectionQuickPopover.js';
import { CompactFilterBar } from './components/CompactFilterBar.js';
import { FilterSidebar } from './components/FilterSidebar.js';
import { ImportModal } from './components/ImportModal.js';
import { InlineCardView } from './components/InlineCardView.js';
import { InspectorPanel } from './components/InspectorPanel.js';
import { LightboxModal } from './components/LightboxModal.js';
import { ScaleCompareModal } from './components/ScaleCompareModal.js';
import { SettingsModal } from './components/SettingsModal.js';
import { VaultBatchRepairModal } from './components/VaultBatchRepairModal.js';

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function isExternalFileDrag(e: React.DragEvent): boolean {
  const types = Array.from(e.dataTransfer?.types || []);
  return types.includes('Files') && !types.includes(ASSET_DRAG_MIME);
}

function isInternalAssetDrag(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer?.types || []).includes(ASSET_DRAG_MIME);
}

export const VaultApp: React.FC = () => {
  const appRef = useRef<App | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const themeModeRef = useRef<'auto' | 'dark' | 'light'>('auto');
  const viewModeRef = useRef<'vault' | 'card'>('vault');
  const fileDragDepthRef = useRef(0);

  const [connected, setConnected] = useState(false);
  const [caps, setCaps] = useState<HostCaps>({
    canUpdateContext: false,
    canSendMessage: false,
    canOpenLink: false,
    canCallTools: false,
  });

  const [payload, setPayload] = useState<AppPayload | null>(null);
  const [bootstrap, setBootstrap] = useState<VaultBootstrap | null>(null);
  const [compact, setCompact] = useState(false);

  // Multi-axis smart filters
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<AssetCategory | 'all'>('all');
  const [collectionFilter, setCollectionFilter] = useState('');
  const [usageFilters, setUsageFilters] = useState<string[]>([]);
  const [styleFilters, setStyleFilters] = useState<string[]>([]);
  const [genreFilters, setGenreFilters] = useState<string[]>([]);
  const [sourceFilter, setSourceFilter] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const [quickLens, setQuickLens] = useState<'all' | 'pixel_family' | 'related'>('all');
  const [sortBy, setSortBy] = useState<'updated' | 'name' | 'size'>('updated');
  const [groupMode, setGroupMode] = useState<'grid' | 'collection'>('grid');

  // Group header inline collection rename/delete & drag drop highlight
  const [renamingCol, setRenamingCol] = useState<string | null>(null);
  const [renameColDraft, setRenameColDraft] = useState('');
  const [deletingCol, setDeletingCol] = useState<string | null>(null);
  const [dropTargetCol, setDropTargetCol] = useState<string | null>(null);

  // Card floating collection quick-menu popover
  const [colMenu, setColMenu] = useState<CollectionQuickMenuState | null>(null);

  // Selection & modals
  const [selectedId, setSelectedId] = useState<string>('');
  const [lightbox, setLightbox] = useState<{ assetId: string; relPath?: string } | null>(null);
  const [refIds, setRefIds] = useState<string[]>([]);
  const [showImport, setShowImport] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showBatchRepair, setShowBatchRepair] = useState(false);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [vaultHealth, setVaultHealth] = useState<VaultHealthSummary | null>(null);
  const [manageColModal, setManageColModal] = useState<{ open: boolean; focus?: string }>({ open: false });
  const [draggingOver, setDraggingOver] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [toast, setToast] = useState('');

  const toastTimerRef = useRef<number | null>(null);
  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), 3200);
  };

  useEffect(() => {
    themeModeRef.current = bootstrap?.settings.themeMode || payload?.themeMode || 'auto';
  }, [bootstrap?.settings.themeMode, payload?.themeMode]);

  useEffect(() => {
    const app = createVaultApp();
    appRef.current = app;

    app.ontoolresult = (result) => {
      const sc = result.structuredContent as AppPayload | undefined;
      if (!sc) return;
      viewModeRef.current = sc.viewMode || 'vault';
      setPayload(sc);
      if (sc.themeMode) {
        themeModeRef.current = sc.themeMode;
        syncHostTheme(app, sc.themeMode);
      }
      if (sc.bootstrap) {
        setBootstrap(sc.bootstrap);
        themeModeRef.current = sc.bootstrap.settings.themeMode;
        syncHostTheme(app, sc.bootstrap.settings.themeMode);
      }
      if (sc.initialQuery) setQuery(sc.initialQuery);
      if (sc.initialCategory) setCategory(sc.initialCategory);
      if (sc.initialCollection) setCollectionFilter(sc.initialCollection);
      if (sc.selectedAssetId) setSelectedId(sc.selectedAssetId);
      if (sc.viewMode === 'card') {
        document.body.classList.add('inline-card-mode');
      } else {
        document.body.classList.remove('inline-card-mode');
      }
    };

    app.onhostcontextchanged = () => {
      syncHostTheme(app, themeModeRef.current);
    };

    void (async () => {
      try {
        await app.connect();
        setConnected(true);
        setCaps(readHostCaps(app));
        syncHostTheme(app, themeModeRef.current);
        // Skip redundant full-vault bootstrap RPC if opened purely as an inline card
        const isCardMode = () => viewModeRef.current === 'card';
        if (!isCardMode()) {
          const fresh = await callAppTool<VaultBootstrap>(app, 'app_get_bootstrap', {});
          if (fresh && fresh.settings && !isCardMode()) {
            setBootstrap((prev) => prev || fresh);
            themeModeRef.current = fresh.settings.themeMode;
            syncHostTheme(app, fresh.settings.themeMode);
          }
        }
      } catch {
        setConnected(true);
      }
    })();
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width || window.innerWidth;
      setCompact(w < 860);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!colMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setColMenu(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [colMenu]);

  // Refresh lightweight whole-vault health badge count whenever assets count or timestamps change
  useEffect(() => {
    const app = appRef.current;
    if (!app || !connected || payload?.viewMode === 'card' || !bootstrap) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await callAppTool<{ summary: VaultHealthSummary }>(app, 'app_diagnose_all_assets', {});
        if (!cancelled && res.summary) setVaultHealth(res.summary);
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connected, payload?.viewMode, bootstrap?.assets.length]);

  const assets = bootstrap?.assets || [];
  const allCollections = bootstrap?.allCollections || [];

  const populatedUsageTags = useMemo(() => {
    const counts = bootstrap?.usageCounts || {};
    return (bootstrap?.allUsageTags || [])
      .filter((t) => (counts[t] || 0) > 0 || usageFilters.includes(t))
      .sort((a, b) => (counts[b] || 0) - (counts[a] || 0));
  }, [bootstrap, usageFilters]);

  const populatedStyleTags = useMemo(() => {
    const counts = bootstrap?.styleCounts || {};
    return (bootstrap?.allStyleTags || [])
      .filter((t) => (counts[t] || 0) > 0 || styleFilters.includes(t))
      .sort((a, b) => (counts[b] || 0) - (counts[a] || 0));
  }, [bootstrap, styleFilters]);

  const populatedGenreTags = useMemo(() => {
    const counts = bootstrap?.genreCounts || {};
    return (bootstrap?.allGenreTags || [])
      .filter((t) => (counts[t] || 0) > 0 || genreFilters.includes(t))
      .sort((a, b) => (counts[b] || 0) - (counts[a] || 0));
  }, [bootstrap, genreFilters]);

  const populatedSourceTools = useMemo(() => {
    const counts = bootstrap?.sourceCounts || {};
    return (bootstrap?.allSourceTools || [])
      .filter((t) => (counts[t] || 0) > 0 || sourceFilter === t)
      .sort((a, b) => (counts[b] || 0) - (counts[a] || 0));
  }, [bootstrap, sourceFilter]);

  const filteredAssets = useMemo(() => {
    const rawQ = query.trim().toLowerCase();
    const qTokens = rawQ ? rawQ.split(/\s+/).filter(Boolean) : [];

    const list = assets.filter((a) => {
      if (favOnly && !a.favorite) return false;
      if (quickLens === 'pixel_family' && !isPixelArtStyleAsset(a)) return false;
      if (quickLens === 'related') {
        const hasOut = (a.relations?.length || 0) > 0;
        const hasIn = assets.some((other) => other.relations?.some((r) => r.targetId === a.id));
        if (!hasOut && !hasIn) return false;
      }
      if (category !== 'all' && a.category !== category) return false;
      if (collectionFilter) {
        if (collectionFilter === '__uncollected__') {
          if (a.collections.length > 0) return false;
        } else if (!a.collections.includes(collectionFilter)) {
          return false;
        }
      }
      if (usageFilters.length > 0 && !usageFilters.every((t) => a.usageTags.includes(t))) return false;
      if (styleFilters.length > 0 && !styleFilters.every((t) => a.styleTags.includes(t))) return false;
      if (genreFilters.length > 0 && !genreFilters.every((t) => a.genreTags.includes(t))) return false;
      if (sourceFilter && a.sourceTool !== sourceFilter) return false;
      if (qTokens.length > 0) {
        const hay = [
          a.name,
          a.slug || '',
          a.notes,
          a.sourceTool,
          a.comfyPrompt,
          a.sourceProjectPath,
          a.spec?.baseSize || '',
          a.spec?.perspective || '',
          a.spec?.facing || '',
          ...a.collections,
          ...a.usageTags,
          ...a.styleTags,
          ...a.genreTags,
          ...a.files.map((f) => f.name),
        ]
          .join(' ')
          .toLowerCase();
        if (!qTokens.every((tok) => hay.includes(tok))) return false;
      }
      return true;
    });

    if (sortBy === 'name') {
      return [...list].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    }
    if (sortBy === 'size') {
      return [...list].sort((a, b) => b.totalSize - a.totalSize);
    }
    return [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [
    assets,
    query,
    category,
    collectionFilter,
    usageFilters,
    styleFilters,
    genreFilters,
    sourceFilter,
    favOnly,
    quickLens,
    sortBy,
  ]);

  const favCount = useMemo(() => assets.filter((a) => a.favorite).length, [assets]);
  const uncollectedCount = useMemo(() => assets.filter((a) => a.collections.length === 0).length, [assets]);
  const pixelFamilyCount = useMemo(() => assets.filter((a) => isPixelArtStyleAsset(a)).length, [assets]);

  const activeFilterCount =
    (category !== 'all' ? 1 : 0) +
    (collectionFilter ? 1 : 0) +
    usageFilters.length +
    styleFilters.length +
    genreFilters.length +
    (sourceFilter ? 1 : 0) +
    (favOnly ? 1 : 0) +
    (quickLens !== 'all' ? 1 : 0);

  const hasActiveFilters = Boolean(query) || activeFilterCount > 0;

  const groupedByCollection = useMemo(() => {
    const map = new Map<string, AssetItem[]>();
    if (!hasActiveFilters) {
      for (const col of allCollections) map.set(col, []);
    }
    for (const a of filteredAssets) {
      const keys = a.collections.length > 0 ? a.collections : ['未归类合集'];
      for (const k of keys) {
        const arr = map.get(k) || [];
        arr.push(a);
        map.set(k, arr);
      }
    }
    return Array.from(map.entries()).sort(([ka], [kb]) => {
      if (ka === '未归类合集') return 1;
      if (kb === '未归类合集') return -1;
      return ka.localeCompare(kb, 'zh-CN');
    });
  }, [filteredAssets, allCollections, hasActiveFilters]);

  const selectedAsset = useMemo(
    () => assets.find((a) => a.id === selectedId) || null,
    [assets, selectedId],
  );

  const lightboxAsset = useMemo(
    () => (lightbox ? assets.find((a) => a.id === lightbox.assetId) || null : null),
    [assets, lightbox],
  );

  const colMenuAsset = useMemo(
    () => (colMenu ? assets.find((a) => a.id === colMenu.assetId) || null : null),
    [assets, colMenu],
  );

  const pickedRefAssets = useMemo(
    () => refIds.map((id) => assets.find((a) => a.id === id)).filter((a): a is AssetItem => Boolean(a)),
    [refIds, assets],
  );

  const toggleMulti = (setter: React.Dispatch<React.SetStateAction<string[]>>, tag: string) => {
    setter((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]));
  };

  const pushReferencesToHost = async (items: AssetItem[]) => {
    const app = appRef.current;
    if (!app) return;
    if (!caps.canUpdateContext) {
      const text = items.map((it) => buildAssetReferenceBlock(it, assets)).join('\n\n');
      const ok = await copyTextReliably(app, text);
      showToast(ok ? `已复制 ${items.length} 项结构化参考说明，直接 Ctrl+V 粘贴发给 AI` : '复制失败');
      return;
    }

    if (items.length === 0) {
      await app.updateModelContext({ content: [] });
      showToast('已清空本次对话的素材参考');
      return;
    }

    const groupLabel = items.length > 1 ? `游戏素材参考 (${items.length}项)` : undefined;
    await app.updateModelContext({
      content: items.map((a) => ({
        type: 'text' as const,
        text: buildAssetReferenceBlock(a, assets),
        _meta: {
          'com.google.antigravity/ui': {
            label: `素材: ${a.name}`,
            description: `${a.folderPath}${a.spec?.baseSize ? ` · ${a.spec.baseSize}` : ''}${a.notes ? ` · ${a.notes.slice(0, 50)}` : ''}`,
            ...(groupLabel ? { group: { label: groupLabel } } : {}),
          },
        },
      })),
    });
    showToast(`已将 ${items.length} 项素材挂载为本次对话 AI 参考`);
  };

  const handleScan = async () => {
    const app = appRef.current;
    if (!app) return;
    setScanning(true);
    try {
      const fresh = await callAppTool<VaultBootstrap>(app, 'app_scan_vault', {});
      setBootstrap(fresh);
      showToast(`已刷新，当前共 ${fresh.assets.length} 项素材`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '刷新失败');
    } finally {
      setScanning(false);
    }
  };

  const handleBootstrapUpdated = (nextBootstrap: VaultBootstrap, nextSelectedId?: string) => {
    setBootstrap(nextBootstrap);
    if (nextSelectedId) {
      setSelectedId(nextSelectedId);
      setLightbox((prev) =>
        prev
          ? {
              assetId: nextSelectedId,
              relPath: prev.assetId === nextSelectedId ? prev.relPath : undefined,
            }
          : null,
      );
    }
  };

  const handleUpdateAsset = async (id: string, patch: Record<string, unknown>) => {
    const app = appRef.current;
    if (!app) return;
    try {
      const res = await callAppTool<{ asset: AssetItem; bootstrap: VaultBootstrap }>(app, 'app_update_asset', {
        id,
        ...patch,
      });
      if (res.bootstrap) setBootstrap(res.bootstrap);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '更新失败');
    }
  };

  const handleSaveFileSprite = async (id: string, relPath: string, sprite: SpriteConfig) => {
    const app = appRef.current;
    if (!app) return;
    try {
      const res = await callAppTool<{ asset: AssetItem; bootstrap: VaultBootstrap }>(app, 'app_update_file_sprite', {
        id,
        relPath,
        sprite,
      });
      if (res.bootstrap) setBootstrap(res.bootstrap);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '保存序列帧设置失败');
    }
  };

  const handleSaveFileRole = async (id: string, relPath: string, role: FileRole) => {
    const app = appRef.current;
    if (!app) return;
    try {
      const res = await callAppTool<{ asset: AssetItem; bootstrap: VaultBootstrap }>(app, 'app_update_file_role', {
        id,
        relPath,
        role,
      });
      if (res.bootstrap) setBootstrap(res.bootstrap);
      showToast(`已更新文件角色：${relPath}`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '更新文件角色失败');
    }
  };

  const handleSyncFromSource = async (assetId: string) => {
    const app = appRef.current;
    if (!app) return;
    try {
      const res = await callAppTool<{ syncedFiles: string[]; bootstrap: VaultBootstrap }>(
        app,
        'app_sync_from_source',
        { id: assetId },
      );
      if (res.bootstrap) setBootstrap(res.bootstrap);
      showToast(
        res.syncedFiles.length > 0
          ? `已从源工程同步更新 ${res.syncedFiles.length} 个文件`
          : '源工程中的同名文件均无变化，已是最新',
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : '源工程同步失败');
    }
  };

  const handleExportToProject = async (
    assetId: string,
    options?: { generateGodotTres?: boolean; includeRelated?: boolean },
  ) => {
    const app = appRef.current;
    if (!app) return;
    try {
      const res = await callAppTool<{
        cancelled?: boolean;
        exportedDir?: string;
        copiedFiles?: string[];
        generatedFiles?: string[];
        exportedRelated?: Array<{ name: string; slug: string }>;
        warnings?: string[];
        isGodotProject?: boolean;
      }>(app, 'app_export_to_project', {
        assetId,
        generateGodotTres: Boolean(options?.generateGodotTres),
        includeRelated: Boolean(options?.includeRelated),
      });
      if (res.cancelled) return;
      const genExtra = res.generatedFiles?.length ? ` + ${res.generatedFiles.join(', ')}` : '';
      const relExtra = res.exportedRelated?.length
        ? `（连带导出 ${res.exportedRelated.length} 项配套）`
        : '';
      const warnExtra = res.warnings?.length ? `（提示：${res.warnings[0]}）` : '';
      showToast(
        `已导出 ${res.copiedFiles?.length || 0} 个引擎文件${genExtra}${relExtra} 到 ${res.exportedDir}${res.isGodotProject ? ' (Godot)' : ''}${warnExtra}`,
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : '导出失败');
    }
  };

  const handleCreateCollection = async (name: string) => {
    const clean = name.trim();
    const app = appRef.current;
    if (!app || !clean) return;
    try {
      const res = await callAppTool<{ bootstrap: VaultBootstrap }>(app, 'app_manage_collection', {
        action: 'create',
        name: clean,
      });
      if (res.bootstrap) setBootstrap(res.bootstrap);
      showToast(`已创建合集「${clean}」`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '创建合集失败');
    }
  };

  const handleRenameCollection = async (oldName: string, newName: string) => {
    const clean = newName.trim();
    const app = appRef.current;
    if (!app || !clean || clean === oldName) return;
    try {
      const res = await callAppTool<{
        updatedAssets: number;
        merged: boolean;
        bootstrap: VaultBootstrap;
      }>(app, 'app_manage_collection', {
        action: 'rename',
        name: oldName,
        newName: clean,
      });
      if (res.bootstrap) setBootstrap(res.bootstrap);
      if (collectionFilter === oldName) setCollectionFilter(clean);
      showToast(
        res.merged
          ? `已将合集「${oldName}」合并到「${clean}」（同步 ${res.updatedAssets} 项素材）`
          : `已重命名合集为「${clean}」（同步 ${res.updatedAssets} 项素材）`,
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : '重命名失败');
    }
  };

  const handleDeleteCollection = async (name: string) => {
    const app = appRef.current;
    if (!app) return;
    try {
      const res = await callAppTool<{ updatedAssets: number; bootstrap: VaultBootstrap }>(
        app,
        'app_manage_collection',
        { action: 'delete', name },
      );
      if (res.bootstrap) setBootstrap(res.bootstrap);
      if (collectionFilter === name) setCollectionFilter('');
      showToast(`已删除合集「${name}」（保留全部 ${res.updatedAssets} 项素材文件）`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '删除合集失败');
    }
  };

  const handleToggleAssetCollection = async (asset: AssetItem, colName: string) => {
    const exists = asset.collections.includes(colName);
    const nextCols = exists ? asset.collections.filter((c) => c !== colName) : [...asset.collections, colName];
    await handleUpdateAsset(asset.id, { collections: nextCols });
    showToast(exists ? `已将「${asset.name}」移出合集「${colName}」` : `已将「${asset.name}」加入合集「${colName}」`);
  };

  const handleBatchCollectionOp = async (
    ids: string[],
    op: {
      addCollection?: string;
      removeCollection?: string;
      moveFromCollection?: string;
      moveToCollection?: string;
      clearCollections?: boolean;
      addRelation?: AssetRelation;
    },
    successMsg: string,
  ) => {
    const app = appRef.current;
    if (!app || ids.length === 0) return;
    try {
      const res = await callAppTool<{ updatedCount: number; bootstrap: VaultBootstrap }>(
        app,
        'app_batch_update_assets',
        { ids, ...op },
      );
      if (res.bootstrap) setBootstrap(res.bootstrap);
      showToast(successMsg.replace('{n}', String(res.updatedCount)));
    } catch (e) {
      showToast(e instanceof Error ? e.message : '整理合集失败');
    }
  };

  const handleDropAssetsToCollection = async (e: React.DragEvent, targetCol: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTargetCol(null);
    const raw = e.dataTransfer?.getData(ASSET_DRAG_MIME);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as { ids?: string[]; sourceCollection?: string };
      const ids = Array.isArray(parsed.ids) ? parsed.ids : [];
      if (ids.length === 0) return;
      const srcCol = parsed.sourceCollection || '';

      if (targetCol === '__uncollected__') {
        if (srcCol && srcCol !== '未归类合集') {
          await handleBatchCollectionOp(ids, { removeCollection: srcCol }, `已将 {n} 项素材从合集「${srcCol}」移出`);
        } else {
          await handleBatchCollectionOp(ids, { clearCollections: true }, `已将 {n} 项素材移出全部合集`);
        }
        return;
      }

      if (srcCol && srcCol !== targetCol && srcCol !== '未归类合集') {
        await handleBatchCollectionOp(
          ids,
          { moveFromCollection: srcCol, moveToCollection: targetCol },
          `已将 {n} 项素材从「${srcCol}」移动到「${targetCol}」`,
        );
      } else {
        await handleBatchCollectionOp(ids, { addCollection: targetCol }, `已将 {n} 项素材加入合集「${targetCol}」`);
      }
    } catch {
      // ignore invalid drag payload
    }
  };

  const handleDeleteAsset = async (id: string) => {
    const app = appRef.current;
    if (!app) return;
    try {
      const res = await callAppTool<{ bootstrap: VaultBootstrap }>(app, 'app_delete_asset', { id });
      if (res.bootstrap) setBootstrap(res.bootstrap);
      if (selectedId === id) setSelectedId('');
      setRefIds((prev) => prev.filter((r) => r !== id));
      showToast('已安全移入 _trash 回收站');
    } catch (e) {
      showToast(e instanceof Error ? e.message : '移除失败');
    }
  };

  const handleUploadFiles = async (params: {
    name?: string;
    category?: AssetCategory;
    collections?: string[];
    sourceTool?: string;
    notes?: string;
    files: Array<{ relPath: string; base64: string }>;
  }) => {
    const app = appRef.current;
    if (!app) return;
    const res = await callAppTool<{ asset: AssetItem; bootstrap: VaultBootstrap }>(app, 'app_upload_files', params);
    if (res.bootstrap) setBootstrap(res.bootstrap);
    if (res.asset) setSelectedId(res.asset.id);
    showToast(`已导入：${res.asset?.name || '新素材'}`);
  };

  const handleImportPaths = async (params: {
    paths: string[];
    name?: string;
    category?: AssetCategory;
    collections?: string[];
    sourceTool?: string;
    notes?: string;
  }) => {
    const app = appRef.current;
    if (!app) return;
    const res = await callAppTool<{ asset: AssetItem; bootstrap: VaultBootstrap }>(app, 'app_import_paths', params);
    if (res.bootstrap) setBootstrap(res.bootstrap);
    if (res.asset) setSelectedId(res.asset.id);
    showToast(`已导入：${res.asset?.name || '新素材'}`);
  };

  const handlePickNative = async (
    kind: 'files' | 'folder',
    meta?: {
      name?: string;
      category?: AssetCategory;
      collections?: string[];
      sourceTool?: string;
      notes?: string;
    },
  ) => {
    const app = appRef.current;
    if (!app) return;
    const res = await callAppTool<{ cancelled: boolean; asset?: AssetItem; bootstrap?: VaultBootstrap }>(
      app,
      'app_pick_native_dialog',
      { kind, autoImport: true, ...(meta || {}) },
    );
    if (res.cancelled) return;
    if (res.bootstrap) setBootstrap(res.bootstrap);
    if (res.asset) setSelectedId(res.asset.id);
    showToast(`已导入：${res.asset?.name || '新素材'}`);
  };

  const handleGenerateBlendPreview = async (assetId: string, blendRelPath: string) => {
    const app = appRef.current;
    if (!app) return;
    try {
      const res = await callAppTool<{ asset: AssetItem; bootstrap: VaultBootstrap }>(
        app,
        'app_generate_blend_preview',
        { assetId, blendRelPath },
      );
      if (res.bootstrap) setBootstrap(res.bootstrap);
      showToast('已生成 3D 预览，现在可以直接拖拽旋转查看');
    } catch (e) {
      showToast(e instanceof Error ? e.message : '生成 3D 预览失败');
    }
  };

  const handleOpenLocal = (
    mode: 'folder' | 'default' | 'blender' | 'vault' | 'source_project',
    assetId?: string,
    relPath?: string,
  ) => {
    const app = appRef.current;
    if (!app) return;
    void callAppTool(app, 'app_open_local', { mode, assetId, relPath }).catch((e) => {
      showToast(e instanceof Error ? e.message : '打开失败');
    });
  };

  const handleSaveSettings = async (patch: Partial<VaultSettings>) => {
    const app = appRef.current;
    if (!app) return;
    const res = await callAppTool<{ bootstrap: VaultBootstrap }>(app, 'app_save_settings', patch);
    if (res.bootstrap) {
      setBootstrap(res.bootstrap);
      themeModeRef.current = res.bootstrap.settings.themeMode;
      syncHostTheme(app, res.bootstrap.settings.themeMode);
    }
    showToast('设置已保存');
  };

  const handleAddCustomTag = async (
    group: 'collections' | 'usageTags' | 'styleTags' | 'genreTags' | 'sourceTools',
    tag: string,
  ) => {
    const app = appRef.current;
    if (!app) return;
    const res = await callAppTool<{ bootstrap: VaultBootstrap }>(app, 'app_manage_taxonomy', {
      action: 'add',
      group,
      tag,
    });
    if (res.bootstrap) setBootstrap(res.bootstrap);
  };

  const handleDropFiles = async (e: React.DragEvent) => {
    e.preventDefault();
    fileDragDepthRef.current = 0;
    setDraggingOver(false);
    if (!isExternalFileDrag(e)) return;
    const list = e.dataTransfer?.files;
    if (!list || list.length === 0) return;
    try {
      const payloadFiles: Array<{ relPath: string; base64: string }> = [];
      for (const f of Array.from(list)) {
        payloadFiles.push({ relPath: f.name, base64: await fileToBase64(f) });
      }
      const cols =
        collectionFilter && collectionFilter !== '__uncollected__' ? [collectionFilter] : undefined;
      await handleUploadFiles({ files: payloadFiles, collections: cols });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '拖拽导入失败');
    }
  };

  const toggleRefId = (id: string) => {
    setRefIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const clearFilters = () => {
    setQuery('');
    setCategory('all');
    setCollectionFilter('');
    setUsageFilters([]);
    setStyleFilters([]);
    setGenreFilters([]);
    setSourceFilter('');
    setFavOnly(false);
    setQuickLens('all');
  };

  if (payload?.viewMode === 'card' && appRef.current) {
    return (
      <InlineCardView
        app={appRef.current}
        title={payload.cardTitle || '游戏素材库'}
        subtitle={payload.cardSubtitle}
        assets={payload.cardAssets || []}
        previewBaseUrl={payload.previewBaseUrl || bootstrap?.previewBaseUrl || ''}
        canCallTools={caps.canCallTools}
      />
    );
  }

  const currentColContext =
    collectionFilter && collectionFilter !== '__uncollected__' ? collectionFilter : undefined;

  const renderCard = (a: AssetItem, groupCol?: string) => (
    <AssetCard
      key={`${groupCol || 'grid'}::${a.id}`}
      app={appRef.current!}
      asset={a}
      previewBaseUrl={bootstrap?.previewBaseUrl || ''}
      selected={selectedId === a.id}
      refPicked={refIds.includes(a.id)}
      dragAssetIds={refIds}
      sourceCollection={groupCol || currentColContext}
      onSelect={() => setSelectedId(a.id)}
      onOpenLightbox={() => {
        setSelectedId(a.id);
        setLightbox({ assetId: a.id });
      }}
      onToggleRef={(e) => {
        e.stopPropagation();
        toggleRefId(a.id);
      }}
      onOpenCollectionMenu={(anchor, srcCol) => {
        setColMenu({ assetId: a.id, x: anchor.x, y: anchor.y, sourceCollection: srcCol });
      }}
    />
  );

  return (
    <div
      ref={rootRef}
      className={`vault-shell ${compact ? 'compact' : ''}`}
      onDragEnter={(e) => {
        if (!isExternalFileDrag(e)) return;
        e.preventDefault();
        fileDragDepthRef.current += 1;
        setDraggingOver(true);
      }}
      onDragOver={(e) => {
        if (!isExternalFileDrag(e)) return;
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!isExternalFileDrag(e)) return;
        fileDragDepthRef.current = Math.max(0, fileDragDepthRef.current - 1);
        if (fileDragDepthRef.current === 0) setDraggingOver(false);
      }}
      onDrop={(e) => void handleDropFiles(e)}
    >
      <header className="vault-header">
        <div className="brand-mark">
          <div className="brand-orb">
            <Layers size={15} />
          </div>
          {!compact && <span className="brand-title">游戏素材库</span>}
          <span className="brand-count">{assets.length}</span>
        </div>

        <div className="search-wrap">
          <Search size={14} className="search-icon" />
          <input
            className="search-input"
            placeholder="搜名称、多关键词(空格分词)、合集、规格..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="search-clear" onClick={() => setQuery('')}>
              <X size={13} />
            </button>
          )}
        </div>

        <button type="button" className="btn btn-primary" onClick={() => setShowImport(true)}>
          <Plus size={14} /> {compact ? '导入' : '导入素材'}
        </button>

        <button
          type="button"
          className={`btn ${vaultHealth && vaultHealth.assetsWithIssues > 0 ? 'header-repair-alert' : ''}`}
          style={{ padding: compact ? '0 8px' : '0 10px' }}
          onClick={() => setShowBatchRepair(true)}
          title={
            vaultHealth && vaultHealth.assetsWithIssues > 0
              ? `全库共有 ${vaultHealth.assetsWithIssues} 项素材可一键标准化整理或修复格式，无需逐个点击`
              : '全库目录结构与格式体检（一键标准化全部素材）'
          }
        >
          <Wrench size={13.5} />
          {!compact && <span>一键修复</span>}
          {vaultHealth && vaultHealth.assetsWithIssues > 0 && (
            <span className="repair-badge">{vaultHealth.assetsWithIssues}</span>
          )}
        </button>

        <button
          type="button"
          className="btn btn-icon"
          onClick={() => void handleScan()}
          title="重新扫描本地素材库文件夹"
          disabled={scanning}
        >
          <RefreshCw size={14} style={scanning ? { animation: 'spin 0.9s linear infinite' } : undefined} />
        </button>

        <button
          type="button"
          className="btn btn-icon"
          onClick={() => setShowSettings(true)}
          title="素材库路径与工具设置"
        >
          <Settings size={14} />
        </button>
      </header>

      {compact && (
        <CompactFilterBar
          bootstrap={bootstrap}
          totalAssetsCount={assets.length}
          favCount={favCount}
          favOnly={favOnly}
          quickLens={quickLens}
          category={category}
          collectionFilter={collectionFilter}
          usageFilters={usageFilters}
          styleFilters={styleFilters}
          genreFilters={genreFilters}
          sourceFilter={sourceFilter}
          allCollections={allCollections}
          populatedUsageTags={populatedUsageTags}
          populatedStyleTags={populatedStyleTags}
          populatedGenreTags={populatedGenreTags}
          populatedSourceTools={populatedSourceTools}
          onSetFavOnly={setFavOnly}
          onResetQuickLens={() => setQuickLens('all')}
          onSetCategory={setCategory}
          onSetCollectionFilter={setCollectionFilter}
          onToggleUsage={(t) => toggleMulti(setUsageFilters, t)}
          onToggleStyle={(t) => toggleMulti(setStyleFilters, t)}
          onToggleGenre={(t) => toggleMulti(setGenreFilters, t)}
          onSetSourceFilter={setSourceFilter}
          onOpenManageCollections={(focus) => setManageColModal({ open: true, focus })}
        />
      )}

      <div className="vault-body">
        {!compact && (
          <FilterSidebar
            bootstrap={bootstrap}
            totalAssetsCount={assets.length}
            favCount={favCount}
            uncollectedCount={uncollectedCount}
            hasActiveFilters={hasActiveFilters}
            favOnly={favOnly}
            category={category}
            collectionFilter={collectionFilter}
            usageFilters={usageFilters}
            styleFilters={styleFilters}
            genreFilters={genreFilters}
            sourceFilter={sourceFilter}
            allCollections={allCollections}
            populatedUsageTags={populatedUsageTags}
            populatedStyleTags={populatedStyleTags}
            populatedGenreTags={populatedGenreTags}
            populatedSourceTools={populatedSourceTools}
            dropTargetCol={dropTargetCol}
            onSetDropTargetCol={setDropTargetCol}
            onClearFilters={clearFilters}
            onToggleFavOnly={() => setFavOnly((v) => !v)}
            onSetCategory={setCategory}
            onSetCollectionFilter={setCollectionFilter}
            onToggleUsage={(t) => toggleMulti(setUsageFilters, t)}
            onToggleStyle={(t) => toggleMulti(setStyleFilters, t)}
            onToggleGenre={(t) => toggleMulti(setGenreFilters, t)}
            onSetSourceFilter={setSourceFilter}
            onOpenManageCollections={(focus) => setManageColModal({ open: true, focus })}
            onCreateCollection={handleCreateCollection}
            onRenameCollection={handleRenameCollection}
            onDeleteCollection={handleDeleteCollection}
            onDropAssetsToCollection={handleDropAssetsToCollection}
          />
        )}

        <main className="gallery-pane">
          {assets.length > 0 && (
            <div className="gallery-toolbar">
              <div className="active-filter-pills">
                <span>显示 {filteredAssets.length} 项</span>
                <div className="quick-lens-row">
                  <button
                    type="button"
                    className={`tag-chip ${quickLens === 'pixel_family' ? 'active' : ''}`}
                    onClick={() => setQuickLens((l) => (l === 'pixel_family' ? 'all' : 'pixel_family'))}
                    title="跨分类同时展示 2D 像素图与 3D 像素/体素模型"
                  >
                    像素系(2D+3D) <span className="chip-cnt">{pixelFamilyCount}</span>
                  </button>
                  <button
                    type="button"
                    className={`tag-chip ${quickLens === 'related' ? 'active' : ''}`}
                    onClick={() => setQuickLens((l) => (l === 'related' ? 'all' : 'related'))}
                    title="仅看已建立弹药/特效/音效/同源配套关联的素材"
                  >
                    已配关联
                  </button>
                </div>
                {favOnly && (
                  <span className="tag-chip active" onClick={() => setFavOnly(false)}>
                    收藏 <X size={10} />
                  </span>
                )}
                {collectionFilter && (
                  <span className="tag-chip active" onClick={() => setCollectionFilter('')}>
                    合集: {collectionFilter === '__uncollected__' ? '未归类' : collectionFilter} <X size={10} />
                  </span>
                )}
                {collectionFilter && collectionFilter !== '__uncollected__' && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ height: 23, fontSize: 11 }}
                    onClick={() => setManageColModal({ open: true, focus: collectionFilter })}
                    title="重命名、删除或管理此合集内的素材"
                  >
                    <Pencil size={10.5} /> 编辑此合集
                  </button>
                )}
                {category !== 'all' && (
                  <span className="tag-chip active" onClick={() => setCategory('all')}>
                    {getCategoryShortLabel(category)} <X size={10} />
                  </span>
                )}
                {usageFilters.map((t) => (
                  <span key={`u-${t}`} className="tag-chip active" onClick={() => toggleMulti(setUsageFilters, t)}>
                    {t} <X size={10} />
                  </span>
                ))}
                {styleFilters.map((t) => (
                  <span key={`s-${t}`} className="tag-chip active" onClick={() => toggleMulti(setStyleFilters, t)}>
                    {t} <X size={10} />
                  </span>
                ))}
                {genreFilters.map((t) => (
                  <span key={`g-${t}`} className="tag-chip active" onClick={() => toggleMulti(setGenreFilters, t)}>
                    {t} <X size={10} />
                  </span>
                ))}
                {sourceFilter && (
                  <span className="tag-chip active" onClick={() => setSourceFilter('')}>
                    {sourceFilter} <X size={10} />
                  </span>
                )}
                {hasActiveFilters && (
                  <button type="button" className="btn btn-sm" onClick={clearFilters}>
                    <X size={11} /> 清空
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <div className="segmented-toggle" title="切换网格平铺 / 按合集分组展示">
                  <button
                    type="button"
                    className={`seg-btn ${groupMode === 'grid' ? 'active' : ''}`}
                    onClick={() => setGroupMode('grid')}
                    title="平铺网格视图"
                  >
                    <LayoutGrid size={12} />
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${groupMode === 'collection' ? 'active' : ''}`}
                    onClick={() => setGroupMode('collection')}
                    title="按合集分组视图（支持拖拽跨合集移动）"
                  >
                    <FolderKanban size={12} />
                  </button>
                </div>
                <select
                  className="glass-select"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as 'updated' | 'name' | 'size')}
                >
                  <option value="updated">按最近更新</option>
                  <option value="name">按名称排序</option>
                  <option value="size">按体积大小</option>
                </select>
              </div>
            </div>
          )}

          <div className="gallery-scroll">
            {!connected ? (
              <div className="empty-vault-stage">
                <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>正在连接本地素材库...</span>
              </div>
            ) : assets.length === 0 ? (
              <div className="empty-vault-stage">
                <div className="empty-glass-card">
                  <div className="empty-orb">
                    <Layers size={26} />
                  </div>
                  <div style={{ fontSize: 16, fontWeight: 600 }}>你的本地游戏素材库已准备就绪</div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.65 }}>
                    直接把文件拖到这里、点击下方按钮导入，或者把素材直接放进本地文件夹
                    <br />
                    <code style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--accent-text)' }}>
                      {bootstrap?.settings.vaultDir || 'D:\\Projects\\_game_assets'}
                    </code>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 4 }}>
                    <button type="button" className="btn btn-primary" onClick={() => setShowImport(true)}>
                      <Upload size={14} /> 导入文件 / 路径
                    </button>
                    <button type="button" className="btn" onClick={() => void handlePickNative('folder')}>
                      <FolderPlus size={14} /> 导入本地文件夹
                    </button>
                    <button type="button" className="btn" onClick={() => handleOpenLocal('vault')}>
                      <FolderOpen size={14} /> 打开素材目录
                    </button>
                  </div>

                  <div className="empty-tips">
                    <div className="empty-tip-pill">
                      <strong>四角色精准导出</strong>
                      自动区分成品/引擎依赖/预览图/源工程，导出 Godot 干净无污染
                    </div>
                    <div className="empty-tip-pill">
                      <strong>合集与源工程联动</strong>
                      支持拖拽归集、一键从关联源工程同步最新修改
                    </div>
                    <div className="empty-tip-pill">
                      <strong>结构化 AI 参考</strong>
                      附带尺寸/视角/朝向/色板规格，复刻同系列素材稳不跑偏
                    </div>
                  </div>
                </div>
              </div>
            ) : filteredAssets.length === 0 ? (
              <div className="empty-vault-stage">
                <div className="empty-glass-card" style={{ maxWidth: 360, padding: '26px 22px' }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>当前组合筛选条件下没有素材</div>
                  <button type="button" className="btn btn-primary btn-sm" onClick={clearFilters}>
                    恢复显示全部 ({assets.length})
                  </button>
                </div>
              </div>
            ) : groupMode === 'collection' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {groupedByCollection.map(([colName, list]) => {
                  const isRealCol = colName !== '未归类合集';
                  const dropKey = isRealCol ? colName : '__uncollected__';
                  const isDropHot = dropTargetCol === dropKey;
                  const isRenaming = isRealCol && renamingCol === colName;
                  const isDeleting = isRealCol && deletingCol === colName;

                  return (
                    <section
                      key={colName}
                      className={`collection-group ${isDropHot ? 'drop-target-group' : ''}`}
                      onDragOver={(e) => {
                        if (!isInternalAssetDrag(e)) return;
                        e.preventDefault();
                        e.stopPropagation();
                        if (dropTargetCol !== dropKey) setDropTargetCol(dropKey);
                      }}
                      onDragLeave={(e) => {
                        if (e.currentTarget === e.target && dropTargetCol === dropKey) setDropTargetCol(null);
                      }}
                      onDrop={(e) => void handleDropAssetsToCollection(e, dropKey)}
                    >
                      <div className="collection-group-header">
                        {isRenaming ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1 }}>
                            <input
                              className="glass-input"
                              style={{ height: 26, maxWidth: 240, padding: '0 8px', fontSize: 12.5 }}
                              autoFocus
                              value={renameColDraft}
                              onChange={(e) => setRenameColDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  void handleRenameCollection(colName, renameColDraft);
                                  setRenamingCol(null);
                                }
                                if (e.key === 'Escape') setRenamingCol(null);
                              }}
                            />
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              style={{ height: 25 }}
                              onClick={() => {
                                void handleRenameCollection(colName, renameColDraft);
                                setRenamingCol(null);
                              }}
                            >
                              保存
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              style={{ height: 25 }}
                              onClick={() => setRenamingCol(null)}
                            >
                              取消
                            </button>
                          </div>
                        ) : isDeleting ? (
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flex: 1 }}>
                            <span style={{ fontSize: 12, color: 'var(--danger-text)' }}>
                              确认删除合集「{colName}」？（仅移除标签，保留全部素材）
                            </span>
                            <div style={{ display: 'flex', gap: 5 }}>
                              <button
                                type="button"
                                className="btn btn-sm"
                                style={{ height: 24 }}
                                onClick={() => setDeletingCol(null)}
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                style={{ height: 24 }}
                                onClick={() => {
                                  void handleDeleteCollection(colName);
                                  setDeletingCol(null);
                                }}
                              >
                                确认删除
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13 }}>
                              <FolderKanban size={14} style={{ color: isRealCol ? 'var(--accent-text)' : 'var(--text-muted)' }} />
                              {colName}
                              <span className="brand-count">{list.length}</span>
                            </span>
                            {isRealCol && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  style={{ height: 23, fontSize: 11 }}
                                  onClick={() => setManageColModal({ open: true, focus: colName })}
                                  title="勾选增删此合集里的素材"
                                >
                                  <ListChecks size={11} /> 管理素材
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  style={{ height: 23, fontSize: 11 }}
                                  onClick={() => {
                                    setDeletingCol(null);
                                    setRenamingCol(colName);
                                    setRenameColDraft(colName);
                                  }}
                                  title="重命名合集"
                                >
                                  <Pencil size={11} />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  style={{ height: 23, fontSize: 11, color: 'var(--danger-text)' }}
                                  onClick={() => {
                                    setRenamingCol(null);
                                    setDeletingCol(colName);
                                  }}
                                  title="删除合集（不删素材）"
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                      {list.length > 0 ? (
                        <div className="gallery-grid">{list.map((a) => renderCard(a, isRealCol ? colName : undefined))}</div>
                      ) : (
                        <div className="empty-collection-dropzone">
                          可将任意素材卡片拖拽到此区域，或点右上角「管理素材」加入
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            ) : (
              <div className="gallery-grid">{filteredAssets.map((a) => renderCard(a))}</div>
            )}
          </div>

          {pickedRefAssets.length > 0 && !(compact && selectedAsset) && (
            <BatchSelectionDock
              pickedRefAssets={pickedRefAssets}
              allAssets={assets}
              allCollections={allCollections}
              collectionFilter={collectionFilter}
              canUpdateContext={caps.canUpdateContext}
              onToggleRefId={toggleRefId}
              onClearSelection={() => setRefIds([])}
              onPushReferences={pushReferencesToHost}
              onOpenCompare={() => setShowCompareModal(true)}
              onBatchCollectionOp={handleBatchCollectionOp}
            />
          )}
        </main>

        {selectedAsset && appRef.current && (
          <InspectorPanel
            app={appRef.current}
            asset={selectedAsset}
            allAssets={assets}
            previewBaseUrl={bootstrap?.previewBaseUrl || ''}
            compact={compact}
            caps={caps}
            refPicked={refIds.includes(selectedAsset.id)}
            allCollections={allCollections}
            allUsageTags={bootstrap?.allUsageTags || []}
            allStyleTags={bootstrap?.allStyleTags || []}
            allGenreTags={bootstrap?.allGenreTags || []}
            allSourceTools={bootstrap?.allSourceTools || []}
            onClose={() => setSelectedId('')}
            onSelectAsset={(id) => setSelectedId(id)}
            onExpandLightbox={(relPath) => setLightbox({ assetId: selectedAsset.id, relPath })}
            onUpdate={handleUpdateAsset}
            onSaveFileSprite={handleSaveFileSprite}
            onSaveFileRole={handleSaveFileRole}
            onSyncFromSource={handleSyncFromSource}
            onExportToProject={handleExportToProject}
            onDelete={handleDeleteAsset}
            onGenerateBlendPreview={handleGenerateBlendPreview}
            onOpenLocal={(mode, id, rel) => handleOpenLocal(mode, id, rel)}
            onToggleRef={() => toggleRefId(selectedAsset.id)}
            onAttachSingleRef={async (a, withRelated) => {
              const baseList = refIds.includes(a.id)
                ? [...pickedRefAssets]
                : [a, ...pickedRefAssets.filter((x) => x.id !== a.id)];
              if (withRelated && a.relations?.length > 0) {
                const seen = new Set(baseList.map((x) => x.id));
                for (const rel of a.relations) {
                  if (seen.has(rel.targetId)) continue;
                  const target = assets.find((x) => x.id === rel.targetId);
                  if (target) {
                    seen.add(target.id);
                    baseList.push(target);
                  }
                }
              }
              await pushReferencesToHost(baseList);
            }}
            onAddCustomTag={handleAddCustomTag}
            onBootstrapUpdated={handleBootstrapUpdated}
            onToast={showToast}
          />
        )}
      </div>

      {colMenu && colMenuAsset && (
        <CollectionQuickPopover
          menu={colMenu}
          asset={colMenuAsset}
          allCollections={allCollections}
          onClose={() => setColMenu(null)}
          onToggleAssetCollection={handleToggleAssetCollection}
          onBatchCollectionOp={handleBatchCollectionOp}
        />
      )}

      {draggingOver && (
        <div className="drop-overlay">
          <Upload size={34} />
          <div style={{ fontSize: 15, fontWeight: 600 }}>松开鼠标即可收入游戏素材库</div>
          <div style={{ fontSize: 12, opacity: 0.78 }}>支持图片、序列帧、3D 模型、音频、特效等任意文件</div>
        </div>
      )}

      {showImport && (
        <ImportModal
          allCollections={allCollections}
          defaultCollection={collectionFilter}
          onClose={() => setShowImport(false)}
          onUploadFiles={handleUploadFiles}
          onImportPaths={handleImportPaths}
          onPickNative={handlePickNative}
        />
      )}

      {manageColModal.open && (
        <CollectionManageModal
          collections={allCollections}
          collectionCounts={bootstrap?.collectionCounts || {}}
          assets={assets}
          initialFocusCollection={manageColModal.focus}
          onClose={() => setManageColModal({ open: false })}
          onCreateCollection={handleCreateCollection}
          onRenameCollection={handleRenameCollection}
          onDeleteCollection={handleDeleteCollection}
          onToggleAssetCollection={handleToggleAssetCollection}
        />
      )}

      {showSettings && bootstrap && (
        <SettingsModal
          settings={bootstrap.settings}
          onClose={() => setShowSettings(false)}
          onSave={handleSaveSettings}
          onOpenVaultFolder={() => handleOpenLocal('vault')}
        />
      )}

      {showBatchRepair && appRef.current && (
        <VaultBatchRepairModal
          app={appRef.current}
          initialSummary={vaultHealth}
          onClose={() => setShowBatchRepair(false)}
          onSelectAsset={(id) => setSelectedId(id)}
          onBootstrapUpdated={(nextBoot, nextSummary, idRemap) => {
            setBootstrap(nextBoot);
            setVaultHealth(nextSummary);
            if (idRemap && selectedId && idRemap[selectedId]) {
              setSelectedId(idRemap[selectedId]);
            }
            if (idRemap && refIds.length > 0) {
              setRefIds((prev) => prev.map((rid) => idRemap[rid] || rid));
            }
          }}
          onToast={showToast}
        />
      )}

      {showCompareModal && pickedRefAssets.length >= 2 && appRef.current && (
        <ScaleCompareModal
          app={appRef.current}
          assets={pickedRefAssets.slice(0, 4)}
          onClose={() => setShowCompareModal(false)}
        />
      )}

      {lightboxAsset && appRef.current && (
        <LightboxModal
          app={appRef.current}
          asset={lightboxAsset}
          initialRelPath={lightbox?.relPath}
          previewBaseUrl={bootstrap?.previewBaseUrl || ''}
          onClose={() => setLightbox(null)}
          onUpdate={handleUpdateAsset}
          onSaveFileSprite={(id, rel, sprite) => void handleSaveFileSprite(id, rel, sprite)}
          onGenerateBlendPreview={handleGenerateBlendPreview}
          onOpenLocal={(mode, id, rel) => handleOpenLocal(mode, id, rel)}
          onBootstrapUpdated={handleBootstrapUpdated}
          onToast={showToast}
        />
      )}

      {toast && <div className="toast-banner">{toast}</div>}
    </div>
  );
};
