import React, { useState } from 'react';
import { Filter, FolderKanban, Pencil, Star } from 'lucide-react';
import { CATEGORIES } from '../../shared/taxonomy.js';
import type { AssetCategory, VaultBootstrap } from '../../shared/types.js';

interface Props {
  bootstrap: VaultBootstrap | null;
  totalAssetsCount: number;
  favCount: number;
  favOnly: boolean;
  quickLens: 'all' | 'pixel_family' | 'related';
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
  onSetFavOnly: React.Dispatch<React.SetStateAction<boolean>>;
  onResetQuickLens: () => void;
  onSetCategory: React.Dispatch<React.SetStateAction<AssetCategory | 'all'>>;
  onSetCollectionFilter: React.Dispatch<React.SetStateAction<string>>;
  onToggleUsage: (tag: string) => void;
  onToggleStyle: (tag: string) => void;
  onToggleGenre: (tag: string) => void;
  onSetSourceFilter: React.Dispatch<React.SetStateAction<string>>;
  onOpenManageCollections: (focus?: string) => void;
}

export const CompactFilterBar: React.FC<Props> = ({
  bootstrap,
  totalAssetsCount,
  favCount,
  favOnly,
  quickLens,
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
  onSetFavOnly,
  onResetQuickLens,
  onSetCategory,
  onSetCollectionFilter,
  onToggleUsage,
  onToggleStyle,
  onToggleGenre,
  onSetSourceFilter,
  onOpenManageCollections,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const facetCount =
    usageFilters.length + styleFilters.length + genreFilters.length + (sourceFilter ? 1 : 0);

  return (
    <div className="compact-filters">
      <div className="pill-scroll">
        <button
          type="button"
          className={`tag-chip ${category === 'all' && !collectionFilter && !favOnly && quickLens === 'all' ? 'active' : ''}`}
          onClick={() => {
            onSetCategory('all');
            onSetCollectionFilter('');
            onSetFavOnly(false);
            onResetQuickLens();
          }}
        >
          全部 ({totalAssetsCount})
        </button>
        <button
          type="button"
          className={`tag-chip ${favOnly ? 'active' : ''}`}
          onClick={() => onSetFavOnly((v) => !v)}
        >
          <Star size={11} fill={favOnly ? 'currentColor' : 'none'} /> 收藏 ({favCount})
        </button>
        {allCollections.map((col) => (
          <button
            key={`col-${col}`}
            type="button"
            className={`tag-chip ${collectionFilter === col ? 'active' : ''}`}
            onClick={() => onSetCollectionFilter((prev) => (prev === col ? '' : col))}
          >
            <FolderKanban size={10.5} /> {col} ({bootstrap?.collectionCounts?.[col] || 0})
          </button>
        ))}
        <button
          type="button"
          className="tag-chip tag-chip-muted"
          onClick={() =>
            onOpenManageCollections(
              collectionFilter && collectionFilter !== '__uncollected__' ? collectionFilter : undefined,
            )
          }
          title="新建、重命名、删除合集并管理合集内素材"
        >
          <Pencil size={10.5} /> 管理合集
        </button>
        {CATEGORIES.filter((c) => (bootstrap?.categoryCounts?.[c.id] || 0) > 0 || category === c.id).map((c) => (
          <button
            key={c.id}
            type="button"
            className={`tag-chip ${category === c.id ? 'active' : ''}`}
            onClick={() => onSetCategory((prev) => (prev === c.id ? 'all' : c.id))}
          >
            {c.shortLabel} ({bootstrap?.categoryCounts?.[c.id] || 0})
          </button>
        ))}
        <button
          type="button"
          className={`tag-chip ${drawerOpen || facetCount > 0 ? 'active' : ''}`}
          onClick={() => setDrawerOpen((v) => !v)}
        >
          <Filter size={11} /> 筛选{facetCount > 0 ? ` (${facetCount})` : ''}
        </button>
      </div>

      {drawerOpen && (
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
                    onClick={() => onToggleUsage(t)}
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
                    onClick={() => onToggleStyle(t)}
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
                    onClick={() => onToggleGenre(t)}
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
                    onClick={() => onSetSourceFilter((prev) => (prev === t ? '' : t))}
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
  );
};
