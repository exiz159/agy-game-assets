import React, { useState } from 'react';
import {
  Box,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Film,
  FolderKanban,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Music,
  Pencil,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { CATEGORIES } from '../../shared/taxonomy.js';
import type { AssetCategory, VaultBootstrap } from '../../shared/types.js';
import { ASSET_DRAG_MIME } from './AssetCard.js';

function isInternalAssetDrag(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer?.types || []).includes(ASSET_DRAG_MIME);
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

interface Props {
  bootstrap: VaultBootstrap | null;
  totalAssetsCount: number;
  favCount: number;
  uncollectedCount: number;
  hasActiveFilters: boolean;
  favOnly: boolean;
  category: AssetCategory | 'all';
  collectionFilter: string;
  usageFilters: string[];
  styleFilters: string[];
  genreFilters: string[];
  sourceFilter: string;
  allCollections: string[];
  populatedUsageTags: string[];
  populatedStyleTags: string[];
  populatedGenreTags: string[];
  populatedSourceTools: string[];
  dropTargetCol: string | null;
  onSetDropTargetCol: (col: string | null) => void;
  onClearFilters: () => void;
  onToggleFavOnly: () => void;
  onSetCategory: React.Dispatch<React.SetStateAction<AssetCategory | 'all'>>;
  onSetCollectionFilter: React.Dispatch<React.SetStateAction<string>>;
  onToggleUsage: (tag: string) => void;
  onToggleStyle: (tag: string) => void;
  onToggleGenre: (tag: string) => void;
  onSetSourceFilter: React.Dispatch<React.SetStateAction<string>>;
  onOpenManageCollections: (focus?: string) => void;
  onCreateCollection: (name: string) => Promise<void>;
  onRenameCollection: (oldName: string, newName: string) => Promise<void>;
  onDeleteCollection: (name: string) => Promise<void>;
  onDropAssetsToCollection: (e: React.DragEvent, targetCol: string) => Promise<void>;
}

export const FilterSidebar: React.FC<Props> = ({
  bootstrap,
  totalAssetsCount,
  favCount,
  uncollectedCount,
  hasActiveFilters,
  favOnly,
  category,
  collectionFilter,
  usageFilters,
  styleFilters,
  genreFilters,
  sourceFilter,
  allCollections,
  populatedUsageTags,
  populatedStyleTags,
  populatedGenreTags,
  populatedSourceTools,
  dropTargetCol,
  onSetDropTargetCol,
  onClearFilters,
  onToggleFavOnly,
  onSetCategory,
  onSetCollectionFilter,
  onToggleUsage,
  onToggleStyle,
  onToggleGenre,
  onSetSourceFilter,
  onOpenManageCollections,
  onCreateCollection,
  onRenameCollection,
  onDeleteCollection,
  onDropAssetsToCollection,
}) => {
  const [openSections, setOpenSections] = useState({
    collections: true,
    categories: true,
    usage: true,
    style: true,
    genre: false,
    source: false,
  });
  const [addingSidebarCol, setAddingSidebarCol] = useState(false);
  const [sidebarColDraft, setSidebarColDraft] = useState('');
  const [renamingCol, setRenamingCol] = useState<string | null>(null);
  const [renameColDraft, setRenameColDraft] = useState('');
  const [deletingCol, setDeletingCol] = useState<string | null>(null);

  const commitSidebarCollection = async () => {
    const clean = sidebarColDraft.trim();
    if (!clean) {
      setAddingSidebarCol(false);
      return;
    }
    await onCreateCollection(clean);
    setSidebarColDraft('');
    setAddingSidebarCol(false);
  };

  return (
    <aside className="filter-sidebar">
      <div className="cat-list">
        <button
          type="button"
          className={`cat-item ${!hasActiveFilters ? 'active' : ''}`}
          onClick={onClearFilters}
        >
          <span className="cat-item-left">
            <LayoutGrid size={13} /> 全部素材
          </span>
          <span className="cat-count">{totalAssetsCount}</span>
        </button>
        <button
          type="button"
          className={`cat-item ${favOnly ? 'active' : ''}`}
          onClick={onToggleFavOnly}
        >
          <span className="cat-item-left">
            <Star size={13} fill={favOnly ? 'currentColor' : 'none'} /> 收藏夹
          </span>
          <span className="cat-count">{favCount}</span>
        </button>
      </div>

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
          <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
            <button
              type="button"
              className="btn btn-sm"
              style={{ height: 20, padding: '0 5px', fontSize: 10.5 }}
              onClick={() =>
                onOpenManageCollections(
                  collectionFilter && collectionFilter !== '__uncollected__' ? collectionFilter : undefined,
                )
              }
              title="打开合集管理面板（批量编辑成员、重命名、删除）"
            >
              <SlidersHorizontal size={10} />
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

            {allCollections.map((col) => {
              const isRenaming = renamingCol === col;
              const isDeleting = deletingCol === col;
              const isDropHot = dropTargetCol === col;

              if (isRenaming) {
                return (
                  <div key={col} style={{ display: 'flex', gap: 4, padding: '3px 4px' }}>
                    <input
                      className="glass-input"
                      style={{ height: 26, padding: '0 7px', fontSize: 11.5 }}
                      autoFocus
                      value={renameColDraft}
                      onChange={(e) => setRenameColDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          void onRenameCollection(col, renameColDraft);
                          setRenamingCol(null);
                        }
                        if (e.key === 'Escape') setRenamingCol(null);
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ height: 26, padding: '0 6px' }}
                      title="保存名称"
                      onClick={() => {
                        void onRenameCollection(col, renameColDraft);
                        setRenamingCol(null);
                      }}
                    >
                      <Check size={11} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ height: 26, padding: '0 5px' }}
                      onClick={() => setRenamingCol(null)}
                    >
                      <X size={11} />
                    </button>
                  </div>
                );
              }

              if (isDeleting) {
                return (
                  <div key={col} className="sidebar-confirm-strip">
                    <span>删合集「{col}」？(保留素材)</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        style={{ height: 21, padding: '0 7px', fontSize: 10.5 }}
                        onClick={() => {
                          void onDeleteCollection(col);
                          setDeletingCol(null);
                        }}
                      >
                        删
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ height: 21, padding: '0 6px', fontSize: 10.5 }}
                        onClick={() => setDeletingCol(null)}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={col}
                  className={`cat-item col-sidebar-row ${collectionFilter === col ? 'active' : ''} ${isDropHot ? 'drop-target-active' : ''}`}
                  onClick={() => onSetCollectionFilter((prev) => (prev === col ? '' : col))}
                  onDragOver={(e) => {
                    if (!isInternalAssetDrag(e)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (dropTargetCol !== col) onSetDropTargetCol(col);
                  }}
                  onDragLeave={() => {
                    if (dropTargetCol === col) onSetDropTargetCol(null);
                  }}
                  onDrop={(e) => void onDropAssetsToCollection(e, col)}
                  title={`点击筛选「${col}」，或直接把右侧素材卡片拖到这里归入/移动`}
                >
                  <span className="cat-item-left" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <FolderKanban size={12.5} style={{ flexShrink: 0 }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{col}</span>
                  </span>
                  <span className="col-row-right">
                    <span className="col-row-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="col-mini-btn"
                        title="重命名合集"
                        onClick={() => {
                          setDeletingCol(null);
                          setRenamingCol(col);
                          setRenameColDraft(col);
                        }}
                      >
                        <Pencil size={10.5} />
                      </button>
                      <button
                        type="button"
                        className="col-mini-btn danger"
                        title="删除合集（不删素材）"
                        onClick={() => {
                          setRenamingCol(null);
                          setDeletingCol(col);
                        }}
                      >
                        <Trash2 size={10.5} />
                      </button>
                    </span>
                    <span className="cat-count col-row-count">{bootstrap?.collectionCounts?.[col] || 0}</span>
                  </span>
                </div>
              );
            })}

            {uncollectedCount > 0 && allCollections.length > 0 && (
              <div
                className={`cat-item ${collectionFilter === '__uncollected__' ? 'active' : ''} ${dropTargetCol === '__uncollected__' ? 'drop-target-active' : ''}`}
                style={{ opacity: 0.78 }}
                onClick={() =>
                  onSetCollectionFilter((prev) => (prev === '__uncollected__' ? '' : '__uncollected__'))
                }
                onDragOver={(e) => {
                  if (!isInternalAssetDrag(e)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (dropTargetCol !== '__uncollected__') onSetDropTargetCol('__uncollected__');
                }}
                onDragLeave={() => {
                  if (dropTargetCol === '__uncollected__') onSetDropTargetCol(null);
                }}
                onDrop={(e) => void onDropAssetsToCollection(e, '__uncollected__')}
                title="拖到这里可将素材移出合集"
              >
                <span className="cat-item-left">未归类</span>
                <span className="cat-count">{uncollectedCount}</span>
              </div>
            )}

            {allCollections.length === 0 && !addingSidebarCol && (
              <div style={{ fontSize: 11, color: 'var(--text-muted)', padding: '2px 10px' }}>
                点右上角 + 按游戏项目归档
              </div>
            )}
          </div>
        )}
      </div>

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
                  onClick={() => onSetCategory((prev) => (prev === c.id ? 'all' : c.id))}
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
                  onClick={() => onToggleUsage(t)}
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
                  onClick={() => onToggleStyle(t)}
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
                  onClick={() => onToggleGenre(t)}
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
                  onClick={() => onSetSourceFilter((prev) => (prev === t ? '' : t))}
                >
                  {t} <span className="chip-cnt">{bootstrap?.sourceCounts?.[t] || 0}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
