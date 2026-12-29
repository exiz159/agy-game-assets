import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Tag,
  X,
} from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import {
  DEFAULT_FACINGS,
  DEFAULT_PERSPECTIVES,
  USAGE_GROUPS,
} from '../../shared/taxonomy.js';
import type { AssetItem, AssetSpec } from '../../shared/types.js';
import { copyTextReliably } from '../bridge.js';

interface Props {
  app: App;
  asset: AssetItem;
  allUsageTags: string[];
  allStyleTags: string[];
  allGenreTags: string[];
  onUpdate: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onSyncFromSource: (assetId: string) => Promise<void>;
  onOpenLocal: (
    mode: 'folder' | 'default' | 'blender' | 'godot' | 'source_project',
    assetId: string,
    relPath?: string,
  ) => void;
  onAddCustomTag: (
    group: 'collections' | 'usageTags' | 'styleTags' | 'genreTags' | 'sourceTools',
    tag: string,
  ) => Promise<void>;
  onToast: (msg: string) => void;
}

export const InspectorMetaEditors: React.FC<Props> = ({
  app,
  asset,
  allUsageTags,
  allStyleTags,
  allGenreTags,
  onUpdate,
  onSyncFromSource,
  onOpenLocal,
  onAddCustomTag,
  onToast,
}) => {
  const [editingTags, setEditingTags] = useState(false);
  const [editingSpec, setEditingSpec] = useState(false);
  const [syncingSource, setSyncingSource] = useState(false);
  const [slugDraft, setSlugDraft] = useState(asset.slug || '');
  const [specDraft, setSpecDraft] = useState<AssetSpec>(asset.spec || {});
  const [sourceProjDraft, setSourceProjDraft] = useState(asset.sourceProjectPath || '');
  const [customInput, setCustomInput] = useState<{
    group: 'usageTags' | 'styleTags' | 'genreTags' | null;
    value: string;
  }>({
    group: null,
    value: '',
  });

  useEffect(() => {
    setSlugDraft(asset.slug || '');
    setSpecDraft(asset.spec || {});
    setSourceProjDraft(asset.sourceProjectPath || '');
    setEditingTags(false);
    setEditingSpec(false);
  }, [asset.id]);

  const toggleTag = (field: 'usageTags' | 'styleTags' | 'genreTags', tag: string) => {
    const current = asset[field] || [];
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

  const saveSpecFields = (showFeedback: boolean) => {
    const cleanProj = sourceProjDraft.trim();
    const cleanSlug = slugDraft.trim();
    const curSpec = asset.spec || {};
    const changed =
      cleanSlug !== (asset.slug || '') ||
      cleanProj !== (asset.sourceProjectPath || '') ||
      (specDraft.baseSize || '') !== (curSpec.baseSize || '') ||
      (specDraft.perspective || '') !== (curSpec.perspective || '') ||
      (specDraft.facing || '') !== (curSpec.facing || '') ||
      (specDraft.outline || '') !== (curSpec.outline || '') ||
      (specDraft.anchors || '') !== (curSpec.anchors || '') ||
      (specDraft.engineTarget || '') !== (curSpec.engineTarget || '');
    if (changed) {
      void onUpdate(asset.id, {
        slug: cleanSlug,
        spec: specDraft,
        sourceProjectPath: cleanProj,
      });
    }
    if (showFeedback) {
      onToast('已保存技术规格、导出标识与源工程关联');
    }
  };

  const handleTriggerSync = async () => {
    setSyncingSource(true);
    try {
      await onSyncFromSource(asset.id);
    } finally {
      setSyncingSource(false);
    }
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
    asset.slug ? `slug: ${asset.slug}` : '',
    asset.spec?.baseSize,
    asset.spec?.perspective,
    asset.spec?.facing,
    asset.spec?.outline ? `描边 ${asset.spec.outline}` : '',
    asset.spec?.engineTarget,
  ].filter(Boolean) as string[];

  return (
    <>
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

      {/* Structured Technical Spec, Export Slug & Source Project Sync */}
      <div className="field-block">
        <div className="field-label">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <SlidersHorizontal size={12} /> 技术规格与源工程（AI 复刻基准）
          </span>
          <div style={{ display: 'flex', gap: 5 }}>
            {asset.sourceProjectPath && (
              <>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                  disabled={syncingSource}
                  onClick={() => void handleTriggerSync()}
                  title={`从源工程（${asset.sourceProjectPath}）一键同步已修改的同名文件`}
                >
                  <RefreshCw size={10.5} style={syncingSource ? { animation: 'spin 0.9s linear infinite' } : undefined} />
                  {syncingSource ? '同步中' : '同步源工程'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                  onClick={() => onOpenLocal('source_project', asset.id)}
                  title={`打开关联源工程：${asset.sourceProjectPath}`}
                >
                  <ExternalLink size={10.5} /> 打开
                </button>
              </>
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
                可记录基准尺寸、视角、朝向、描边、导出 slug 与源工程路径，供 AI 精准复刻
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
                <div className="field-label">导出目录标识 (英文 slug)</div>
                <input
                  className="glass-input"
                  style={{ height: 29, padding: '0 8px', fontSize: 11.5, fontFamily: 'var(--font-mono)' }}
                  placeholder="如 silver_blue_pulse_rifle"
                  value={slugDraft}
                  onChange={(e) => setSlugDraft(e.target.value)}
                  onBlur={() => saveSpecFields(false)}
                />
              </div>
              <div className="field-block">
                <div className="field-label">基准尺寸</div>
                <input
                  className="glass-input"
                  style={{ height: 29, padding: '0 8px', fontSize: 12 }}
                  placeholder="如 64x32 / 831x1216"
                  value={specDraft.baseSize || ''}
                  onChange={(e) => setSpecDraft((s) => ({ ...s, baseSize: e.target.value }))}
                  onBlur={() => saveSpecFields(false)}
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
                  onBlur={() => saveSpecFields(false)}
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
                  onBlur={() => saveSpecFields(false)}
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
                  onBlur={() => saveSpecFields(false)}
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
                  onBlur={() => saveSpecFields(false)}
                />
              </div>
            </div>
            <div className="field-block">
              <div className="field-label">关键锚点</div>
              <input
                className="glass-input"
                style={{ height: 29, padding: '0 8px', fontSize: 12 }}
                placeholder="如 握把[18,19] 枪口[61,12]"
                value={specDraft.anchors || ''}
                onChange={(e) => setSpecDraft((s) => ({ ...s, anchors: e.target.value }))}
                onBlur={() => saveSpecFields(false)}
              />
            </div>
            <div className="field-block">
              <div className="field-label">关联源开发工程路径（可选）</div>
              <input
                className="glass-input"
                style={{ height: 29, padding: '0 8px', fontSize: 11.5, fontFamily: 'var(--font-mono)' }}
                placeholder="如 D:\Projects\astral-valkyrie-godot"
                value={sourceProjDraft}
                onChange={(e) => setSourceProjDraft(e.target.value)}
                onBlur={() => saveSpecFields(false)}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => saveSpecFields(true)}>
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
    </>
  );
};
