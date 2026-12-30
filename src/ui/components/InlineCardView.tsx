import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, FolderOpen, Layers, Sparkles } from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { getCategoryLabel } from '../../shared/taxonomy.js';
import type { AssetItem } from '../../shared/types.js';
import { buildPreviewHttpUrl, callAppTool } from '../bridge.js';
import { drawFirstSpriteFrameToCanvas } from '../utils/thumbCache.js';

interface Props {
  app: App;
  title: string;
  subtitle?: string;
  assets: AssetItem[];
  previewBaseUrl: string;
  canCallTools?: boolean;
}

const InlineAssetThumb: React.FC<{
  app: App;
  asset: AssetItem;
  previewBaseUrl: string;
}> = ({ app, asset, previewBaseUrl }) => {
  const [src, setSrc] = useState<string>(() =>
    asset.previewFile && previewBaseUrl
      ? buildPreviewHttpUrl(previewBaseUrl, asset.id, asset.previewFile, asset.updatedAt)
      : '',
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const previewObj = asset.files.find((f) => f.relPath === asset.previewFile);
  const isImg = previewObj?.kind === 'image';
  const isVideo = previewObj?.kind === 'video';
  const spriteCfg = asset.previewFile ? asset.spriteMap?.[asset.previewFile] : undefined;
  const shouldCropFirstFrame = Boolean(
    isImg && previewObj?.ext !== '.gif' && spriteCfg?.enabled && (spriteCfg.cols > 1 || spriteCfg.rows > 1),
  );
  const isPixel =
    asset.category === 'pixel' ||
    Boolean(spriteCfg?.pixelated && asset.category === 'vfx') ||
    Boolean(previewObj?.width && previewObj?.height && Math.max(previewObj.width, previewObj.height) <= 128);
  const isSmall = Boolean(
    previewObj?.width && previewObj?.height && Math.max(previewObj.width, previewObj.height) <= 256,
  );

  const loadFallback = async () => {
    if (!asset.previewFile || src.startsWith('data:')) return;
    try {
      const res = await callAppTool<{ mimeType: string; base64?: string }>(app, 'app_read_file_data', {
        assetId: asset.id,
        relPath: asset.previewFile,
      });
      if (res.base64) {
        setSrc(`data:${res.mimeType};base64,${res.base64}`);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (asset.previewFile && previewBaseUrl) {
      setSrc(buildPreviewHttpUrl(previewBaseUrl, asset.id, asset.previewFile, asset.updatedAt));
    } else if (asset.previewFile && isImg) {
      void loadFallback();
    }
  }, [asset.id, asset.previewFile, asset.updatedAt, previewBaseUrl]);

  useEffect(() => {
    if (!shouldCropFirstFrame || !src || !spriteCfg) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => {
      if (!cancelled) {
        drawFirstSpriteFrameToCanvas(canvas, im, spriteCfg.cols, spriteCfg.rows, isPixel, 260, 162);
      }
    };
    im.onerror = () => {
      if (!cancelled && !src.startsWith('data:')) {
        void loadFallback();
      }
    };
    im.src = src;
    return () => {
      cancelled = true;
    };
  }, [shouldCropFirstFrame, src, spriteCfg?.cols, spriteCfg?.rows, isPixel]);

  if (src && isImg && shouldCropFirstFrame) {
    return <canvas ref={canvasRef} className={`asset-thumb-canvas ${isPixel ? 'pixelated' : ''}`} />;
  }
  if (src && isImg) {
    return (
      <img
        src={src}
        alt={asset.name}
        onError={() => void loadFallback()}
        className={`asset-thumb-img ${isPixel ? 'pixelated' : ''} ${isPixel || isSmall ? 'thumb-upscale' : ''}`}
      />
    );
  }
  if (src && isVideo) {
    return (
      <video
        src={src}
        muted
        loop
        autoPlay
        playsInline
        className="asset-thumb-img"
        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
      />
    );
  }
  return (
    <div className="asset-thumb-placeholder">
      <Sparkles size={20} />
      <span>{getCategoryLabel(asset.category)}</span>
    </div>
  );
};

export const InlineCardView: React.FC<Props> = ({
  app,
  title,
  subtitle,
  assets,
  previewBaseUrl,
  canCallTools = true,
}) => {
  const openInVault = (assetId: string) => {
    void callAppTool(app, 'open_vault', { asset_id: assetId }).catch(() => {
      void callAppTool(app, 'app_open_local', { assetId, mode: 'folder' });
    });
  };

  const openFolder = (assetId: string) => {
    void callAppTool(app, 'app_open_local', { assetId, mode: 'folder' });
  };

  return (
    <div className="inline-card-root">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div className="brand-orb" style={{ width: 24, height: 24, borderRadius: 7 }}>
            <Layers size={13} />
          </div>
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>{title}</div>
            {subtitle && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{subtitle}</div>}
          </div>
        </div>
      </div>

      {assets.length === 0 ? (
        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>暂无可展示的素材。</div>
      ) : (
        <div className="inline-card-grid">
          {assets.map((a) => (
            <div
              key={a.id}
              className="asset-card"
              onClick={() => canCallTools && openInVault(a.id)}
              title={canCallTools ? '点击在右侧游戏素材库中打开并预览' : a.name}
            >
              <div className="asset-thumb-stage" style={{ aspectRatio: '16 / 10' }}>
                <InlineAssetThumb app={app} asset={a} previewBaseUrl={previewBaseUrl} />
              </div>
              <div className="asset-card-meta">
                <div className="asset-card-name" title={a.name}>
                  {a.name}
                </div>
                <div className="asset-card-tags">
                  <span className="mini-tag">{getCategoryLabel(a.category)}</span>
                  {a.collections?.[0] && (
                    <span className="mini-tag mini-tag-collection">{a.collections[0]}</span>
                  )}
                  {a.styleTags.slice(0, 1).map((s) => (
                    <span key={s} className="mini-tag">
                      {s}
                    </span>
                  ))}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 5, paddingTop: 4 }}>
                  {canCallTools && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        openInVault(a.id);
                      }}
                    >
                      <ExternalLink size={11} /> 库内预览
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      openFolder(a.id);
                    }}
                  >
                    <FolderOpen size={11} /> 目录
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
