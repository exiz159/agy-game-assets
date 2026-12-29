import React, { useState } from 'react';
import { Check, FolderKanban, ListChecks, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { getCategoryShortLabel } from '../../shared/taxonomy.js';
import type { AssetItem } from '../../shared/types.js';

interface Props {
  collections: string[];
  collectionCounts: Record<string, number>;
  assets: AssetItem[];
  initialFocusCollection?: string;
  onClose: () => void;
  onCreateCollection: (name: string) => Promise<void>;
  onRenameCollection: (oldName: string, newName: string) => Promise<void>;
  onDeleteCollection: (name: string) => Promise<void>;
  onToggleAssetCollection: (asset: AssetItem, colName: string) => Promise<void>;
}

export const CollectionManageModal: React.FC<Props> = ({
  collections,
  collectionCounts,
  assets,
  initialFocusCollection,
  onClose,
  onCreateCollection,
  onRenameCollection,
  onDeleteCollection,
  onToggleAssetCollection,
}) => {
  const [newName, setNewName] = useState('');
  const [renamingCol, setRenamingCol] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deletingCol, setDeletingCol] = useState<string | null>(null);
  const [editingMembersCol, setEditingMembersCol] = useState<string | null>(initialFocusCollection || null);
  const [memberSearch, setMemberSearch] = useState('');
  const [busy, setBusy] = useState(false);

  const handleCreate = async () => {
    const clean = newName.trim();
    if (!clean) return;
    setBusy(true);
    try {
      await onCreateCollection(clean);
      setNewName('');
    } finally {
      setBusy(false);
    }
  };

  const handleCommitRename = async (oldName: string) => {
    const clean = renameDraft.trim();
    if (!clean || clean === oldName) {
      setRenamingCol(null);
      return;
    }
    setBusy(true);
    try {
      await onRenameCollection(oldName, clean);
      if (editingMembersCol === oldName) setEditingMembersCol(clean);
      setRenamingCol(null);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async (name: string) => {
    setBusy(true);
    try {
      await onDeleteCollection(name);
      if (editingMembersCol === name) setEditingMembersCol(null);
      setDeletingCol(null);
    } finally {
      setBusy(false);
    }
  };

  const filteredMembers = assets.filter((a) => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return true;
    return `${a.name} ${a.collections.join(' ')} ${a.usageTags.join(' ')}`.toLowerCase().includes(q);
  });

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 15, fontWeight: 600 }}>
            <FolderKanban size={16} style={{ color: 'var(--accent-text)' }} /> 管理合集与素材归属
          </span>
          <button type="button" className="btn btn-icon btn-sm" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
          支持重命名合集（改名成已有合集会自动合并）、安全删除合集（仅移除合集标签，不删任何素材文件），以及勾选增删合集内的素材。
        </div>

        {/* Create New Collection */}
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            className="glass-input"
            style={{ height: 34 }}
            placeholder="输入新合集名称（如：星界女武神 / 科幻武装）..."
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreate();
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !newName.trim()}
            onClick={() => void handleCreate()}
          >
            <Plus size={14} /> 新建
          </button>
        </div>

        {/* Collections List */}
        <div className="col-manage-list">
          {collections.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)', textAlign: 'center', padding: '18px 0' }}>
              暂无合集，先在上方创建一个项目合集吧。
            </div>
          ) : (
            collections.map((col) => {
              const count = collectionCounts[col] || 0;
              const isRenaming = renamingCol === col;
              const isDeleting = deletingCol === col;
              const isEditingMembers = editingMembersCol === col;

              return (
                <div key={col} className="col-manage-item">
                  <div className="col-manage-row">
                    {isRenaming ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1 }}>
                        <input
                          className="glass-input"
                          style={{ height: 28, padding: '0 8px', fontSize: 12.5 }}
                          autoFocus
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleCommitRename(col);
                            if (e.key === 'Escape') setRenamingCol(null);
                          }}
                        />
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busy}
                          onClick={() => void handleCommitRename(col)}
                        >
                          <Check size={12} /> 保存
                        </button>
                        <button type="button" className="btn btn-sm" onClick={() => setRenamingCol(null)}>
                          取消
                        </button>
                      </div>
                    ) : isDeleting ? (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flex: 1 }}>
                        <span style={{ fontSize: 12, color: 'var(--danger-text)' }}>
                          确认删除合集「{col}」？（保留全部 {count} 项素材文件）
                        </span>
                        <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                          <button type="button" className="btn btn-sm" onClick={() => setDeletingCol(null)}>
                            取消
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            disabled={busy}
                            onClick={() => void handleConfirmDelete(col)}
                          >
                            确认删除
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                          <FolderKanban size={14} style={{ color: 'var(--accent-text)', flexShrink: 0 }} />
                          <span style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {col}
                          </span>
                          <span className="brand-count">{count} 项</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                          <button
                            type="button"
                            className={`btn btn-sm ${isEditingMembers ? 'btn-primary' : ''}`}
                            onClick={() => {
                              setEditingMembersCol(isEditingMembers ? null : col);
                              setMemberSearch('');
                            }}
                            title="勾选移入或移出此合集的素材"
                          >
                            <ListChecks size={12} /> 管理素材
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setDeletingCol(null);
                              setRenamingCol(col);
                              setRenameDraft(col);
                            }}
                            title="重命名此合集"
                          >
                            <Pencil size={11.5} /> 重命名
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ color: 'var(--danger-text)' }}
                            onClick={() => {
                              setRenamingCol(null);
                              setDeletingCol(col);
                            }}
                            title="删除此合集（不删除素材文件）"
                          >
                            <Trash2 size={11.5} />
                          </button>
                        </div>
                      </>
                    )}
                  </div>

                  {isEditingMembers && (
                    <div className="col-member-picker">
                      <div className="search-wrap" style={{ marginBottom: 6 }}>
                        <Search size={12.5} className="search-icon" />
                        <input
                          className="search-input"
                          style={{ height: 28, fontSize: 12 }}
                          placeholder="筛选素材名称加入或移出此合集..."
                          value={memberSearch}
                          onChange={(e) => setMemberSearch(e.target.value)}
                        />
                      </div>
                      <div className="col-member-list">
                        {filteredMembers.map((a) => {
                          const inCol = a.collections.includes(col);
                          return (
                            <button
                              key={a.id}
                              type="button"
                              className={`col-member-row ${inCol ? 'active' : ''}`}
                              onClick={() => void onToggleAssetCollection(a, col)}
                            >
                              <span className={`col-check-box ${inCol ? 'checked' : ''}`}>
                                {inCol && <Check size={10.5} />}
                              </span>
                              <span className="col-member-name">{a.name}</span>
                              <span className="mini-tag">{getCategoryShortLabel(a.category)}</span>
                              {a.collections.filter((c) => c !== col).slice(0, 1).map((other) => (
                                <span key={other} className="mini-tag" style={{ opacity: 0.7 }}>
                                  {other}
                                </span>
                              ))}
                            </button>
                          );
                        })}
                        {filteredMembers.length === 0 && (
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', padding: 8, textAlign: 'center' }}>
                            无匹配素材
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
