import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  FileText,
  FolderKanban,
  FolderOpen,
  FolderOutput,
  History,
  Link2,
  Maximize2,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import {
  CATEGORIES,
  isEngineExportRole,
} from '../../shared/taxonomy.js';
import type {
  AssetCategory,
  AssetHealthReport,
  AssetItem,
  FileRole,
  SpriteConfig,
  VaultBootstrap,
} from '../../shared/types.js';
import {
  buildAssetReferenceBlock,
  callAppTool,
  copyTextReliably,
  formatBytes,
  type HostCaps,
} from '../bridge.js';
import { AssetHistoryPanel } from './AssetHistoryPanel.js';
import { AssetRelationsEditor } from './AssetRelationsEditor.js';
import { FormatRepairPanel } from './FormatRepairPanel.js';
import { InspectorMetaEditors } from './InspectorMetaEditors.js';
import { MediaAndVfxViewer } from './MediaAndVfxViewer.js';
import { Model3DViewer } from './Model3DViewer.js';
import {
  partitionAssetFilesSemantically,
  resolveViewForRelPath,
  SemanticStageNav,
  type SemanticViewId,
} from './SemanticStageNav.js';
import { SpriteViewer } from './SpriteViewer.js';

type InspectorTabId = 'overview' | 'spec' | 'history';

interface Props {
  app: App;
  asset: AssetItem;
  allAssets: AssetItem[];
  previewBaseUrl: string;
  compact: boolean;
  caps: HostCaps;
  refPicked: boolean;
  allCollections: string[];
  allUsageTags: string[];
  allStyleTags: string[];
  allGenreTags: string[];
  allSourceTools: string[];
  onClose: () => void;
  onSelectAsset: (assetId: string) => void;
  onExpandLightbox: (relPath?: string) => void;
  onUpdate: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onSaveFileSprite: (id: string, relPath: string, sprite: SpriteConfig) => Promise<void>;
  onSaveFileRole: (id: string, relPath: string, role: FileRole) => Promise<void>;
  onSyncFromSource: (assetId: string) => Promise<void>;
  onExportToProject: (
    assetId: string,
    options?: { generateGodotTres?: boolean; includeRelated?: boolean },
  ) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onGenerateBlendPreview: (assetId: string, blendRelPath: string) => Promise<void>;
  onOpenLocal: (
    mode: 'folder' | 'default' | 'blender' | 'source_project',
    assetId: string,
    relPath?: string,
  ) => void;
  onToggleRef: () => void;
  onAttachSingleRef: (asset: AssetItem, includeRelated?: boolean) => Promise<void>;
  onAddCustomTag: (
    group: 'collections' | 'usageTags' | 'styleTags' | 'genreTags' | 'sourceTools',
    tag: string,
  ) => Promise<void>;
  onBootstrapUpdated: (bootstrap: VaultBootstrap, selectAssetId?: string) => void;
  onToast: (msg: string) => void;
}

export const InspectorPanel: React.FC<Props> = ({
  app,
  asset,
  allAssets,
  previewBaseUrl,
  compact,
  caps,
  refPicked,
  allCollections,
  allUsageTags,
  allStyleTags,
  allGenreTags,
  allSourceTools,
  onClose,
  onSelectAsset,
  onExpandLightbox,
  onUpdate,
  onSaveFileSprite,
  onSaveFileRole,
  onSyncFromSource,
  onExportToProject,
  onDelete,
  onGenerateBlendPreview,
  onOpenLocal,
  onToggleRef,
  onAttachSingleRef,
  onAddCustomTag,
  onBootstrapUpdated,
  onToast,
}) => {
  const partition = useMemo(() => partitionAssetFilesSemantically(asset), [asset]);

  const [nameDraft, setNameDraft] = useState(asset.name);
  const [notesDraft, setNotesDraft] = useState(asset.notes);
  const [sourceDraft, setSourceDraft] = useState(asset.sourceTool);
  const [activeView, setActiveView] = useState<SemanticViewId>('workbench');
  const [activeRelPath, setActiveRelPath] = useState(
    partition.workbenchDefaultFile?.relPath || asset.files[0]?.relPath || '',
  );
  const [healthReport, setHealthReport] = useState<AssetHealthReport | null>(null);
  const [repairOpen, setRepairOpen] = useState(false);
  const [infoTab, setInfoTab] = useState<InspectorTabId>('overview');

  const [addingCollection, setAddingCollection] = useState(false);
  const [newCollectionVal, setNewCollectionVal] = useState('');
  const [exporting, setExporting] = useState(false);
  const [withGodotTres, setWithGodotTres] = useState(false);
  const [includeRelated, setIncludeRelated] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const loadHealthReport = useCallback(async () => {
    try {
      const res = await callAppTool<{ report: AssetHealthReport }>(app, 'app_diagnose_asset', {
        id: asset.id,
      });
      if (res.report) setHealthReport(res.report);
    } catch {
      // ignore
    }
  }, [app, asset.id]);

  useEffect(() => {
    setNameDraft(asset.name);
    setNotesDraft(asset.notes);
    setSourceDraft(asset.sourceTool);
    const defaultRel = partition.workbenchDefaultFile?.relPath || asset.files[0]?.relPath || '';
    setActiveView('workbench');
    setActiveRelPath(defaultRel);
    setRepairOpen(false);
    setConfirmDelete(false);
    setAddingCollection(false);
    setNewCollectionVal('');
  }, [asset.id]);

  // Keep activeRelPath valid if files moved during directory normalization
  useEffect(() => {
    if (!asset.files.some((f) => f.relPath === activeRelPath)) {
      const fallback = partition.workbenchDefaultFile?.relPath || asset.files[0]?.relPath || '';
      setActiveRelPath(fallback);
      setActiveView(resolveViewForRelPath(partition, fallback));
    }
  }, [asset.files, activeRelPath, partition]);

  useEffect(() => {
    void loadHealthReport();
  }, [loadHealthReport, asset.updatedAt, asset.files.length]);

  const activeFile = asset.files.find((f) => f.relPath === activeRelPath) || asset.files[0];
  const exportableCount = asset.files.filter((f) => isEngineExportRole(f.role)).length;
  const activeSpriteCfg =
    (activeFile && asset.spriteMap?.[activeFile.relPath]) || {
      ...asset.sprite,
      enabled: false,
    };
  const hasConfiguredSpriteSheets = Object.values(asset.spriteMap || {}).some(
    (cfg) => cfg.enabled && (cfg.cols > 1 || cfg.rows > 1),
  );

  const handleSelectSemanticView = (view: SemanticViewId, targetRel?: string) => {
    setActiveView(view);
    if (targetRel) setActiveRelPath(targetRel);
  };

  const handleJumpToFile = (relPath: string) => {
    setActiveRelPath(relPath);
    setActiveView(resolveViewForRelPath(partition, relPath));
  };

  const toggleCollection = (col: string) => {
    const current = asset.collections || [];
    const next = current.includes(col) ? current.filter((t) => t !== col) : [...current, col];
    void onUpdate(asset.id, { collections: next });
  };

  const commitNewCollection = async () => {
    const clean = newCollectionVal.trim();
    if (!clean) {
      setAddingCollection(false);
      return;
    }
    await onAddCustomTag('collections', clean);
    if (!asset.collections.includes(clean)) {
      await onUpdate(asset.id, { collections: [...asset.collections, clean] });
    }
    setNewCollectionVal('');
    setAddingCollection(false);
  };

  const handleCopyPath = async () => {
    const full = activeFile
      ? `${asset.folderPath}${asset.folderPath.endsWith('\\') ? '' : '\\'}${activeFile.relPath.replace(/\//g, '\\')}`
      : asset.folderPath;
    const ok = await copyTextReliably(app, full);
    onToast(ok ? '已复制文件路径' : '复制失败，请手动查看目录');
  };

  const handleCopyReference = async () => {
    const itemsToCopy = [asset];
    if (includeRelated && asset.relations?.length > 0) {
      const seen = new Set([asset.id]);
      for (const r of asset.relations) {
        if (seen.has(r.targetId)) continue;
        const found = allAssets.find((a) => a.id === r.targetId);
        if (found) {
          seen.add(found.id);
          itemsToCopy.push(found);
        }
      }
    }
    const text = itemsToCopy.map((it) => buildAssetReferenceBlock(it, allAssets)).join('\n\n');
    const ok = await copyTextReliably(app, text);
    onToast(
      ok
        ? itemsToCopy.length > 1
          ? `已复制主素材 + ${itemsToCopy.length - 1} 项配套参考说明，直接 Ctrl+V 发给 AI`
          : '已复制结构化参考说明，直接 Ctrl+V 粘贴发给 AI 即可'
        : '复制失败',
    );
  };

  const handleExportClick = async () => {
    setExporting(true);
    try {
      await onExportToProject(asset.id, {
        generateGodotTres: hasConfiguredSpriteSheets && withGodotTres,
        includeRelated: (asset.relations?.length || 0) > 0 && includeRelated,
      });
    } finally {
      setExporting(false);
    }
  };

  const workbenchModels =
    activeView === 'workbench' ? partition.workbenchSiblings.filter((f) => f.kind === 'model3d') : [];
  const workbenchDeliverableImgs =
    activeView === 'workbench' ? partition.workbenchSiblings.filter((f) => f.kind === 'image') : [];
  const workbenchAudios =
    activeView === 'workbench' ? partition.workbenchSiblings.filter((f) => f.kind === 'audio') : [];

  return (
    <aside className="inspector-pane">
      {/* Header */}
      <div className="inspector-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {compact && (
            <button type="button" className="btn btn-icon btn-sm" onClick={onClose} title="返回列表">
              <ArrowLeft size={14} />
            </button>
          )}
          <span
            style={{
              fontSize: 13.5,
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {asset.name}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onExpandLightbox(activeFile?.relPath)}
            title="放大全屏预览"
          >
            <Maximize2 size={12} /> 放大看
          </button>
          <button
            type="button"
            className="btn btn-icon btn-sm"
            onClick={() => void onUpdate(asset.id, { favorite: !asset.favorite })}
            title={asset.favorite ? '取消收藏' : '收藏素材'}
            style={asset.favorite ? { color: 'var(--star-color)' } : undefined}
          >
            <Star size={14} fill={asset.favorite ? 'currentColor' : 'none'} />
          </button>
          {!compact && (
            <button type="button" className="btn btn-icon btn-sm" onClick={onClose} title="关闭详情">
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Unified Inspector Body:
          - Wide desktop mode: stage pins on top, metadata scrolls cleanly below
          - Compact / short window mode (CSS `.inspector-body-flow`): stage & metadata scroll smoothly together as ONE container so controls NEVER crush or cover metadata! */}
      <div className="inspector-body-flow">
        <div className="inspector-stage-pin">
          <SemanticStageNav
            asset={asset}
            partition={partition}
            activeView={activeView}
            activeRelPath={activeFile?.relPath || ''}
            healthReport={healthReport}
            repairOpen={repairOpen}
            onSelectView={handleSelectSemanticView}
            onSelectRelPath={setActiveRelPath}
            onToggleRepair={() => setRepairOpen((v) => !v)}
          />

          {activeFile && activeFile.kind === 'model3d' ? (
            <Model3DViewer
              app={app}
              asset={asset}
              assetId={asset.id}
              relPath={activeFile.relPath}
              ext={activeFile.ext}
              siblingModels={workbenchModels}
              onSelectModel={setActiveRelPath}
              onExpand={() => onExpandLightbox(activeFile.relPath)}
              onBootstrapUpdated={onBootstrapUpdated}
              onToast={onToast}
            />
          ) : activeFile && activeFile.kind === 'image' ? (
            <SpriteViewer
              app={app}
              asset={asset}
              assetId={asset.id}
              relPath={activeFile.relPath}
              isPixelCategory={asset.category === 'pixel'}
              sprite={activeSpriteCfg}
              siblingDeliverables={workbenchDeliverableImgs}
              onSelectRelPath={setActiveRelPath}
              onExpand={() => onExpandLightbox(activeFile.relPath)}
              onSaveSprite={(rel, next) => void onSaveFileSprite(asset.id, rel, next)}
              onUpdateSpecAnchors={(anchors) =>
                void onUpdate(asset.id, { spec: { ...(asset.spec || {}), anchors } })
              }
              onBootstrapUpdated={onBootstrapUpdated}
              onToast={onToast}
            />
          ) : activeFile ? (
            <MediaAndVfxViewer
              app={app}
              asset={asset}
              activeFile={activeFile}
              previewBaseUrl={previewBaseUrl}
              siblingAudios={workbenchAudios}
              onSelectRelPath={setActiveRelPath}
              onExpand={() => onExpandLightbox(activeFile.relPath)}
              onGenerateBlendPreview={async (blendRel) => {
                await onGenerateBlendPreview(asset.id, blendRel);
              }}
              onOpenLocal={(mode, rel) => onOpenLocal(mode, asset.id, rel)}
              onBootstrapUpdated={onBootstrapUpdated}
              onToast={onToast}
            />
          ) : null}
        </div>

        {/* Scrollable 3-Tab Metadata, Relations, Spec & History Area */}
        <div className="inspector-scroll">
        {repairOpen && (
          <FormatRepairPanel
            app={app}
            asset={asset}
            report={healthReport}
            onClose={() => setRepairOpen(false)}
            onBootstrapUpdated={onBootstrapUpdated}
            onUpdateMeta={onUpdate}
            onSaveFileRole={onSaveFileRole}
            onJumpToFile={handleJumpToFile}
            onToast={onToast}
            onReloadReport={loadHealthReport}
          />
        )}

        {/* 3-Tab Navigation Strip */}
        <div className="inspector-subtabs">
          <button
            type="button"
            className={`inspector-subtab ${infoTab === 'overview' ? 'active' : ''}`}
            onClick={() => setInfoTab('overview')}
          >
            <Link2 size={11.5} />
            <span>概览与配套</span>
            {(asset.relations?.length || 0) > 0 && (
              <span className="chip-cnt">{asset.relations.length}</span>
            )}
          </button>
          <button
            type="button"
            className={`inspector-subtab ${infoTab === 'spec' ? 'active' : ''}`}
            onClick={() => setInfoTab('spec')}
          >
            <SlidersHorizontal size={11.5} />
            <span>规格与标签</span>
          </button>
          <button
            type="button"
            className={`inspector-subtab ${infoTab === 'history' ? 'active' : ''}`}
            onClick={() => setInfoTab('history')}
          >
            <History size={11.5} />
            <span>说明与历史</span>
          </button>
        </div>

        {infoTab === 'overview' && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr', gap: 8 }}>
              <div className="field-block">
                <div className="field-label">名称</div>
                <input
                  className="glass-input"
                  style={{ height: 31, padding: '0 8px' }}
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onBlur={() => {
                    if (nameDraft.trim() && nameDraft.trim() !== asset.name) {
                      void onUpdate(asset.id, { name: nameDraft.trim() });
                    }
                  }}
                />
              </div>
              <div className="field-block">
                <div className="field-label">素材大类</div>
                <select
                  className="glass-select"
                  style={{ height: 31, fontSize: 12 }}
                  value={asset.category}
                  onChange={(e) => void onUpdate(asset.id, { category: e.target.value as AssetCategory })}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.shortLabel}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field-block">
                <div className="field-label">来源工具</div>
                <input
                  list="vault-source-tools"
                  className="glass-input"
                  style={{ height: 31, padding: '0 8px' }}
                  placeholder="如 ComfyUI"
                  value={sourceDraft}
                  onChange={(e) => setSourceDraft(e.target.value)}
                  onBlur={() => {
                    if (sourceDraft.trim() !== asset.sourceTool) {
                      void onUpdate(asset.id, { sourceTool: sourceDraft.trim() });
                    }
                  }}
                />
                <datalist id="vault-source-tools">
                  {allSourceTools.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>
            </div>

            {/* Collections / Project Pack Picker */}
            <div className="field-block">
              <div className="field-label">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <FolderKanban size={12} /> 所属合集 / 项目包
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  {asset.collections.length > 0 && allCollections.some((c) => !asset.collections.includes(c)) && (
                    <select
                      className="glass-select"
                      style={{ height: 22, fontSize: 11, padding: '0 6px' }}
                      value=""
                      title="将此素材直接移动到另一个合集（替换当前合集）"
                      onChange={(e) => {
                        const target = e.target.value;
                        if (!target) return;
                        void onUpdate(asset.id, { collections: [target] });
                        onToast(`已将「${asset.name}」移动到合集「${target}」`);
                      }}
                    >
                      <option value="">移动到...</option>
                      {allCollections
                        .filter((c) => !asset.collections.includes(c))
                        .map((c) => (
                          <option key={c} value={c}>
                            移至「{c}」
                          </option>
                        ))}
                    </select>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                    onClick={() => setAddingCollection((v) => !v)}
                  >
                    <Plus size={11} /> 新建合集
                  </button>
                </div>
              </div>
              {addingCollection && (
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="glass-input"
                    style={{ height: 28, padding: '0 9px', fontSize: 12 }}
                    placeholder="如：星界女武神 / 科幻枪械包..."
                    autoFocus
                    value={newCollectionVal}
                    onChange={(e) => setNewCollectionVal(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void commitNewCollection();
                      if (e.key === 'Escape') {
                        setAddingCollection(false);
                        setNewCollectionVal('');
                      }
                    }}
                  />
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void commitNewCollection()}>
                    加入
                  </button>
                </div>
              )}
              <div className="chip-cloud" style={{ padding: 0 }}>
                {allCollections.length === 0 && asset.collections.length === 0 ? (
                  <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    暂未归入合集（可按游戏项目或素材套装归档）
                  </span>
                ) : (
                  allCollections.map((col) => {
                    const on = asset.collections.includes(col);
                    return (
                      <button
                        key={col}
                        type="button"
                        className={`tag-chip ${on ? 'active' : ''}`}
                        title={on ? `点击从合集「${col}」移出` : `点击加入合集「${col}」`}
                        onClick={() => toggleCollection(col)}
                      >
                        <FolderKanban size={10.5} />
                        {col}
                        {on ? <X size={10} /> : <Plus size={9.5} style={{ opacity: 0.65 }} />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Companion Asset Relations (Ammo / VFX / SFX / Snap Module / 2D↔3D) */}
            <AssetRelationsEditor
              asset={asset}
              allAssets={allAssets}
              onUpdateRelations={(next) => onUpdate(asset.id, { relations: next })}
              onSelectAsset={onSelectAsset}
              onToast={onToast}
            />

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 2, gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span>
                  共 {asset.files.length} 个文件（导出 {exportableCount} 个） · {formatBytes(asset.totalSize)}
                </span>
                {(asset.relations?.length || 0) > 0 && (
                  <label
                    style={{ cursor: 'pointer', color: 'var(--accent-text)' }}
                    title="导出工程或设为 AI 参考时，连带附带绑定的配套资产（如弹药、特效、音效）"
                  >
                    <input
                      type="checkbox"
                      checked={includeRelated}
                      onChange={(e) => setIncludeRelated(e.target.checked)}
                      style={{ verticalAlign: 'middle', marginRight: 3 }}
                    />
                    连带配套({asset.relations.length})
                  </label>
                )}
                {hasConfiguredSpriteSheets && (
                  <label
                    style={{ cursor: 'pointer', color: 'var(--accent-text)' }}
                    title="导出到 Godot 4 工程时自动生成可直接挂载 AnimatedSprite2D 的 SpriteFrames (.tres) 资源"
                  >
                    <input
                      type="checkbox"
                      checked={withGodotTres}
                      onChange={(e) => setWithGodotTres(e.target.checked)}
                      style={{ verticalAlign: 'middle', marginRight: 3 }}
                    />
                    附带 .tres
                  </label>
                )}
              </span>
              {!confirmDelete ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ color: 'var(--danger-text)' }}
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 size={12} /> 移至回收站
                </button>
              ) : (
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={() => setConfirmDelete(false)}>
                    取消
                  </button>
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => void onDelete(asset.id)}>
                    确认移入 _trash
                  </button>
                </div>
              )}
            </div>
          </>
        )}

        {infoTab === 'spec' && (
          <InspectorMetaEditors
            app={app}
            asset={asset}
            allUsageTags={allUsageTags}
            allStyleTags={allStyleTags}
            allGenreTags={allGenreTags}
            onUpdate={onUpdate}
            onSyncFromSource={onSyncFromSource}
            onOpenLocal={onOpenLocal}
            onAddCustomTag={onAddCustomTag}
            onToast={onToast}
          />
        )}

        {infoTab === 'history' && (
          <>
            <div className="field-block">
              <div className="field-label">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <FileText size={12} /> 制作说明与复用备注
                </span>
                {notesDraft !== asset.notes && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                    onClick={() => void onUpdate(asset.id, { notes: notesDraft })}
                  >
                    保存说明
                  </button>
                )}
              </div>
              <textarea
                className="glass-textarea"
                style={{ minHeight: 84 }}
                placeholder="记录是怎么做出来的、用了什么提示词/参数、风格要点..."
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                onBlur={() => {
                  if (notesDraft !== asset.notes) {
                    void onUpdate(asset.id, { notes: notesDraft });
                  }
                }}
              />
            </div>

            <AssetHistoryPanel
              app={app}
              asset={asset}
              onBootstrapUpdated={onBootstrapUpdated}
              onToast={onToast}
            />
          </>
        )}
        </div>
      </div>

      {/* Bottom Sticky Action Footer */}
      <div className="inspector-footer">
        {caps.canUpdateContext ? (
          <>
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 1 }}
              onClick={() =>
                void onAttachSingleRef(asset, (asset.relations?.length || 0) > 0 && includeRelated)
              }
            >
              <Sparkles size={14} />{' '}
              {(asset.relations?.length || 0) > 0 && includeRelated
                ? `设为 AI 参考 (+${asset.relations.length}配套)`
                : '设为 AI 参考'}
            </button>
            <button
              type="button"
              className={`btn btn-icon ${refPicked ? 'btn-primary' : ''}`}
              onClick={onToggleRef}
              title={refPicked ? '移出多选栏' : '加入多选（批量整理/多图参考）'}
            >
              {refPicked ? <Check size={14} /> : <Plus size={14} />}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 1 }}
            onClick={() => void handleCopyReference()}
          >
            <Copy size={14} /> 复制参考发给 AI
          </button>
        )}
        <button
          type="button"
          className="btn"
          onClick={() => void handleExportClick()}
          disabled={exporting}
          title={`一键导出 ${exportableCount} 个成品/引擎组件文件到游戏工程（自动按英文 slug "${asset.slug}" 落盘，跳过预览与源码）`}
        >
          <FolderOutput size={14} /> {exporting ? '导出中...' : '导出工程'}
        </button>
        <button
          type="button"
          className="btn btn-icon"
          onClick={() => onOpenLocal('folder', asset.id, activeFile?.relPath)}
          title="在文件夹中打开"
        >
          <FolderOpen size={14} />
        </button>
        <button type="button" className="btn btn-icon" onClick={() => void handleCopyPath()} title="复制路径">
          <Copy size={14} />
        </button>
      </div>
    </aside>
  );
};
