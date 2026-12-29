import React, { useEffect, useRef, useState } from 'react';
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
export const ASSET_DRAG_MIME = 'application/x-game-asset-ids';

interface Props {
  app: App;
  asset: AssetItem;
  previewBaseUrl: string;
  selected: boolean;
  refPicked: boolean;
  dragAssetIds: string[];
  sourceCollection?: string;
  onSelect: () => void;
  onOpenLightbox: () => void;
  onToggleRef: (e: React.MouseEvent) => void;
  onOpenCollectionMenu: (anchor: { x: number; y: number }, sourceCollection?: string) => void;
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
  dragAssetIds,
  sourceCollection,
  onSelect,
  onOpenLightbox,
  onToggleRef,
  onOpenCollectionMenu,
}) => {
  const [thumbSrc, setThumbSrc] = useState<string>('');
  const [isDraggingCard, setIsDraggingCard] = useState(false);
  const sheetCanvasRef = useRef<HTMLCanvasElement>(null);

  const previewFileObj = asset.files.find((f) => f.relPath === asset.previewFile);
  const isPreviewImage = previewFileObj?.kind === 'image';
  const isPreviewVideo = previewFileObj?.kind === 'video';
  const previewSpriteCfg = asset.previewFile ? asset.spriteMap?.[asset.previewFile] : undefined;
  const shouldCropFirstFrame = Boolean(
    isPreviewImage &&
      previewFileObj?.ext !== '.gif' &&
      previewSpriteCfg?.enabled &&
      (previewSpriteCfg.cols > 1 || previewSpriteCfg.rows > 1),
  );

  const loadBase64Fallback = async (cancelledRef?: { current: boolean }) => {
    if (!asset.previewFile || !previewFileObj || previewFileObj.size > 6 * 1024 * 1024) return;
    try {
      const res = await callAppTool<{ mimeType: string; base64?: string }>(app, 'app_read_file_data', {
        assetId: asset.id,
        relPath: asset.previewFile,
      });
      if (cancelledRef?.current || !res.base64) return;
      const dataUrl = `data:${res.mimeType};base64,${res.base64}`;
      const cacheKey = `${asset.id}::${asset.previewFile}::${asset.updatedAt}::b64`;
      thumbCache.set(cacheKey, dataUrl);
      setThumbSrc(dataUrl);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const cancelledRef = { current: false };
    if (!asset.previewFile || (!isPreviewImage && !isPreviewVideo)) {
      setThumbSrc('');
      return;
    }

    const b64Key = `${asset.id}::${asset.previewFile}::${asset.updatedAt}::b64`;
    if (thumbCache.has(b64Key)) {
      setThumbSrc(thumbCache.get(b64Key) || '');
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

    if (isPreviewImage) {
      void loadBase64Fallback(cancelledRef);
    }

    return () => {
      cancelledRef.current = true;
    };
  }, [app, asset.id, asset.previewFile, asset.updatedAt, previewBaseUrl, isPreviewImage, isPreviewVideo, previewFileObj]);

  const previewPixelated =
    asset.category === 'pixel' ||
    Boolean(previewSpriteCfg?.pixelated && asset.category === 'vfx') ||
    Boolean(previewFileObj?.width && previewFileObj?.height && Math.max(previewFileObj.width, previewFileObj.height) <= 128);

  const isSmallImage = Boolean(
    previewFileObj?.width && previewFileObj?.height && Math.max(previewFileObj.width, previewFileObj.height) <= 256,
  );

  // If the preview image itself is a raw horizontal/grid spritesheet (no dedicated cover PNG),
  // render Frame 0 crisply on a canvas so it looks huge and recognizable instead of a thin sliver!
  useEffect(() => {
    if (!shouldCropFirstFrame || !thumbSrc || !previewSpriteCfg) return;
    const canvas = sheetCanvasRef.current;
    if (!canvas) return;
    let cancelled = false;

    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => {
      if (cancelled) return;
      const ctx = canvas.getContext('2d');
      if (!ctx || !im.naturalWidth || !im.naturalHeight) return;
      const fw = im.naturalWidth / Math.max(1, previewSpriteCfg.cols);
      const fh = im.naturalHeight / Math.max(1, previewSpriteCfg.rows);
      const targetW = 240;
      const targetH = 180;
      canvas.width = targetW;
      canvas.height = targetH;
      ctx.clearRect(0, 0, targetW, targetH);
      ctx.imageSmoothingEnabled = !previewPixelated;
      const rawScale = Math.min((targetW * 0.88) / fw, (targetH * 0.88) / fh);
      const scale = previewPixelated && rawScale >= 1 ? Math.floor(rawScale) : rawScale;
      const dw = Math.round(fw * scale);
      const dh = Math.round(fh * scale);
      ctx.drawImage(im, 0, 0, fw, fh, Math.round((targetW - dw) / 2), Math.round((targetH - dh) / 2), dw, dh);
    };
    im.onerror = () => {
      if (!cancelled && !thumbSrc.startsWith('data:')) {
        void loadBase64Fallback({ current: false });
      }
    };
    im.src = thumbSrc;

    return () => {
      cancelled = true;
    };
  }, [shouldCropFirstFrame, thumbSrc, previewSpriteCfg?.cols, previewSpriteCfg?.rows, previewPixelated]);

  const tagsToShow = [...asset.usageTags, ...asset.styleTags].slice(0, 2);

  const handleDragStart = (e: React.DragEvent) => {
    setIsDraggingCard(true);
    const ids = dragAssetIds.includes(asset.id) ? dragAssetIds : [asset.id];
    const payload = JSON.stringify({ ids, sourceCollection: sourceCollection || '' });
    e.dataTransfer.setData(ASSET_DRAG_MIME, payload);
    e.dataTransfer.effectAllowed = 'copyMove';
  };

  return (
    <div
      className={`asset-card ${selected ? 'selected' : ''} ${isDraggingCard ? 'dragging-card' : ''}`}
      draggable
      onDragStart={handleDragStart}
      onDragEnd={() => setIsDraggingCard(false)}
      onClick={onSelect}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpenCollectionMenu({ x: e.clientX, y: e.clientY }, sourceCollection);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onOpenLightbox();
      }}
    >
      <div className="asset-thumb-stage">
        {thumbSrc && isPreviewImage && shouldCropFirstFrame ? (
          <canvas
            ref={sheetCanvasRef}
            className={`asset-thumb-canvas ${previewPixelated ? 'pixelated' : ''}`}
          />
        ) : thumbSrc && isPreviewImage ? (
          <img
            src={thumbSrc}
            alt={asset.name}
            loading="lazy"
            draggable={false}
            onError={() => {
              if (!thumbSrc.startsWith('data:')) void loadBase64Fallback();
            }}
            className={`asset-thumb-img ${previewPixelated ? 'pixelated' : ''} ${previewPixelated || isSmallImage ? 'thumb-upscale' : ''}`}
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
          title={refPicked ? '取消选中' : '加入多选（批量移动合集 / AI 参考）'}
        >
          {refPicked ? <Check size={13} /> : <Plus size={13} />}
        </button>

        <div className="card-hover-actions">
          <button
            type="button"
            className="card-preview-btn"
            onClick={(e) => {
              e.stopPropagation();
              onOpenLightbox();
            }}
            title="放大全屏预览"
          >
            <Maximize2 size={11} /> 放大
          </button>
          <button
            type="button"
            className="card-preview-btn"
            onClick={(e) => {
              e.stopPropagation();
              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
              onOpenCollectionMenu({ x: rect.left, y: rect.bottom + 6 }, sourceCollection);
            }}
            title="加入、移动或移出合集（也可右键卡片或直接拖拽到左侧合集）"
          >
            <FolderKanban size={11} /> 合集
          </button>
        </div>

        {asset.favorite && <Star size={14} fill="currentColor" className="card-fav-dot" />}
      </div>

      <div className="asset-card-meta">
        <div className="asset-card-name" title={asset.name}>
          {asset.name}
        </div>
        <div className="asset-card-tags">
          {asset.collections?.[0] && (
            <span
              className="mini-tag mini-tag-collection"
              title={`合集：${asset.collections.join(' / ')}（点击管理合集归属）`}
              onClick={(e) => {
                e.stopPropagation();
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                onOpenCollectionMenu({ x: rect.left, y: rect.bottom + 6 }, sourceCollection || asset.collections[0]);
              }}
              style={{ cursor: 'pointer' }}
            >
              <FolderKanban size={9.5} />
              {asset.collections[0]}
              {asset.collections.length > 1 ? ` +${asset.collections.length - 1}` : ''}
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
