import React, { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  FolderKanban,
  FolderMinus,
  Link2,
  Ruler,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  getCategoryShortLabel,
  RELATION_ROLE_LABELS,
  RELATION_ROLE_SHORT_LABELS,
  RELATION_ROLES_ORDER,
} from '../../shared/taxonomy.js';
import type { AssetItem, AssetRelation, AssetRelationRole } from '../../shared/types.js';

interface Props {
  pickedRefAssets: AssetItem[];
  allAssets: AssetItem[];
  allCollections: string[];
  collectionFilter: string;
  canUpdateContext: boolean;
  onToggleRefId: (id: string) => void;
  onClearSelection: () => void;
  onPushReferences: (items: AssetItem[]) => Promise<void>;
  onOpenCompare: () => void;
  onBatchCollectionOp: (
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
  ) => Promise<void>;
}

export const BatchSelectionDock: React.FC<Props> = ({
  pickedRefAssets,
  allAssets,
  allCollections,
  collectionFilter,
  canUpdateContext,
  onToggleRefId,
  onClearSelection,
  onPushReferences,
  onOpenCompare,
  onBatchCollectionOp,
}) => {
  const [batchColOpen, setBatchColOpen] = useState(false);
  const [batchColMode, setBatchColMode] = useState<'add' | 'move' | 'remove'>('add');
  const [batchColDraft, setBatchColDraft] = useState('');
  const [batchRelOpen, setBatchRelOpen] = useState(false);
  const [batchRelRole, setBatchRelRole] = useState<AssetRelationRole>('ammo_projectile');
  const [batchRelQuery, setBatchRelQuery] = useState('');

  const refIds = useMemo(() => pickedRefAssets.map((a) => a.id), [pickedRefAssets]);
  const refIdSet = useMemo(() => new Set(refIds), [refIds]);
  const canCompare = pickedRefAssets.length >= 2 && pickedRefAssets.length <= 4;

  const relationCandidates = useMemo(() => {
    const q = batchRelQuery.trim().toLowerCase();
    return allAssets
      .filter((a) => {
        if (refIdSet.has(a.id) && refIds.length === 1) return false;
        if (!q) return true;
        return `${a.name} ${a.slug} ${a.collections.join(' ')} ${a.usageTags.join(' ')}`
          .toLowerCase()
          .includes(q);
      })
      .slice(0, 10);
  }, [allAssets, batchRelQuery, refIdSet, refIds.length]);

  const batchRemovableCols = useMemo(() => {
    const set = new Set<string>();
    for (const a of pickedRefAssets) {
      for (const c of a.collections) set.add(c);
    }
    return Array.from(set);
  }, [pickedRefAssets]);

  const handleCollectionClick = async (colName: string) => {
    const clean = colName.trim();
    if (!clean || refIds.length === 0) return;
    if (batchColMode === 'add') {
      await onBatchCollectionOp(refIds, { addCollection: clean }, `已将 {n} 项素材加入合集「${clean}」`);
    } else if (batchColMode === 'move') {
      const fromCol = collectionFilter && collectionFilter !== '__uncollected__' ? collectionFilter : '*';
      await onBatchCollectionOp(
        refIds,
        { moveFromCollection: fromCol, moveToCollection: clean },
        fromCol !== '*'
          ? `已将 {n} 项素材从「${fromCol}」移动到「${clean}」`
          : `已将 {n} 项素材移动到合集「${clean}」`,
      );
    } else {
      await onBatchCollectionOp(refIds, { removeCollection: clean }, `已将 {n} 项素材从合集「${clean}」移出`);
    }
    setBatchColOpen(false);
    setBatchColDraft('');
  };

  const handleBatchBindRelation = async (target: AssetItem) => {
    const validIds = refIds.filter((id) => id !== target.id);
    if (validIds.length === 0) return;
    await onBatchCollectionOp(
      validIds,
      { addRelation: { targetId: target.id, role: batchRelRole } },
      `已为 {n} 项素材批量绑定${RELATION_ROLE_SHORT_LABELS[batchRelRole]}「${target.name}」`,
    );
    setBatchRelOpen(false);
    setBatchRelQuery('');
  };

  return (
    <div className="ref-dock" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
      {batchRelOpen && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11.5, fontWeight: 600 }}>批量配发配套资产：</span>
            <select
              className="glass-select"
              style={{ height: 25, fontSize: 11.5 }}
              value={batchRelRole}
              onChange={(e) => setBatchRelRole(e.target.value as AssetRelationRole)}
            >
              {RELATION_ROLES_ORDER.map((r) => (
                <option key={r} value={r}>
                  {RELATION_ROLE_LABELS[r]}
                </option>
              ))}
            </select>
            <div style={{ position: 'relative', flex: 1, minWidth: 150, display: 'flex', alignItems: 'center' }}>
              <Search size={11.5} style={{ position: 'absolute', left: 8, color: 'var(--text-muted)' }} />
              <input
                className="glass-input"
                style={{ height: 25, padding: '0 8px 0 25px', fontSize: 11.5 }}
                placeholder="搜目标弹药/特效/音效..."
                autoFocus
                value={batchRelQuery}
                onChange={(e) => setBatchRelQuery(e.target.value)}
              />
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', maxHeight: 74, overflowY: 'auto' }}>
            {relationCandidates.map((cand) => (
              <button
                key={cand.id}
                type="button"
                className="tag-chip"
                onClick={() => void handleBatchBindRelation(cand)}
                title={`一键为已选 ${refIds.length} 项素材批量绑定「${cand.name}」`}
              >
                <Link2 size={10} /> {cand.name}
                <span className="chip-cnt">{getCategoryShortLabel(cand.category)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {batchColOpen && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div className="segmented-toggle" style={{ padding: 2 }}>
              <button
                type="button"
                className={`seg-btn seg-btn-text ${batchColMode === 'add' ? 'active' : ''}`}
                onClick={() => setBatchColMode('add')}
              >
                加入合集
              </button>
              <button
                type="button"
                className={`seg-btn seg-btn-text ${batchColMode === 'move' ? 'active' : ''}`}
                onClick={() => setBatchColMode('move')}
              >
                移动到合集
              </button>
              <button
                type="button"
                className={`seg-btn seg-btn-text ${batchColMode === 'remove' ? 'active' : ''}`}
                onClick={() => setBatchColMode('remove')}
              >
                移出合集
              </button>
            </div>
            {batchColMode === 'remove' && (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                style={{ height: 24, fontSize: 11 }}
                onClick={() => {
                  void onBatchCollectionOp(
                    refIds,
                    { clearCollections: true },
                    '已将 {n} 项素材移出全部合集',
                  );
                  setBatchColOpen(false);
                }}
              >
                <FolderMinus size={11} /> 移出全部合集
              </button>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {(batchColMode === 'remove' ? batchRemovableCols : allCollections).map((col) => (
              <button
                key={col}
                type="button"
                className="tag-chip"
                onClick={() => void handleCollectionClick(col)}
              >
                <FolderKanban size={10} /> {col}
              </button>
            ))}
            {batchColMode === 'remove' && batchRemovableCols.length === 0 && (
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>所选素材当前均未归属任何合集</span>
            )}
            {batchColMode !== 'remove' && (
              <div style={{ display: 'flex', gap: 5, flex: 1, minWidth: 150 }}>
                <input
                  className="glass-input"
                  style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
                  placeholder={batchColMode === 'move' ? '输入新合集名并移动...' : '输入新合集名回车...'}
                  value={batchColDraft}
                  onChange={(e) => setBatchColDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleCollectionClick(batchColDraft);
                    if (e.key === 'Escape') setBatchColOpen(false);
                  }}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ height: 26 }}
                  onClick={() => void handleCollectionClick(batchColDraft)}
                >
                  {batchColMode === 'move' ? '移动' : '加入'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <div className="ref-dock-items">
          <span style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
            已选 {pickedRefAssets.length} 项
          </span>
          {pickedRefAssets.slice(0, 3).map((a) => (
            <span key={a.id} className="tag-chip active" onClick={() => onToggleRefId(a.id)}>
              {a.name} <X size={10} />
            </span>
          ))}
          {pickedRefAssets.length > 3 && (
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>+{pickedRefAssets.length - 3}</span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
          {canCompare && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={onOpenCompare}
              title="1:1 真实米制或统一像素缩放并排比对所选素材大小与风格一致性"
            >
              <Ruler size={12} /> 同台比对
            </button>
          )}
          <button
            type="button"
            className={`btn btn-sm ${batchRelOpen ? 'btn-primary' : ''}`}
            onClick={() => {
              setBatchColOpen(false);
              setBatchRelOpen((v) => !v);
            }}
            title="例如把同一颗子弹/特效/音效批量绑定给已选的多把武器"
          >
            <Link2 size={12} /> 批量配关联
          </button>
          <button
            type="button"
            className={`btn btn-sm ${batchColOpen ? 'btn-primary' : ''}`}
            onClick={() => {
              setBatchRelOpen(false);
              setBatchColOpen((v) => !v);
            }}
          >
            <ArrowRightLeft size={12} /> 整理合集
          </button>
          <button type="button" className="btn btn-sm" onClick={onClearSelection}>
            清空
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void onPushReferences(pickedRefAssets)}
          >
            <Sparkles size={12} /> {canUpdateContext ? '设为 AI 参考' : '复制给 AI'}
          </button>
        </div>
      </div>
    </div>
  );
};
