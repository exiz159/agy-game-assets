import React, { useState } from 'react';
import { FolderOpen, Layers, Sparkles } from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { getCategoryLabel } from '../../shared/taxonomy.js';
import type { AssetItem } from '../../shared/types.js';
import { buildPreviewHttpUrl, callAppTool } from '../bridge.js';

interface Props {
  app: App;
  title: string;
  subtitle?: string;
  assets: AssetItem[];
  previewBaseUrl: string;
}

export const InlineCardView: React.FC<Props> = ({ app, title, subtitle, assets, previewBaseUrl }) => {
  const [fallbackSrcs, setFallbackSrcs] = useState<Record<string, string>>({});

  const openFolder = (assetId: string) => {
    void callAppTool(app, 'app_open_local', { assetId, mode: 'folder' });
  };

  const loadFallback = async (a: AssetItem) => {
    if (!a.previewFile || fallbackSrcs[a.id]) return;
    try {
      const res = await callAppTool<{ mimeType: string; base64?: string }>(app, 'app_read_file_data', {
        assetId: a.id,
        relPath: a.previewFile,
      });
      if (res.base64) {
        setFallbackSrcs((prev) => ({ ...prev, [a.id]: `data:${res.mimeType};base64,${res.base64}` }));
      }
    } catch {
      // ignore
    }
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
          {assets.map((a) => {
            const imgUrl =
              fallbackSrcs[a.id] ||
              (a.previewFile && previewBaseUrl ? buildPreviewHttpUrl(previewBaseUrl, a.id, a.previewFile) : '');
            const previewObj = a.files.find((f) => f.relPath === a.previewFile);
            const isImg = previewObj?.kind === 'image';
            const isPixel = a.category === 'pixel' || a.category === 'vfx';
            return (
              <div key={a.id} className="asset-card" style={{ cursor: 'default' }}>
                <div className="asset-thumb-stage" style={{ aspectRatio: '16 / 10' }}>
                  {imgUrl && isImg ? (
                    <img
                      src={imgUrl}
                      alt={a.name}
                      onError={() => void loadFallback(a)}
                      className={`asset-thumb-img ${isPixel ? 'pixelated thumb-upscale' : ''}`}
                    />
                  ) : (
                    <div className="asset-thumb-placeholder">
                      <Sparkles size={20} />
                      <span>{getCategoryLabel(a.category)}</span>
                    </div>
                  )}
                </div>
                <div className="asset-card-meta">
                  <div className="asset-card-name">{a.name}</div>
                  <div className="asset-card-tags">
                    <span className="mini-tag">{getCategoryLabel(a.category)}</span>
                    {a.styleTags.slice(0, 2).map((s) => (
                      <span key={s} className="mini-tag">
                        {s}
                      </span>
                    ))}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 4 }}>
                    <button type="button" className="btn btn-sm" onClick={() => openFolder(a.id)}>
                      <FolderOpen size={11} /> 打开目录
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
