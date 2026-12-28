import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
  FolderPlus,
  Layers,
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
import { CATEGORIES } from '../shared/taxonomy.js';
import type { AppPayload, AssetCategory, AssetItem, VaultBootstrap, VaultSettings } from '../shared/types.js';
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

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<AssetCategory | 'all'>('all');
  const [usageFilter, setUsageFilter] = useState('');
  const [styleFilter, setStyleFilter] = useState('');
  const [genreFilter, setGenreFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'updated' | 'name'>('updated');

  const [selectedId, setSelectedId] = useState<string>('');
  const [lightbox, setLightbox] = useState<{ assetId: string; relPath?: string } | null>(null);
  const [refIds, setRefIds] = useState<string[]>([]);
  const [showImport, setShowImport] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [toast, setToast] = useState('');

  const toastTimerRef = useRef<number | null>(null);
  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), 2600);
  };

  // Connect to Antigravity MCP App Host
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
        // Always fetch latest bootstrap on mount if tool result didn't deliver it yet
        const fresh = await callAppTool<VaultBootstrap>(app, 'app_get_bootstrap', {});
        if (fresh && fresh.settings) {
          setBootstrap((prev) => prev || fresh);
          syncHostTheme(app, fresh.settings.themeMode);
        }
      } catch {
        // Standalone dev preview fallback
        setConnected(true);
      }
    })();
  }, []);

  // Responsive wide vs compact side-pane layout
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

  const filteredAssets = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = assets.filter((a) => {
      if (favOnly && !a.favorite) return false;
      if (category !== 'all' && a.category !== category) return false;
      if (usageFilter && !a.usageTags.includes(usageFilter)) return false;
      if (styleFilter && !a.styleTags.includes(styleFilter)) return false;
      if (genreFilter && !a.genreTags.includes(genreFilter)) return false;
      if (sourceFilter && a.sourceTool !== sourceFilter) return false;
      if (q) {
        const hay = [
          a.name,
          a.notes,
          a.sourceTool,
          a.comfyPrompt,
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
    return [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [assets, query, category, usageFilter, styleFilter, genreFilter, sourceFilter, favOnly, sortBy]);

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

  // Sync selected references to Antigravity conversation composer
  const pushReferencesToHost = async (items: AssetItem[]) => {
    const app = appRef.current;
    if (!app) return;
    if (!caps.canUpdateContext) {
      const text = items.map(buildAssetReferenceBlock).join('\n\n');
      const ok = await copyTextReliably(app, text);
      showToast(ok ? `已复制 ${items.length} 项素材参考说明，直接 Ctrl+V 粘贴发给 AI` : '复制失败');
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
            description: `${a.folderPath}${a.notes ? ` · ${a.notes.slice(0, 60)}` : ''}`,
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
    mode: 'folder' | 'default' | 'blender' | 'godot' | 'vault',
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
    group: 'usageTags' | 'styleTags' | 'genreTags' | 'sourceTools',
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
    setUsageFilter('');
    setStyleFilter('');
    setGenreFilter('');
    setSourceFilter('');
    setFavOnly(false);
  };

  const hasActiveFilters =
    Boolean(query) ||
    category !== 'all' ||
    Boolean(usageFilter) ||
    Boolean(styleFilter) ||
    Boolean(genreFilter) ||
    Boolean(sourceFilter) ||
    favOnly;

  // Render Inline Card Mode if opened via show_asset_card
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
            placeholder="搜名称、风格、用途、制作说明..."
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

      {/* Compact Top Filters (Side Pane Mode) */}
      {compact && (
        <div className="compact-filters">
          <div className="pill-scroll">
            <button
              type="button"
              className={`tag-chip ${category === 'all' ? 'active' : ''}`}
              onClick={() => setCategory('all')}
            >
              全部
            </button>
            {CATEGORIES.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`tag-chip ${category === c.id ? 'active' : ''}`}
                onClick={() => setCategory(c.id)}
              >
                {c.shortLabel}
              </button>
            ))}
          </div>
          <div className="compact-subrow">
            <select
              className="glass-select"
              value={usageFilter}
              onChange={(e) => setUsageFilter(e.target.value)}
            >
              <option value="">内容用途: 全部</option>
              {(bootstrap?.allUsageTags || []).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select
              className="glass-select"
              value={styleFilter}
              onChange={(e) => setStyleFilter(e.target.value)}
            >
              <option value="">美术风格: 全部</option>
              {(bootstrap?.allStyleTags || []).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select
              className="glass-select"
              value={genreFilter}
              onChange={(e) => setGenreFilter(e.target.value)}
            >
              <option value="">游戏类型: 全部</option>
              {(bootstrap?.allGenreTags || []).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={`tag-chip ${favOnly ? 'active' : ''}`}
              onClick={() => setFavOnly((v) => !v)}
            >
              <Star size={11} fill={favOnly ? 'currentColor' : 'none'} /> 收藏
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="vault-body">
        {/* Left Filter Sidebar (Wide Full-Page Mode) */}
        {!compact && (
          <aside className="filter-sidebar">
            <div>
              <div className="sidebar-section-title">
                <span>素材大类</span>
                <button
                  type="button"
                  className={`tag-chip ${favOnly ? 'active' : ''}`}
                  style={{ padding: '2px 7px', fontSize: 10.5 }}
                  onClick={() => setFavOnly((v) => !v)}
                >
                  <Star size={10} fill={favOnly ? 'currentColor' : 'none'} /> 收藏
                </button>
              </div>
              <div className="cat-list">
                <button
                  type="button"
                  className={`cat-item ${category === 'all' ? 'active' : ''}`}
                  onClick={() => setCategory('all')}
                >
                  <span>全部素材</span>
                  <span className="cat-count">{bootstrap?.categoryCounts?.all || 0}</span>
                </button>
                {CATEGORIES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`cat-item ${category === c.id ? 'active' : ''}`}
                    onClick={() => setCategory(c.id)}
                    title={c.hint}
                  >
                    <span>{c.label}</span>
                    <span className="cat-count">{bootstrap?.categoryCounts?.[c.id] || 0}</span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="sidebar-section-title">内容用途</div>
              <div className="chip-cloud">
                {(bootstrap?.allUsageTags || []).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`tag-chip ${usageFilter === t ? 'active' : ''}`}
                    onClick={() => setUsageFilter((prev) => (prev === t ? '' : t))}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="sidebar-section-title">美术风格</div>
              <div className="chip-cloud">
                {(bootstrap?.allStyleTags || []).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`tag-chip ${styleFilter === t ? 'active' : ''}`}
                    onClick={() => setStyleFilter((prev) => (prev === t ? '' : t))}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="sidebar-section-title">适用游戏类型</div>
              <div className="chip-cloud">
                {(bootstrap?.allGenreTags || []).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`tag-chip ${genreFilter === t ? 'active' : ''}`}
                    onClick={() => setGenreFilter((prev) => (prev === t ? '' : t))}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="sidebar-section-title">来源工具</div>
              <div className="chip-cloud">
                {(bootstrap?.allSourceTools || []).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`tag-chip ${sourceFilter === t ? 'active' : ''}`}
                    onClick={() => setSourceFilter((prev) => (prev === t ? '' : t))}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          </aside>
        )}

        {/* Center Gallery Grid */}
        <main className="gallery-pane">
          {assets.length > 0 && (
            <div className="gallery-toolbar">
              <div className="active-filter-pills">
                <span>显示 {filteredAssets.length} 项</span>
                {hasActiveFilters && (
                  <button type="button" className="btn btn-sm" onClick={clearFilters}>
                    <X size={11} /> 清空筛选
                  </button>
                )}
              </div>
              <select
                className="glass-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'updated' | 'name')}
              >
                <option value="updated">按最近更新</option>
                <option value="name">按名称排序</option>
              </select>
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
                      <strong>像素与 2D</strong>
                      支持序列帧播帧、透明底检查，自动提取 ComfyUI 提示词
                    </div>
                    <div className="empty-tip-pill">
                      <strong>3D 与特效</strong>
                      GLB/OBJ 直接 360° 旋转查看，.blend 可一键导出预览，HTML 特效实时跑
                    </div>
                    <div className="empty-tip-pill">
                      <strong>随时喂给 AI</strong>
                      勾选素材点「设为参考」，直接让 AI 复刻同风格或接入游戏
                    </div>
                  </div>
                </div>
              </div>
            ) : filteredAssets.length === 0 ? (
              <div className="empty-vault-stage">
                <div className="empty-glass-card" style={{ maxWidth: 360, padding: '26px 22px' }}>
                  <div style={{ fontSize: 14, fontWeight: 600 }}>当前筛选条件下没有素材</div>
                  <button type="button" className="btn btn-primary btn-sm" onClick={clearFilters}>
                    恢复显示全部 ({assets.length})
                  </button>
                </div>
              </div>
            ) : (
              <div className="gallery-grid">
                {filteredAssets.map((a) => (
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
                ))}
              </div>
            )}
          </div>

          {/* Floating Multi-Select Reference Dock */}
          {pickedRefAssets.length > 0 && !(compact && selectedAsset) && (
            <div className="ref-dock">
              <div className="ref-dock-items">
                <span style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
                  已选 {pickedRefAssets.length} 项
                </span>
                {pickedRefAssets.slice(0, 4).map((a) => (
                  <span key={a.id} className="tag-chip active" onClick={() => toggleRefId(a.id)}>
                    {a.name} <X size={10} />
                  </span>
                ))}
                {pickedRefAssets.length > 4 && (
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>+{pickedRefAssets.length - 4}</span>
                )}
              </div>
              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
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
            allUsageTags={bootstrap?.allUsageTags || []}
            allStyleTags={bootstrap?.allStyleTags || []}
            allGenreTags={bootstrap?.allGenreTags || []}
            allSourceTools={bootstrap?.allSourceTools || []}
            onClose={() => setSelectedId('')}
            onExpandLightbox={(relPath) => setLightbox({ assetId: selectedAsset.id, relPath })}
            onUpdate={handleUpdateAsset}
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
          onSaveSprite={(id, sprite) => void handleUpdateAsset(id, { sprite })}
          onGenerateBlendPreview={handleGenerateBlendPreview}
          onOpenLocal={(mode, id, rel) => handleOpenLocal(mode, id, rel)}
          onToast={showToast}
        />
      )}

      {toast && <div className="toast-banner">{toast}</div>}
    </div>
  );
};
