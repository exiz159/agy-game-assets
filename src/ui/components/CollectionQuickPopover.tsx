import React, { useState } from 'react';
import { ArrowRightLeft, Check, FolderMinus, Plus, X } from 'lucide-react';
import type { AssetItem } from '../../shared/types.js';

export interface CollectionQuickMenuState {
  assetId: string;
  x: number;
  y: number;
  sourceCollection?: string;
}

interface Props {
  menu: CollectionQuickMenuState;
  asset: AssetItem;
  allCollections: string[];
  onClose: () => void;
  onToggleAssetCollection: (asset: AssetItem, colName: string) => Promise<void>;
  onBatchCollectionOp: (
    ids: string[],
    op: {
      addCollection?: string;
      removeCollection?: string;
      moveFromCollection?: string;
      moveToCollection?: string;
      clearCollections?: boolean;
    },
    successMsg: string,
  ) => Promise<void>;
}

export const CollectionQuickPopover: React.FC<Props> = ({
  menu,
  asset,
  allCollections,
  onClose,
  onToggleAssetCollection,
  onBatchCollectionOp,
}) => {
  const [newName, setNewName] = useState('');

  const commitNewAndAssign = async () => {
    const target = newName.trim();
    if (!target) return;
    const fromCol = menu.sourceCollection;
    await onBatchCollectionOp(
      [asset.id],
      fromCol ? { moveFromCollection: fromCol, moveToCollection: target } : { addCollection: target },
      `已将「${asset.name}」移入新合集「${target}」`,
    );
    setNewName('');
    onClose();
  };

  return (
    <div className="popover-backdrop" onClick={onClose}>
      <div
        className="col-quick-popover"
        style={{
          left: Math.max(12, Math.min(menu.x, window.innerWidth - 266)),
          top: Math.max(12, Math.min(menu.y, window.innerHeight - 320)),
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="col-popover-head">
          <span className="col-popover-title" title={asset.name}>
            合集 · {asset.name}
          </span>
          <button type="button" className="col-mini-btn" onClick={onClose} title="关闭">
            <X size={12} />
          </button>
        </div>

        <div className="col-popover-section">
          <div className="col-popover-label">所属合集（点击勾选/移出）</div>
          {allCollections.length === 0 ? (
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', padding: '3px 4px' }}>
              暂无合集，可在下方新建
            </div>
          ) : (
            <div className="col-popover-list">
              {allCollections.map((col) => {
                const inCol = asset.collections.includes(col);
                return (
                  <button
                    key={col}
                    type="button"
                    className={`col-popover-item ${inCol ? 'active' : ''}`}
                    onClick={() => void onToggleAssetCollection(asset, col)}
                  >
                    <span className={`col-check-box ${inCol ? 'checked' : ''}`}>{inCol && <Check size={10} />}</span>
                    <span className="col-popover-item-name">{col}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {(menu.sourceCollection || asset.collections.length > 0) && (
          <div className="col-popover-section">
            <div className="col-popover-label">
              {menu.sourceCollection ? `从「${menu.sourceCollection}」快捷移动` : '快捷移动 / 移出'}
            </div>
            <div className="col-popover-list">
              {allCollections
                .filter((c) => c !== menu.sourceCollection && !asset.collections.includes(c))
                .slice(0, 5)
                .map((targetCol) => (
                  <button
                    key={`mv-${targetCol}`}
                    type="button"
                    className="col-popover-item"
                    onClick={async () => {
                      const fromCol = menu.sourceCollection || '*';
                      await onBatchCollectionOp(
                        [asset.id],
                        { moveFromCollection: fromCol, moveToCollection: targetCol },
                        `已将「${asset.name}」移动到合集「${targetCol}」`,
                      );
                      onClose();
                    }}
                  >
                    <ArrowRightLeft size={11} style={{ color: 'var(--accent-text)', flexShrink: 0 }} />
                    <span className="col-popover-item-name">移至「{targetCol}」</span>
                  </button>
                ))}
              <button
                type="button"
                className="col-popover-item danger"
                onClick={async () => {
                  if (menu.sourceCollection) {
                    await onBatchCollectionOp(
                      [asset.id],
                      { removeCollection: menu.sourceCollection },
                      `已将「${asset.name}」移出合集「${menu.sourceCollection}」`,
                    );
                  } else {
                    await onBatchCollectionOp(
                      [asset.id],
                      { clearCollections: true },
                      `已将「${asset.name}」移出全部合集`,
                    );
                  }
                  onClose();
                }}
              >
                <FolderMinus size={11} style={{ flexShrink: 0 }} />
                <span className="col-popover-item-name">
                  {menu.sourceCollection ? `从「${menu.sourceCollection}」移出` : '移出全部合集'}
                </span>
              </button>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: 5, paddingTop: 2 }}>
          <input
            className="glass-input"
            style={{ height: 27, padding: '0 8px', fontSize: 11.5 }}
            placeholder="+ 新建合集并移入..."
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newName.trim()) void commitNewAndAssign();
            }}
          />
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ height: 27, padding: '0 8px' }}
            disabled={!newName.trim()}
            onClick={() => void commitNewAndAssign()}
          >
            <Plus size={11} />
          </button>
        </div>
      </div>
    </div>
  );
};
