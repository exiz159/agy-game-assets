import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  ChevronDown,
  ChevronRight,
  Code2,
  Film,
  Filter,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  LayoutGrid,
  Layers,
  Music,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Star,
  Upload,
  X,
} from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { CATEGORIES, getCategoryShortLabel } from '../shared/taxonomy.js';
import type {
  AppPayload,
  AssetCategory,
  AssetItem,
  SpriteConfig,
  VaultBootstrap,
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
import { AssetCard } from './components/AssetCard.js';
import { ImportModal } from './components/ImportModal.js';
import { InlineCardView } from './components/InlineCardView.js';
import { InspectorPanel } from './components/InspectorPanel.js';
import { LightboxModal } from './components/LightboxModal.js';
import { SettingsModal } from './components/SettingsModal.js';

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

function renderCatMiniIcon(cat: AssetCategory) {
  switch (cat) {
    case 'pixel':
      return <Film size={12.5} />;
    case 'image2d':
      return <ImageIcon size={12.5} />;
    case 'live2d':
      return <Layers size={12.5} />;
    case 'model3d':
      return <Box size={12.5} />;
    case 'vfx':
      return <Sparkles size={12.5} />;
    case 'audio':
      return <Music size={12.5} />;
    default:
      return <Code2 size={12.5} />;
  }
}

export const VaultApp: React.FC = () => {
  const appRef = useRef<App | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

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

  // Multi-axis smart filters (collections + category + multi-select AND tags!)
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<AssetCategory | 'all'>('all');
  const [collectionFilter, setCollectionFilter] = useState('');
  const [usageFilters, setUsageFilters] = useState<string[]>([]);
  const [styleFilters, setStyleFilters] = useState<string[]>([]);
  const [genreFilters, setGenreFilters] = useState<string[]>([]);
  const [sourceFilter, setSourceFilter] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'updated' | 'name' | 'size'>('updated');
  const [groupMode, setGroupMode] = useState<'grid' | 'collection'>('grid');

  // Sidebar collapsible sections & compact filter drawer
  const [openSections, setOpenSections] = useState({
    collections: true,
    categories: true,
    usage: true,
    style: true,
    genre: false,
    source: false,
  });
  const [compactDrawerOpen, setCompactDrawerOpen] = useState(false);
  const [addingSidebarCol, setAddingSidebarCol] = useState(false);
  const [sidebarColDraft, setSidebarColDraft] = useState('');

  // Selection, batch collection bar & modals
  const [selectedId, setSelectedId] = useState<string>('');
  const [lightbox, setLightbox] = useState<{ assetId: string; relPath?: string } | null>(null);
  const [refIds, setRefIds] = useState<string[]>([]);
  const [batchColOpen, setBatchColOpen] = useState(false);
  const [batchColDraft, setBatchColDraft] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [toast, setToast] = useState('');

  const toastTimerRef = useRef<number | null>(null);
  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), 2800);
  };

  useEffect(() => {
    const app = createVaultApp();
    appRef.current = app;

    app.ontoolresult = (result) => {
      const sc = result.structuredContent as AppPayload | undefined;
      if (!sc) return;
      setPayload(sc);
      if (sc.bootstrap) {
        setBootstrap(sc.bootstrap);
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
      syncHostTheme(app, bootstrap?.settings.themeMode || 'auto');
    };

    void (async () => {
      try {
        await app.connect();
        setConnected(true);
        setCaps(readHostCaps(app));
        syncHostTheme(app, 'auto');
        const fresh = await callAppTool<VaultBootstrap>(app, 'app_get_bootstrap', {});
        if (fresh && fresh.settings) {
          setBootstrap((prev) => prev || fresh);
          syncHostTheme(app, fresh.settings.themeMode);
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

  const assets = bootstrap?.assets || [];

  // Only surface populated tags in filter sidebars (zero dead/empty clicks!) sorted by count desc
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
    const q = query.trim().toLowerCase();
    const list = assets.filter((a) => {
      if (favOnly && !a.favorite) return false;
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
      if (q) {
        const hay = [
          a.name,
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
        if (!hay.includes(q)) return false;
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
    sortBy,
  ]);

  const groupedByCollection = useMemo(() => {
    const map = new Map<string, AssetItem[]>();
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
  }, [filteredAssets]);

  const selectedAsset = useMemo(
    () => assets.find((a) => a.id === selectedId) || null,
    [assets, selectedId],
  );

  const lightboxAsset = useMemo(
    () => (lightbox ? assets.find((a) => a.id === lightbox.assetId) || null : null),
    [assets, lightbox],
  );

  const pickedRefAssets = useMemo(
    () => refIds.map((id) => assets.find((a) => a.id === id)).filter((a): a is AssetItem => Boolean(a)),
    [refIds, assets],
  );

  const favCount = useMemo(() => assets.filter((a) => a.favorite).length, [assets]);
  const uncollectedCount = useMemo(() => assets.filter((a) => a.collections.length === 0).length, [assets]);

  const activeFilterCount =
    (category !== 'all' ? 1 : 0) +
    (collectionFilter ? 1 : 0) +
    usageFilters.length +
    styleFilters.length +
    genreFilters.length +
    (sourceFilter ? 1 : 0) +
    (favOnly ? 1 : 0);

  const toggleMulti = (setter: React.Dispatch<React.SetStateAction<string[]>>, tag: string) => {
    setter((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]));
  };

  const pushReferencesToHost = async (items: AssetItem[]) => {
    const app = appRef.current;
    if (!app) return;
    if (!caps.canUpdateContext) {
      const text = items.map(buildAssetReferenceBlock).join('\n\n');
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
        text: buildAssetReferenceBlock(a),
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

  const handleExportToProject = async (assetId: string) => {
    const app = appRef.current;
    if (!app) return;
    try {
      const res = await callAppTool<{
        cancelled?: boolean;
        exportedDir?: string;
        copiedFiles?: string[];
        isGodotProject?: boolean;
      }>(app, 'app_export_to_project', { assetId });
      if (res.cancelled) return;
      showToast(
        `已导出 ${res.copiedFiles?.length || 0} 个引擎文件到 ${res.exportedDir}${res.isGodotProject ? '（Godot工程）' : ''}`,
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : '导出失败');
    }
  };

  const handleBatchAssignCollection = async (colName: string) => {
    const clean = colName.trim();
    const app = appRef.current;
    if (!app || !clean || refIds.length === 0) return;
    try {
      const res = await callAppTool<{ updatedCount: number; bootstrap: VaultBootstrap }>(
        app,
        'app_batch_update_assets',
        { ids: refIds, addCollection: clean },
      );
      if (res.bootstrap) setBootstrap(res.bootstrap);
      setBatchColOpen(false);
      setBatchColDraft('');
      showToast(`已将 ${res.updatedCount} 项素材归入合集「${clean}」`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '批量归档失败');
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

  const handlePickNative = async (kind: 'files' | 'folder') => {
    const app = appRef.current;
    if (!app) return;
    const res = await callAppTool<{ cancelled: boolean; asset?: AssetItem; bootstrap?: VaultBootstrap }>(
      app,
      'app_pick_native_dialog',
      { kind, autoImport: true },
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
    mode: 'folder' | 'default' | 'blender' | 'godot' | 'vault' | 'source_project',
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

  const commitSidebarCollection = async () => {
    const clean = sidebarColDraft.trim();
    if (!clean) {
      setAddingSidebarCol(false);
      return;
    }
    await handleAddCustomTag('collections', clean);
    setSidebarColDraft('');
    setAddingSidebarCol(false);
    showToast(`已创建合集「${clean}」`);
  };

  const handleDropFiles = async (e: React.DragEvent) => {
    e.preventDefault();
    setDraggingOver(false);
    const list = e.dataTransfer?.files;
    if (!list || list.length === 0) return;
    try {
      const payloadFiles: Array<{ relPath: string; base64: string }> = [];
      for (const f of Array.from(list)) {
        payloadFiles.push({ relPath: f.name, base64: await fileToBase64(f) });
      }
      await handleUploadFiles({ files: payloadFiles });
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
  };

  const hasActiveFilters = Boolean(query) || activeFilterCount > 0;

  if (payload?.viewMode === 'card' && appRef.current) {
    return (
      <InlineCardView
        app={appRef.current}
        title={payload.cardTitle || '游戏素材库'}
        subtitle={payload.cardSubtitle}
        assets={payload.cardAssets || []}
        previewBaseUrl={bootstrap?.previewBaseUrl || ''}
      />
    );
  }

  const renderCard = (a: AssetItem) => (
    <AssetCard
      key={a.id}
      app={appRef.current!}
      asset={a}
      previewBaseUrl={bootstrap?.previewBaseUrl || ''}
      selected={selectedId === a.id}
      refPicked={refIds.includes(a.id)}
      onSelect={() => setSelectedId(a.id)}
      onOpenLightbox={() => {
        setSelectedId(a.id);
        setLightbox({ assetId: a.id });
      }}
      onToggleRef={(e) => {
        e.stopPropagation();
        toggleRefId(a.id);
      }}
    />
  );

  return (
    <div
      ref={rootRef}
      className={`vault-shell ${compact ? 'compact' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!draggingOver) setDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDraggingOver(false);
      }}
      onDrop={(e) => void handleDropFiles(e)}
    >
      {/* Top Frosted Glass Header */}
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
            placeholder="搜名称、合集、风格、用途、规格..."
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

      {/* Compact Top Filters (Side Pane Mode: Clean Pills + Smart Expandable Facet Drawer) */}
      {compact && (
        <div className="compact-filters">
          <div className="pill-scroll">
            <button
              type="button"
              className={`tag-chip ${category === 'all' && !collectionFilter && !favOnly ? 'active' : ''}`}
              onClick={() => {
                setCategory('all');
                setCollectionFilter('');
                setFavOnly(false);
              }}
            >
              全部 ({assets.length})
            </button>
            <button
              type="button"
              className={`tag-chip ${favOnly ? 'active' : ''}`}
              onClick={() => setFavOnly((v) => !v)}
            >
              <Star size={11} fill={favOnly ? 'currentColor' : 'none'} /> 收藏 ({favCount})
            </button>
            {(bootstrap?.allCollections || []).map((col) => (
              <button
                key={`col-${col}`}
                type="button"
                className={`tag-chip ${collectionFilter === col ? 'active' : ''}`}
                onClick={() => setCollectionFilter((prev) => (prev === col ? '' : col))}
              >
                <FolderKanban size={10.5} /> {col} ({bootstrap?.collectionCounts?.[col] || 0})
              </button>
            ))}
            {CATEGORIES.filter((c) => (bootstrap?.categoryCounts?.[c.id] || 0) > 0 || category === c.id).map((c) => (
              <button
                key={c.id}
                type="button"
                className={`tag-chip ${category === c.id ? 'active' : ''}`}
                onClick={() => setCategory((prev) => (prev === c.id ? 'all' : c.id))}
              >
                {c.shortLabel} ({bootstrap?.categoryCounts?.[c.id] || 0})
              </button>
            ))}
            <button
              type="button"
              className={`tag-chip ${compactDrawerOpen || usageFilters.length + styleFilters.length + genreFilters.length + (sourceFilter ? 1 : 0) > 0 ? 'active' : ''}`}
              onClick={() => setCompactDrawerOpen((v) => !v)}
            >
              <Filter size={11} /> 筛选
              {usageFilters.length + styleFilters.length + genreFilters.length + (sourceFilter ? 1 : 0) > 0
                ? ` (${usageFilters.length + styleFilters.length + genreFilters.length + (sourceFilter ? 1 : 0)})`
                : ''}
            </button>
          </div>

          {compactDrawerOpen && (
            <div className="compact-drawer">
              {populatedUsageTags.length > 0 && (
                <div className="drawer-row">
                  <span className="drawer-label">用途</span>
                  <div className="chip-cloud" style={{ padding: 0 }}>
                    {populatedUsageTags.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`tag-chip ${usageFilters.includes(t) ? 'active' : ''}`}
                        onClick={() => toggleMulti(setUsageFilters, t)}
                      >
                        {t} <span className="chip-cnt">{bootstrap?.usageCounts?.[t] || 0}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {populatedStyleTags.length > 0 && (
                <div className="drawer-row">
                  <span className="drawer-label">风格</span>
                  <div className="chip-cloud" style={{ padding: 0 }}>
                    {populatedStyleTags.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`tag-chip ${styleFilters.includes(t) ? 'active' : ''}`}
                        onClick={() => toggleMulti(setStyleFilters, t)}
                      >
                        {t} <span className="chip-cnt">{bootstrap?.styleCounts?.[t] || 0}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {populatedGenreTags.length > 0 && (
                <div className="drawer-row">
                  <span className="drawer-label">类型</span>
                  <div className="chip-cloud" style={{ padding: 0 }}>
                    {populatedGenreTags.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`tag-chip ${genreFilters.includes(t) ? 'active' : ''}`}
                        onClick={() => toggleMulti(setGenreFilters, t)}
                      >
                        {t} <span className="chip-cnt">{bootstrap?.genreCounts?.[t] || 0}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {populatedSourceTools.length > 0 && (
                <div className="drawer-row">
                  <span className="drawer-label">来源</span>
                  <div className="chip-cloud" style={{ padding: 0 }}>
                    {populatedSourceTools.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`tag-chip ${sourceFilter === t ? 'active' : ''}`}
                        onClick={() => setSourceFilter((prev) => (prev === t ? '' : t))}
                      >
                        {t} <span className="chip-cnt">{bootstrap?.sourceCounts?.[t] || 0}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Main Content Area */}
      <div className="vault-body">
        {/* Left Smart Faceted Sidebar (Wide Full-Page Mode) */}
        {!compact && (
          <aside className="filter-sidebar">
            {/* Quick Views */}
            <div className="cat-list">
              <button
                type="button"
                className={`cat-item ${!hasActiveFilters ? 'active' : ''}`}
                onClick={clearFilters}
              >
                <span className="cat-item-left">
                  <LayoutGrid size={13} /> 全部素材
                </span>
                <span className="cat-count">{assets.length}</span>
              </button>
              <button
                type="button"
                className={`cat-item ${favOnly ? 'active' : ''}`}
                onClick={() => setFavOnly((v) => !v)}
              >
                <span className="cat-item-left">
                  <Star size={13} fill={favOnly ? 'currentColor' : 'none'} /> 收藏夹
                </span>
                <span className="cat-count">{favCount}</span>
              </button>
            </div>

            {/* Collections / Project Packs */}
            <div>
              <div className="sidebar-section-title">
                <button
                  type="button"
                  className="section-toggle-btn"
                  onClick={() => setOpenSections((s) => ({ ...s, collections: !s.collections }))}
                >
                  {openSections.collections ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <span>合集 / 项目包</span>
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 20, padding: '0 6px', fontSize: 10.5 }}
                  onClick={() => {
                    setOpenSections((s) => ({ ...s, collections: true }));
                    setAddingSidebarCol((v) => !v);
                  }}
                  title="新建项目合集"
                >
                  <Plus size={10} />
                </button>
              </div>
              {openSections.collections && (
                <div className="cat-list">
                  {addingSidebarCol && (
                    <div style={{ display: 'flex', gap: 4, padding: '2px 4px 6px' }}>
                      <input
                        className="glass-input"
                        style={{ height: 26, padding: '0 7px', fontSize: 11.5 }}
                        placeholder="合集名..."
                        autoFocus
                        value={sidebarColDraft}
                        onChange={(e) => setSidebarColDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitSidebarCollection();
                          if (e.key === 'Escape') {
                            setAddingSidebarCol(false);
                            setSidebarColDraft('');
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ height: 26, padding: '0 8px' }}
                        onClick={() => void commitSidebarCollection()}
                      >
                        建
                      </button>
                    </div>
                  )}
                  {(bootstrap?.allCollections || []).map((col) => (
                    <button
                      key={col}
                      type="button"
                      className={`cat-item ${collectionFilter === col ? 'active' : ''}`}
                      onClick={() => setCollectionFilter((prev) => (prev === col ? '' : col))}
                    >
                      <span className="cat-item-left" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        <FolderKanban size={12.5} style={{ flexShrink: 0 }} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{col}</span>
                      </span>
                      <span className="cat-count">{bootstrap?.collectionCounts?.[col] || 0}</span>
                    </button>
                  ))}
                  {uncollectedCount > 0 && (bootstrap?.allCollections || []).length > 0 && (
                    <button
                      type="button"
                      className={`cat-item ${collectionFilter === '__uncollected__' ? 'active' : ''}`}
                      style={{ opacity: 0.78 }}
                      onClick={() =>
                        setCollectionFilter((prev) => (prev === '__uncollected__' ? '' : '__uncollected__'))
                      }
                    >
                      <span className="cat-item-left">未归类</span>
                      <span className="cat-count">{uncollectedCount}</span>
                    </button>
                  )}
                  {(bootstrap?.allCollections || []).length === 0 && !addingSidebarCol && (
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', padding: '2px 10px' }}>
                      点右上角 + 按游戏项目归档
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Categories (non-empty highlighted, empty softly dimmed!) */}
            <div>
              <div className="sidebar-section-title">
                <button
                  type="button"
                  className="section-toggle-btn"
                  onClick={() => setOpenSections((s) => ({ ...s, categories: !s.categories }))}
                >
                  {openSections.categories ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <span>资产大类</span>
                </button>
              </div>
              {openSections.categories && (
                <div className="cat-list">
                  {CATEGORIES.map((c) => {
                    const cnt = bootstrap?.categoryCounts?.[c.id] || 0;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={`cat-item ${category === c.id ? 'active' : ''} ${cnt === 0 && category !== c.id ? 'cat-item-empty' : ''}`}
                        onClick={() => setCategory((prev) => (prev === c.id ? 'all' : c.id))}
                        title={c.hint}
                      >
                        <span className="cat-item-left">
                          {renderCatMiniIcon(c.id)}
                          <span>{c.label}</span>
                        </span>
                        <span className="cat-count">{cnt}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Smart Live-Count Populated Tags Only (Multi-Select AND!) */}
            {populatedUsageTags.length > 0 && (
              <div>
                <div className="sidebar-section-title">
                  <button
                    type="button"
                    className="section-toggle-btn"
                    onClick={() => setOpenSections((s) => ({ ...s, usage: !s.usage }))}
                  >
                    {openSections.usage ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    <span>内容用途</span>
                  </button>
                  {usageFilters.length > 0 && <span className="cat-count">已选 {usageFilters.length}</span>}
                </div>
                {openSections.usage && (
                  <div className="chip-cloud">
                    {populatedUsageTags.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`tag-chip ${usageFilters.includes(t) ? 'active' : ''}`}
                        onClick={() => toggleMulti(setUsageFilters, t)}
                      >
                        {t} <span className="chip-cnt">{bootstrap?.usageCounts?.[t] || 0}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {populatedStyleTags.length > 0 && (
              <div>
                <div className="sidebar-section-title">
                  <button
                    type="button"
                    className="section-toggle-btn"
                    onClick={() => setOpenSections((s) => ({ ...s, style: !s.style }))}
                  >
                    {openSections.style ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    <span>美术风格</span>
                  </button>
                  {styleFilters.length > 0 && <span className="cat-count">已选 {styleFilters.length}</span>}
                </div>
                {openSections.style && (
                  <div className="chip-cloud">
                    {populatedStyleTags.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`tag-chip ${styleFilters.includes(t) ? 'active' : ''}`}
                        onClick={() => toggleMulti(setStyleFilters, t)}
                      >
                        {t} <span className="chip-cnt">{bootstrap?.styleCounts?.[t] || 0}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {populatedGenreTags.length > 0 && (
              <div>
                <div className="sidebar-section-title">
                  <button
                    type="button"
                    className="section-toggle-btn"
                    onClick={() => setOpenSections((s) => ({ ...s, genre: !s.genre }))}
                  >
                    {openSections.genre ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    <span>适用游戏</span>
                  </button>
                  {genreFilters.length > 0 && <span className="cat-count">已选 {genreFilters.length}</span>}
                </div>
                {openSections.genre && (
                  <div className="chip-cloud">
                    {populatedGenreTags.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`tag-chip ${genreFilters.includes(t) ? 'active' : ''}`}
                        onClick={() => toggleMulti(setGenreFilters, t)}
                      >
                        {t} <span className="chip-cnt">{bootstrap?.genreCounts?.[t] || 0}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {populatedSourceTools.length > 0 && (
              <div>
                <div className="sidebar-section-title">
                  <button
                    type="button"
                    className="section-toggle-btn"
                    onClick={() => setOpenSections((s) => ({ ...s, source: !s.source }))}
                  >
                    {openSections.source ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    <span>来源工具</span>
                  </button>
                </div>
                {openSections.source && (
                  <div className="chip-cloud">
                    {populatedSourceTools.map((t) => (
                      <button
                        key={t}
                        type="button"
                        className={`tag-chip ${sourceFilter === t ? 'active' : ''}`}
                        onClick={() => setSourceFilter((prev) => (prev === t ? '' : t))}
                      >
                        {t} <span className="chip-cnt">{bootstrap?.sourceCounts?.[t] || 0}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </aside>
        )}

        {/* Center Gallery */}
        <main className="gallery-pane">
          {assets.length > 0 && (
            <div className="gallery-toolbar">
              <div className="active-filter-pills">
                <span>显示 {filteredAssets.length} 项</span>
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
                  >
                    <LayoutGrid size={12} />
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${groupMode === 'collection' ? 'active' : ''}`}
                    onClick={() => setGroupMode('collection')}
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
                      <strong>单图级序列帧</strong>
                      每张精灵表独立保存列/行/FPS，封面图与不同帧数序列帧互不干扰
                    </div>
                    <div className="empty-tip-pill">
                      <strong>合集与一键导出</strong>
                      按游戏项目归档，一键只拷贝引擎可用成品到 Godot/Unity 工程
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
                {groupedByCollection.map(([colName, list]) => (
                  <section key={colName} className="collection-group">
                    <div className="collection-group-header">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13 }}>
                        <FolderKanban size={14} style={{ color: 'var(--accent-text)' }} />
                        {colName}
                      </span>
                      <span className="brand-count">{list.length}</span>
                    </div>
                    <div className="gallery-grid">{list.map(renderCard)}</div>
                  </section>
                ))}
              </div>
            ) : (
              <div className="gallery-grid">{filteredAssets.map(renderCard)}</div>
            )}
          </div>

          {/* Floating Multi-Select Action Dock (AI Reference + Batch Collection Organize!) */}
          {pickedRefAssets.length > 0 && !(compact && selectedAsset) && (
            <div className="ref-dock" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
              {batchColOpen && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {(bootstrap?.allCollections || []).map((col) => (
                    <button
                      key={col}
                      type="button"
                      className="tag-chip"
                      onClick={() => void handleBatchAssignCollection(col)}
                    >
                      <FolderKanban size={10} /> {col}
                    </button>
                  ))}
                  <div style={{ display: 'flex', gap: 5, flex: 1, minWidth: 140 }}>
                    <input
                      className="glass-input"
                      style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
                      placeholder="输入新合集名回车..."
                      value={batchColDraft}
                      onChange={(e) => setBatchColDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleBatchAssignCollection(batchColDraft);
                        if (e.key === 'Escape') setBatchColOpen(false);
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ height: 26 }}
                      onClick={() => void handleBatchAssignCollection(batchColDraft)}
                    >
                      归档
                    </button>
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div className="ref-dock-items">
                  <span style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
                    已选 {pickedRefAssets.length} 项
                  </span>
                  {pickedRefAssets.slice(0, 3).map((a) => (
                    <span key={a.id} className="tag-chip active" onClick={() => toggleRefId(a.id)}>
                      {a.name} <X size={10} />
                    </span>
                  ))}
                  {pickedRefAssets.length > 3 && (
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>+{pickedRefAssets.length - 3}</span>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${batchColOpen ? 'btn-primary' : ''}`}
                    onClick={() => setBatchColOpen((v) => !v)}
                  >
                    <FolderKanban size={12} /> 归入合集
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => setRefIds([])}>
                    清空
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => void pushReferencesToHost(pickedRefAssets)}
                  >
                    <Sparkles size={12} /> {caps.canUpdateContext ? '设为 AI 参考' : '复制给 AI'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>

        {/* Right Detail Inspector / Compact Slide-Over */}
        {selectedAsset && appRef.current && (
          <InspectorPanel
            app={appRef.current}
            asset={selectedAsset}
            previewBaseUrl={bootstrap?.previewBaseUrl || ''}
            compact={compact}
            caps={caps}
            refPicked={refIds.includes(selectedAsset.id)}
            allCollections={bootstrap?.allCollections || []}
            allUsageTags={bootstrap?.allUsageTags || []}
            allStyleTags={bootstrap?.allStyleTags || []}
            allGenreTags={bootstrap?.allGenreTags || []}
            allSourceTools={bootstrap?.allSourceTools || []}
            onClose={() => setSelectedId('')}
            onExpandLightbox={(relPath) => setLightbox({ assetId: selectedAsset.id, relPath })}
            onUpdate={handleUpdateAsset}
            onSaveFileSprite={handleSaveFileSprite}
            onExportToProject={handleExportToProject}
            onDelete={handleDeleteAsset}
            onGenerateBlendPreview={handleGenerateBlendPreview}
            onOpenLocal={(mode, id, rel) => handleOpenLocal(mode, id, rel)}
            onToggleRef={() => toggleRefId(selectedAsset.id)}
            onAttachSingleRef={async (a) => {
              const targetList = refIds.includes(a.id)
                ? pickedRefAssets
                : [a, ...pickedRefAssets.filter((x) => x.id !== a.id)];
              await pushReferencesToHost(targetList);
            }}
            onAddCustomTag={handleAddCustomTag}
            onToast={showToast}
          />
        )}
      </div>

      {/* Drag Overlay */}
      {draggingOver && (
        <div className="drop-overlay">
          <Upload size={34} />
          <div style={{ fontSize: 15, fontWeight: 600 }}>松开鼠标即可收入游戏素材库</div>
          <div style={{ fontSize: 12, opacity: 0.78 }}>支持图片、序列帧、3D 模型、音频、特效等任意文件</div>
        </div>
      )}

      {/* Modals */}
      {showImport && (
        <ImportModal
          onClose={() => setShowImport(false)}
          onUploadFiles={handleUploadFiles}
          onImportPaths={handleImportPaths}
          onPickNative={handlePickNative}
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

      {lightboxAsset && appRef.current && (
        <LightboxModal
          app={appRef.current}
          asset={lightboxAsset}
          initialRelPath={lightbox?.relPath}
          previewBaseUrl={bootstrap?.previewBaseUrl || ''}
          onClose={() => setLightbox(null)}
          onSaveFileSprite={(id, rel, sprite) => void handleSaveFileSprite(id, rel, sprite)}
          onGenerateBlendPreview={handleGenerateBlendPreview}
          onOpenLocal={(mode, id, rel) => handleOpenLocal(mode, id, rel)}
          onToast={showToast}
        />
      )}

      {toast && <div className="toast-banner">{toast}</div>}
    </div>
  );
};
