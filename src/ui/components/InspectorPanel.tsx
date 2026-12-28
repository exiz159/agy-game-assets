import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  File as FileIcon,
  FolderOpen,
  Maximize2,
  Plus,
  Sparkles,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { CATEGORIES } from '../../shared/taxonomy.js';
import type { AssetCategory, AssetItem, SpriteConfig } from '../../shared/types.js';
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
  allUsageTags: string[];
  allStyleTags: string[];
  allGenreTags: string[];
  allSourceTools: string[];
  onClose: () => void;
  onExpandLightbox: (relPath?: string) => void;
  onUpdate: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onGenerateBlendPreview: (assetId: string, blendRelPath: string) => Promise<void>;
  onOpenLocal: (mode: 'folder' | 'default' | 'blender' | 'godot', assetId: string, relPath?: string) => void;
  onToggleRef: () => void;
  onAttachSingleRef: (asset: AssetItem) => Promise<void>;
  onAddCustomTag: (group: 'usageTags' | 'styleTags' | 'genreTags' | 'sourceTools', tag: string) => Promise<void>;
  onToast: (msg: string) => void;
}

export const InspectorPanel: React.FC<Props> = ({
  app,
  asset,
  previewBaseUrl,
  compact,
  caps,
  refPicked,
  allUsageTags,
  allStyleTags,
  allGenreTags,
  allSourceTools,
  onClose,
  onExpandLightbox,
  onUpdate,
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
  const [activeRelPath, setActiveRelPath] = useState(
    asset.preview3dFile || asset.primaryFile || asset.files[0]?.relPath || '',
  );
  const [editingTags, setEditingTags] = useState(false);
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
    setActiveRelPath(asset.preview3dFile || asset.primaryFile || asset.files[0]?.relPath || '');
    setConfirmDelete(false);
    setEditingTags(false);
  }, [asset.id, asset.preview3dFile]);

  const activeFile = asset.files.find((f) => f.relPath === activeRelPath) || asset.files[0];
  const extraImages = asset.files.filter((f) => f.kind === 'image' && f.ext !== '.gif').map((f) => f.relPath);

  const toggleTag = (field: 'usageTags' | 'styleTags' | 'genreTags', tag: string) => {
    const current = asset[field];
    const next = current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag];
    void onUpdate(asset.id, { [field]: next });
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

  const handleSaveSprite = (next: SpriteConfig) => {
    void onUpdate(asset.id, { sprite: next });
  };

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
    onToast(ok ? '已复制文字参考说明，直接 Ctrl+V 粘贴发给 AI 即可' : '复制失败');
  };

  const renderTagPicker = (
    title: string,
    field: 'usageTags' | 'styleTags' | 'genreTags',
    options: string[],
  ) => (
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

      {/* Pinned Top Interactive Preview Stage (never scrolls away!) */}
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
            sprite={asset.sprite}
            extraImageFiles={extraImages}
            onExpand={() => onExpandLightbox(activeFile.relPath)}
            onSaveSprite={handleSaveSprite}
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

        {asset.files.length > 1 && (
          <div className="pill-scroll">
            {asset.files.map((f) => (
              <button
                key={f.relPath}
                type="button"
                className={`tag-chip ${activeFile?.relPath === f.relPath ? 'active' : ''}`}
                onClick={() => setActiveRelPath(f.relPath)}
                title={`${f.relPath} (${formatBytes(f.size)})`}
              >
                <FileIcon size={11} />
                {f.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Scrollable Metadata & Notes */}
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

        {/* Compact Selected Tags + Expandable Tag Editor */}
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
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                padding: 10,
                borderRadius: 12,
                border: '1px solid var(--border-subtle)',
                background: 'var(--glass-input-bg)',
              }}
            >
              {renderTagPicker('内容用途', 'usageTags', allUsageTags)}
              {renderTagPicker('美术风格', 'styleTags', allStyleTags)}
              {renderTagPicker('适用游戏类型', 'genreTags', allGenreTags)}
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
          <div
            className="field-block"
            style={{
              padding: 10,
              borderRadius: 12,
              border: '1px solid var(--border-subtle)',
              background: 'var(--glass-input-bg)',
            }}
          >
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
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>体积 {formatBytes(asset.totalSize)}</span>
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
              <Sparkles size={14} /> 设为本次对话 AI 参考
            </button>
            <button
              type="button"
              className={`btn btn-icon ${refPicked ? 'btn-primary' : ''}`}
              onClick={onToggleRef}
              title={refPicked ? '移出多选参考栏' : '加入多选参考栏'}
            >
              {refPicked ? <Check size={14} /> : <Plus size={14} />}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={() => void handleCopyReference()}>
            <Copy size={14} /> 复制参考说明发给 AI
          </button>
        )}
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
