import React, { useEffect, useState } from 'react';
import {
  Box,
  Check,
  Code2,
  Film,
  FolderKanban,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Music,
  Plus,
  Sparkles,
  Star,
} from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { getCategoryShortLabel } from '../../shared/taxonomy.js';
import type { AssetCategory, AssetItem } from '../../shared/types.js';
import { buildPreviewHttpUrl, callAppTool } from '../bridge.js';

const thumbCache = new Map<string, string>();

interface Props {
  app: App;
  asset: AssetItem;
  previewBaseUrl: string;
  selected: boolean;
  refPicked: boolean;
  onSelect: () => void;
  onOpenLightbox: () => void;
  onToggleRef: (e: React.MouseEvent) => void;
}

function renderCategoryIcon(cat: AssetCategory) {
  switch (cat) {
    case 'pixel':
      return <Film size={24} />;
    case 'image2d':
      return <ImageIcon size={24} />;
    case 'live2d':
      return <Layers size={24} />;
    case 'model3d':
      return <Box size={24} />;
    case 'vfx':
      return <Sparkles size={24} />;
    case 'audio':
      return <Music size={24} />;
    default:
      return <Code2 size={24} />;
  }
}

export const AssetCard: React.FC<Props> = ({
  app,
  asset,
  previewBaseUrl,
  selected,
  refPicked,
  onSelect,
  onOpenLightbox,
  onToggleRef,
}) => {
  const [thumbSrc, setThumbSrc] = useState<string>('');
  const previewFileObj = asset.files.find((f) => f.relPath === asset.previewFile);
  const isPreviewImage = previewFileObj?.kind === 'image';
  const isPreviewVideo = previewFileObj?.kind === 'video';

  useEffect(() => {
    let cancelled = false;
    if (!asset.previewFile || (!isPreviewImage && !isPreviewVideo)) {
      setThumbSrc('');
      return;
    }

    const cacheKey = `${asset.id}::${asset.previewFile}::${asset.updatedAt}`;
    if (thumbCache.has(cacheKey)) {
      setThumbSrc(thumbCache.get(cacheKey) || '');
      return;
    }

    if (previewBaseUrl) {
      const url = buildPreviewHttpUrl(previewBaseUrl, asset.id, asset.previewFile);
      thumbCache.set(cacheKey, url);
      setThumbSrc(url);
      return;
    }

    if (isPreviewImage && previewFileObj && previewFileObj.size <= 4 * 1024 * 1024) {
      void (async () => {
        try {
          const res = await callAppTool<{ mimeType: string; base64?: string }>(app, 'app_read_file_data', {
            assetId: asset.id,
            relPath: asset.previewFile,
          });
          if (!cancelled && res.base64) {
            const dataUrl = `data:${res.mimeType};base64,${res.base64}`;
            thumbCache.set(cacheKey, dataUrl);
            setThumbSrc(dataUrl);
          }
        } catch {
          // ignore
        }
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [app, asset.id, asset.previewFile, asset.updatedAt, previewBaseUrl, isPreviewImage, isPreviewVideo, previewFileObj]);

  const previewPixelated =
    asset.category === 'pixel' || Boolean(asset.spriteMap?.[asset.previewFile]?.pixelated && asset.category === 'vfx');
  const tagsToShow = [...asset.usageTags, ...asset.styleTags].slice(0, 2);

  return (
    <div
      className={`asset-card ${selected ? 'selected' : ''}`}
      onClick={onSelect}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onOpenLightbox();
      }}
    >
      <div className="asset-thumb-stage">
        {thumbSrc && isPreviewImage ? (
          <img
            src={thumbSrc}
            alt={asset.name}
            loading="lazy"
            className={`asset-thumb-img ${previewPixelated ? 'pixelated' : ''}`}
          />
        ) : thumbSrc && isPreviewVideo ? (
          <video
            src={thumbSrc}
            muted
            loop
            autoPlay
            playsInline
            className="asset-thumb-img"
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <div className="asset-thumb-placeholder">
            {renderCategoryIcon(asset.category)}
            <span>
              {asset.preview3dFile
                ? '3D 可旋转'
                : asset.files.some((f) => f.kind === 'blend')
                  ? 'Blender 文件'
                  : asset.files.some((f) => f.kind === 'html')
                    ? '互动特效'
                    : getCategoryShortLabel(asset.category)}
            </span>
          </div>
        )}

        <span className="card-badge-cat">{getCategoryShortLabel(asset.category)}</span>

        <button
          type="button"
          className={`card-ref-toggle ${refPicked ? 'picked' : ''}`}
          onClick={onToggleRef}
          title={refPicked ? '取消选中' : '加入多选（批量整理 / AI 参考）'}
        >
          {refPicked ? <Check size={13} /> : <Plus size={13} />}
        </button>

        <button
          type="button"
          className="card-preview-btn"
          onClick={(e) => {
            e.stopPropagation();
            onOpenLightbox();
          }}
          title="放大全屏预览"
        >
          <Maximize2 size={11} /> 放大看
        </button>

        {asset.favorite && <Star size={14} fill="currentColor" className="card-fav-dot" />}
      </div>

      <div className="asset-card-meta">
        <div className="asset-card-name" title={asset.name}>
          {asset.name}
        </div>
        <div className="asset-card-tags">
          {asset.collections?.[0] && (
            <span className="mini-tag mini-tag-collection" title={`合集：${asset.collections.join(' / ')}`}>
              <FolderKanban size={9.5} />
              {asset.collections[0]}
            </span>
          )}
          {tagsToShow.map((t) => (
            <span key={t} className="mini-tag">
              {t}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};
