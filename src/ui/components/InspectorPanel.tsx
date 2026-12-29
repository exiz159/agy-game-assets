import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  ExternalLink,
  File as FileIcon,
  FolderKanban,
  FolderOpen,
  FolderOutput,
  Layers,
  Maximize2,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import {
  CATEGORIES,
  DEFAULT_FACINGS,
  DEFAULT_PERSPECTIVES,
  USAGE_GROUPS,
} from '../../shared/taxonomy.js';
import type { AssetCategory, AssetItem, AssetSpec, SpriteConfig } from '../../shared/types.js';
import { buildAssetReferenceBlock, copyTextReliably, formatBytes, type HostCaps } from '../bridge.js';
import { MediaAndVfxViewer } from './MediaAndVfxViewer.js';
import { Model3DViewer } from './Model3DViewer.js';
import { SpriteViewer } from './SpriteViewer.js';

interface Props {
  app: App;
  asset: AssetItem;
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
  onExpandLightbox: (relPath?: string) => void;
  onUpdate: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onSaveFileSprite: (id: string, relPath: string, sprite: SpriteConfig) => Promise<void>;
  onExportToProject: (assetId: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onGenerateBlendPreview: (assetId: string, blendRelPath: string) => Promise<void>;
  onOpenLocal: (
    mode: 'folder' | 'default' | 'blender' | 'godot' | 'source_project',
    assetId: string,
    relPath?: string,
  ) => void;
  onToggleRef: () => void;
  onAttachSingleRef: (asset: AssetItem) => Promise<void>;
  onAddCustomTag: (
    group: 'collections' | 'usageTags' | 'styleTags' | 'genreTags' | 'sourceTools',
    tag: string,
  ) => Promise<void>;
  onToast: (msg: string) => void;
}

export const InspectorPanel: React.FC<Props> = ({
  app,
  asset,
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
  onExpandLightbox,
  onUpdate,
  onSaveFileSprite,
  onExportToProject,
  onDelete,
  onGenerateBlendPreview,
  onOpenLocal,
  onToggleRef,
  onAttachSingleRef,
  onAddCustomTag,
  onToast,
}) => {
  const [nameDraft, setNameDraft] = useState(asset.name);
  const [notesDraft, setNotesDraft] = useState(asset.notes);
  const [sourceDraft, setSourceDraft] = useState(asset.sourceTool);
  const [specDraft, setSpecDraft] = useState<AssetSpec>(asset.spec || {});
  const [sourceProjDraft, setSourceProjDraft] = useState(asset.sourceProjectPath || '');
  const [activeRelPath, setActiveRelPath] = useState(
    asset.preview3dFile || asset.primaryFile || asset.files[0]?.relPath || '',
  );
  const [showInternalFiles, setShowInternalFiles] = useState(false);
  const [editingTags, setEditingTags] = useState(false);
  const [editingSpec, setEditingSpec] = useState(false);
  const [addingCollection, setAddingCollection] = useState(false);
  const [newCollectionVal, setNewCollectionVal] = useState('');
  const [exporting, setExporting] = useState(false);
  const [customInput, setCustomInput] = useState<{
    group: 'usageTags' | 'styleTags' | 'genreTags' | null;
    value: string;
  }>({
    group: null,
    value: '',
  });
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setNameDraft(asset.name);
    setNotesDraft(asset.notes);
    setSourceDraft(asset.sourceTool);
    setSpecDraft(asset.spec || {});
    setSourceProjDraft(asset.sourceProjectPath || '');
    const initRel = asset.preview3dFile || asset.primaryFile || asset.files[0]?.relPath || '';
    setActiveRelPath(initRel);
    const f = asset.files.find((x) => x.relPath === initRel);
    setShowInternalFiles(Boolean(f && f.role !== 'showcase'));
    setConfirmDelete(false);
    setEditingTags(false);
    setEditingSpec(false);
    setAddingCollection(false);
    setNewCollectionVal('');
  }, [asset.id]);

  // Keep preview focused on newly baked 3D preview without resetting open editors
  useEffect(() => {
    if (asset.preview3dFile) {
      setActiveRelPath(asset.preview3dFile);
    }
  }, [asset.preview3dFile]);

  const activeFile = asset.files.find((f) => f.relPath === activeRelPath) || asset.files[0];
  const showcaseFiles = asset.files.filter((f) => f.role === 'showcase');
  const internalFiles = asset.files.filter((f) => f.role !== 'showcase');
  const visiblePrimaryTabs = showcaseFiles.length > 0 ? showcaseFiles : asset.files;
  const extraImages = showcaseFiles
    .filter((f) => f.kind === 'image' && f.ext !== '.gif')
    .map((f) => f.relPath);
  const activeSpriteCfg =
    (activeFile && asset.spriteMap?.[activeFile.relPath]) || {
      ...asset.sprite,
      enabled: false,
    };

  const toggleTag = (field: 'usageTags' | 'styleTags' | 'genreTags' | 'collections', tag: string) => {
    const current = asset[field] || [];
    const next = current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag];
    void onUpdate(asset.id, { [field]: next });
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

  const commitCustomTag = async (group: 'usageTags' | 'styleTags' | 'genreTags') => {
    const clean = customInput.value.trim();
    if (!clean) {
      setCustomInput({ group: null, value: '' });
      return;
    }
    await onAddCustomTag(group, clean);
    if (!asset[group].includes(clean)) {
      await onUpdate(asset.id, { [group]: [...asset[group], clean] });
    }
    setCustomInput({ group: null, value: '' });
  };

  const saveSpecFields = (showFeedback: boolean) => {
    const cleanProj = sourceProjDraft.trim();
    const curSpec = asset.spec || {};
    const changed =
      cleanProj !== (asset.sourceProjectPath || '') ||
      (specDraft.baseSize || '') !== (curSpec.baseSize || '') ||
      (specDraft.perspective || '') !== (curSpec.perspective || '') ||
      (specDraft.facing || '') !== (curSpec.facing || '') ||
      (specDraft.outline || '') !== (curSpec.outline || '') ||
      (specDraft.anchors || '') !== (curSpec.anchors || '') ||
      (specDraft.engineTarget || '') !== (curSpec.engineTarget || '');
    if (changed) {
      void onUpdate(asset.id, {
        spec: specDraft,
        sourceProjectPath: cleanProj,
      });
    }
    if (showFeedback) {
      onToast('已保存技术规格与源工程关联');
    }
  };

  const handleSaveSpec = () => saveSpecFields(true);
  const handleBlurSpec = () => saveSpecFields(false);

  const handleAddColor = (hex: string) => {
    const upper = hex.toUpperCase();
    if (!asset.palette.includes(upper)) {
      void onUpdate(asset.id, { palette: [...asset.palette, upper] });
    }
  };

  const handleRemoveColor = (hex: string) => {
    void onUpdate(asset.id, { palette: asset.palette.filter((c) => c !== hex) });
  };

  const handleCopyPath = async () => {
    const full = activeFile
      ? `${asset.folderPath}${asset.folderPath.endsWith('\\') ? '' : '\\'}${activeFile.relPath.replace(/\//g, '\\')}`
      : asset.folderPath;
    const ok = await copyTextReliably(app, full);
    onToast(ok ? '已复制文件路径' : '复制失败，请手动查看目录');
  };

  const handleCopyReference = async () => {
    const text = buildAssetReferenceBlock(asset);
    const ok = await copyTextReliably(app, text);
    onToast(ok ? '已复制结构化参考说明，直接 Ctrl+V 粘贴发给 AI 即可' : '复制失败');
  };

  const handleExportClick = async () => {
    setExporting(true);
    try {
      await onExportToProject(asset.id);
    } finally {
      setExporting(false);
    }
  };

  const renderUsagePicker = () => {
    const knownGrouped = new Set(USAGE_GROUPS.flatMap((g) => g.tags));
    const ungrouped = allUsageTags.filter((t) => !knownGrouped.has(t));
    return (
      <div className="field-block">
        <div className="field-label">
          <span>内容用途（按游戏实体分组）</span>
          <button
            type="button"
            className="btn btn-sm"
            style={{ height: 22, padding: '0 7px', fontSize: 11 }}
            onClick={() =>
              setCustomInput((prev) =>
                prev.group === 'usageTags' ? { group: null, value: '' } : { group: 'usageTags', value: '' },
              )
            }
          >
            <Plus size={11} /> 自定义
          </button>
        </div>
        {customInput.group === 'usageTags' && (
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              className="glass-input"
              style={{ height: 28, padding: '0 9px', fontSize: 12 }}
              placeholder="输入新的用途标签后回车..."
              autoFocus
              value={customInput.value}
              onChange={(e) => setCustomInput({ group: 'usageTags', value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void commitCustomTag('usageTags');
                if (e.key === 'Escape') setCustomInput({ group: null, value: '' });
              }}
            />
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void commitCustomTag('usageTags')}>
              添加
            </button>
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {USAGE_GROUPS.map((grp) => (
            <div key={grp.id} className="usage-group-row">
              <span className="usage-group-label">{grp.label}</span>
              <div className="chip-cloud" style={{ padding: 0 }}>
                {grp.tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className={`tag-chip ${asset.usageTags.includes(tag) ? 'active' : ''}`}
                    onClick={() => toggleTag('usageTags', tag)}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {ungrouped.length > 0 && (
            <div className="usage-group-row">
              <span className="usage-group-label">自定义</span>
              <div className="chip-cloud" style={{ padding: 0 }}>
                {ungrouped.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className={`tag-chip ${asset.usageTags.includes(tag) ? 'active' : ''}`}
                    onClick={() => toggleTag('usageTags', tag)}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderTagPicker = (title: string, field: 'styleTags' | 'genreTags', options: string[]) => (
    <div className="field-block">
      <div className="field-label">
        <span>{title}</span>
        <button
          type="button"
          className="btn btn-sm"
          style={{ height: 22, padding: '0 7px', fontSize: 11 }}
          onClick={() =>
            setCustomInput((prev) =>
              prev.group === field ? { group: null, value: '' } : { group: field, value: '' },
            )
          }
        >
          <Plus size={11} /> 自定义
        </button>
      </div>
      {customInput.group === field && (
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            className="glass-input"
            style={{ height: 28, padding: '0 9px', fontSize: 12 }}
            placeholder={`输入新的${title}标签后回车...`}
            autoFocus
            value={customInput.value}
            onChange={(e) => setCustomInput({ group: field, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void commitCustomTag(field);
              if (e.key === 'Escape') setCustomInput({ group: null, value: '' });
            }}
          />
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void commitCustomTag(field)}>
            添加
          </button>
        </div>
      )}
      <div className="chip-cloud" style={{ padding: 0 }}>
        {options.map((tag) => {
          const on = asset[field].includes(tag);
          return (
            <button
              key={tag}
              type="button"
              className={`tag-chip ${on ? 'active' : ''}`}
              onClick={() => toggleTag(field, tag)}
            >
              {tag}
            </button>
          );
        })}
      </div>
    </div>
  );

  const selectedAllTags = [
    ...asset.usageTags.map((t) => ({ field: 'usageTags' as const, tag: t })),
    ...asset.styleTags.map((t) => ({ field: 'styleTags' as const, tag: t })),
    ...asset.genreTags.map((t) => ({ field: 'genreTags' as const, tag: t })),
  ];

  const specBadges = [
    asset.spec?.baseSize,
    asset.spec?.perspective,
    asset.spec?.facing,
    asset.spec?.outline ? `描边 ${asset.spec.outline}` : '',
    asset.spec?.engineTarget,
  ].filter(Boolean) as string[];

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

      {/* Pinned Top Interactive Preview Stage */}
      <div className="inspector-stage-pin">
        {activeFile && activeFile.kind === 'model3d' ? (
          <Model3DViewer
            app={app}
            assetId={asset.id}
            relPath={activeFile.relPath}
            ext={activeFile.ext}
            onExpand={() => onExpandLightbox(activeFile.relPath)}
          />
        ) : activeFile && activeFile.kind === 'image' ? (
          <SpriteViewer
            app={app}
            assetId={asset.id}
            relPath={activeFile.relPath}
            isPixelCategory={asset.category === 'pixel'}
            sprite={activeSpriteCfg}
            extraImageFiles={extraImages}
            onExpand={() => onExpandLightbox(activeFile.relPath)}
            onSaveSprite={(rel, next) => void onSaveFileSprite(asset.id, rel, next)}
          />
        ) : activeFile ? (
          <MediaAndVfxViewer
            app={app}
            asset={asset}
            activeFile={activeFile}
            previewBaseUrl={previewBaseUrl}
            onExpand={() => onExpandLightbox(activeFile.relPath)}
            onGenerateBlendPreview={async (blendRel) => {
              await onGenerateBlendPreview(asset.id, blendRel);
            }}
            onOpenLocal={(mode, rel) => onOpenLocal(mode, asset.id, rel)}
            onToast={onToast}
          />
        ) : null}

        {/* Clean Role-Separated File Switcher: Showcase files front & center; Engine/Source collapsed neatly! */}
        {(visiblePrimaryTabs.length > 1 || internalFiles.length > 0) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div className="pill-scroll">
              {visiblePrimaryTabs.map((f) => (
                <button
                  key={f.relPath}
                  type="button"
                  className={`tag-chip ${activeFile?.relPath === f.relPath ? 'active' : ''}`}
                  onClick={() => setActiveRelPath(f.relPath)}
                  title={`${f.relPath}${f.width && f.height ? ` (${f.width}×${f.height})` : ''} · ${formatBytes(f.size)}`}
                >
                  <FileIcon size={11} />
                  {f.name}
                </button>
              ))}
              {internalFiles.length > 0 && (
                <button
                  type="button"
                  className={`tag-chip tag-chip-muted ${showInternalFiles ? 'active' : ''}`}
                  onClick={() => setShowInternalFiles((v) => !v)}
                  title="展开/收起引擎贴图蒙版、Shader 与源码文件"
                >
                  <Layers size={11} />
                  组件/源码 ({internalFiles.length})
                </button>
              )}
            </div>

            {showInternalFiles && internalFiles.length > 0 && (
              <div className="pill-scroll internal-file-strip">
                {internalFiles.map((f) => (
                  <button
                    key={f.relPath}
                    type="button"
                    className={`tag-chip ${activeFile?.relPath === f.relPath ? 'active' : ''}`}
                    onClick={() => setActiveRelPath(f.relPath)}
                    title={`${f.role === 'source' ? '源码/配置' : '引擎组件'} · ${f.relPath} (${formatBytes(f.size)})`}
                  >
                    {f.role === 'source' ? <Code2 size={11} /> : <Layers size={11} />}
                    {f.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Metadata, Collections, Spec & Notes */}
      <div className="inspector-scroll">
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

        {/* Collections / Project Pack Picker (with clear remove X, add +, and quick atomic Move!) */}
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
                    onClick={() => toggleTag('collections', col)}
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

        {/* Compact Selected Tags + Expandable Grouped Tag Editor */}
        <div className="field-block">
          <div className="field-label">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Tag size={12} /> 标签（用途 / 风格 / 游戏类型）
            </span>
            <button
              type="button"
              className={`btn btn-sm ${editingTags ? 'btn-primary' : ''}`}
              style={{ height: 22, padding: '0 8px', fontSize: 11 }}
              onClick={() => setEditingTags((v) => !v)}
            >
              {editingTags ? (
                <>
                  <ChevronUp size={11} /> 收起选择
                </>
              ) : (
                <>
                  <ChevronDown size={11} /> 编辑标签
                </>
              )}
            </button>
          </div>

          {!editingTags ? (
            <div className="chip-cloud" style={{ padding: 0 }}>
              {selectedAllTags.length === 0 ? (
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  暂未打标签（点右侧“编辑标签”随时添加）
                </span>
              ) : (
                selectedAllTags.map(({ field, tag }) => (
                  <span
                    key={`${field}-${tag}`}
                    className="tag-chip active"
                    onClick={() => toggleTag(field, tag)}
                    title="点击移除该标签"
                  >
                    {tag} <X size={10} />
                  </span>
                ))
              )}
            </div>
          ) : (
            <div className="inspector-subcard">
              {renderUsagePicker()}
              {renderTagPicker('美术风格', 'styleTags', allStyleTags)}
              {renderTagPicker('适用游戏类型', 'genreTags', allGenreTags)}
            </div>
          )}
        </div>

        {/* Structured Technical Spec & Source Project Link (AI Reference Boost!) */}
        <div className="field-block">
          <div className="field-label">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <SlidersHorizontal size={12} /> 技术规格与源工程（AI 复刻基准）
            </span>
            <div style={{ display: 'flex', gap: 5 }}>
              {asset.sourceProjectPath && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                  onClick={() => onOpenLocal('source_project', asset.id)}
                  title={`打开关联源工程：${asset.sourceProjectPath}`}
                >
                  <ExternalLink size={10.5} /> 源工程
                </button>
              )}
              <button
                type="button"
                className={`btn btn-sm ${editingSpec ? 'btn-primary' : ''}`}
                style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                onClick={() => setEditingSpec((v) => !v)}
              >
                {editingSpec ? (
                  <>
                    <ChevronUp size={11} /> 收起
                  </>
                ) : (
                  <>
                    <ChevronDown size={11} /> 编辑规格
                  </>
                )}
              </button>
            </div>
          </div>

          {!editingSpec ? (
            <div className="chip-cloud" style={{ padding: 0 }}>
              {specBadges.length === 0 && !asset.sourceProjectPath ? (
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  可记录基准尺寸、视角、朝向、描边与源工程路径，供 AI 精准复刻
                </span>
              ) : (
                <>
                  {specBadges.map((b) => (
                    <span key={b} className="mini-tag" style={{ maxWidth: 'none' }}>
                      {b}
                    </span>
                  ))}
                  {asset.spec?.anchors && (
                    <span className="mini-tag" style={{ maxWidth: 'none' }}>
                      锚点: {asset.spec.anchors}
                    </span>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="inspector-subcard">
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div className="field-block">
                  <div className="field-label">基准尺寸</div>
                  <input
                    className="glass-input"
                    style={{ height: 29, padding: '0 8px', fontSize: 12 }}
                    placeholder="如 64x32 / 831x1216"
                    value={specDraft.baseSize || ''}
                    onChange={(e) => setSpecDraft((s) => ({ ...s, baseSize: e.target.value }))}
                    onBlur={handleBlurSpec}
                  />
                </div>
                <div className="field-block">
                  <div className="field-label">目标引擎</div>
                  <input
                    className="glass-input"
                    style={{ height: 29, padding: '0 8px', fontSize: 12 }}
                    placeholder="如 Godot 4 / Unity"
                    value={specDraft.engineTarget || ''}
                    onChange={(e) => setSpecDraft((s) => ({ ...s, engineTarget: e.target.value }))}
                    onBlur={handleBlurSpec}
                  />
                </div>
                <div className="field-block">
                  <div className="field-label">视角</div>
                  <input
                    list="vault-spec-perspectives"
                    className="glass-input"
                    style={{ height: 29, padding: '0 8px', fontSize: 12 }}
                    placeholder="如 横版侧面"
                    value={specDraft.perspective || ''}
                    onChange={(e) => setSpecDraft((s) => ({ ...s, perspective: e.target.value }))}
                    onBlur={handleBlurSpec}
                  />
                  <datalist id="vault-spec-perspectives">
                    {DEFAULT_PERSPECTIVES.map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                </div>
                <div className="field-block">
                  <div className="field-label">朝向</div>
                  <input
                    list="vault-spec-facings"
                    className="glass-input"
                    style={{ height: 29, padding: '0 8px', fontSize: 12 }}
                    placeholder="如 朝右"
                    value={specDraft.facing || ''}
                    onChange={(e) => setSpecDraft((s) => ({ ...s, facing: e.target.value }))}
                    onBlur={handleBlurSpec}
                  />
                  <datalist id="vault-spec-facings">
                    {DEFAULT_FACINGS.map((f) => (
                      <option key={f} value={f} />
                    ))}
                  </datalist>
                </div>
                <div className="field-block">
                  <div className="field-label">外描边规范</div>
                  <input
                    className="glass-input"
                    style={{ height: 29, padding: '0 8px', fontSize: 12 }}
                    placeholder="如 1px #101420"
                    value={specDraft.outline || ''}
                    onChange={(e) => setSpecDraft((s) => ({ ...s, outline: e.target.value }))}
                    onBlur={handleBlurSpec}
                  />
                </div>
                <div className="field-block">
                  <div className="field-label">关键锚点</div>
                  <input
                    className="glass-input"
                    style={{ height: 29, padding: '0 8px', fontSize: 12 }}
                    placeholder="如 握把[18,19] 枪口[61,12]"
                    value={specDraft.anchors || ''}
                    onChange={(e) => setSpecDraft((s) => ({ ...s, anchors: e.target.value }))}
                    onBlur={handleBlurSpec}
                  />
                </div>
              </div>
              <div className="field-block">
                <div className="field-label">关联源开发工程路径（可选）</div>
                <input
                  className="glass-input"
                  style={{ height: 29, padding: '0 8px', fontSize: 11.5, fontFamily: 'var(--font-mono)' }}
                  placeholder="如 D:\Projects\astral-valkyrie-godot"
                  value={sourceProjDraft}
                  onChange={(e) => setSourceProjDraft(e.target.value)}
                  onBlur={handleBlurSpec}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveSpec}>
                  保存规格
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Color Palette */}
        <div className="field-block">
          <div className="field-label">
            <span>调色板（可选）</span>
            <label
              className="btn btn-sm"
              style={{ height: 22, padding: '0 7px', fontSize: 11, cursor: 'pointer' }}
            >
              <Plus size={11} /> 拾色
              <input
                type="color"
                style={{ width: 0, height: 0, opacity: 0, position: 'absolute' }}
                onChange={(e) => handleAddColor(e.target.value)}
              />
            </label>
          </div>
          {asset.palette.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {asset.palette.map((hex) => (
                <div
                  key={hex}
                  className="tag-chip"
                  style={{ padding: '2px 7px', gap: 5 }}
                  onClick={async () => {
                    const ok = await copyTextReliably(app, hex);
                    onToast(ok ? `已复制色值 ${hex}` : '复制失败');
                  }}
                  title="点击复制色值"
                >
                  <span
                    style={{
                      width: 11,
                      height: 11,
                      borderRadius: 3,
                      background: hex,
                      border: '1px solid rgba(255,255,255,0.28)',
                    }}
                  />
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>{hex}</span>
                  <X
                    size={10}
                    style={{ opacity: 0.6 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveColor(hex);
                    }}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Notes */}
        <div className="field-block">
          <div className="field-label">
            <span>制作说明与复用备注</span>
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
            style={{ minHeight: 70 }}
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

        {asset.comfyPrompt && (
          <div className="inspector-subcard">
            <div className="field-label">
              <span>自动提取的 ComfyUI 参数</span>
              <button
                type="button"
                className="btn btn-sm"
                style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                onClick={async () => {
                  const ok = await copyTextReliably(app, asset.comfyPrompt);
                  onToast(ok ? '已复制 ComfyUI 参数' : '复制失败');
                }}
              >
                <Copy size={11} /> 复制
              </button>
            </div>
            <div
              style={{
                fontSize: 11.5,
                color: 'var(--text-secondary)',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                lineHeight: 1.5,
                maxHeight: 110,
                overflowY: 'auto',
              }}
            >
              {asset.comfyPrompt}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 2 }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            共 {asset.files.length} 个文件 · 体积 {formatBytes(asset.totalSize)}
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
      </div>

      {/* Bottom Sticky Action Footer */}
      <div className="inspector-footer">
        {caps.canUpdateContext ? (
          <>
            <button
              type="button"
              className="btn btn-primary"
              style={{ flex: 1 }}
              onClick={() => void onAttachSingleRef(asset)}
            >
              <Sparkles size={14} /> 设为 AI 参考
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
          title="一键导出引擎可用文件到 Godot / 游戏工程目录（自动跳过预览 HTML 与源码）"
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
