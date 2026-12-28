import React, { useEffect, useState } from 'react';
import { ExternalLink, File as FileIcon, FolderOpen, X } from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { getCategoryLabel } from '../../shared/taxonomy.js';
import type { AssetItem, SpriteConfig } from '../../shared/types.js';
import { formatBytes } from '../bridge.js';
import { MediaAndVfxViewer } from './MediaAndVfxViewer.js';
import { Model3DViewer } from './Model3DViewer.js';
import { SpriteViewer } from './SpriteViewer.js';

interface Props {
  app: App;
  asset: AssetItem;
  initialRelPath?: string;
  previewBaseUrl: string;
  onClose: () => void;
  onSaveSprite: (assetId: string, sprite: SpriteConfig) => void;
  onGenerateBlendPreview: (assetId: string, blendRelPath: string) => Promise<void>;
  onOpenLocal: (mode: 'folder' | 'default' | 'blender' | 'godot', assetId: string, relPath?: string) => void;
  onToast: (msg: string) => void;
}

export const LightboxModal: React.FC<Props> = ({
  app,
  asset,
  initialRelPath,
  previewBaseUrl,
  onClose,
  onSaveSprite,
  onGenerateBlendPreview,
  onOpenLocal,
  onToast,
}) => {
  const [activeRelPath, setActiveRelPath] = useState(
    initialRelPath || asset.preview3dFile || asset.primaryFile || asset.files[0]?.relPath || '',
  );

  useEffect(() => {
    setActiveRelPath(initialRelPath || asset.preview3dFile || asset.primaryFile || asset.files[0]?.relPath || '');
  }, [asset.id, initialRelPath]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const activeFile = asset.files.find((f) => f.relPath === activeRelPath) || asset.files[0];
  const extraImages = asset.files.filter((f) => f.kind === 'image' && f.ext !== '.gif').map((f) => f.relPath);

  return (
    <div className="lightbox-backdrop" onClick={onClose}>
      <div className="lightbox-shell" onClick={(e) => e.stopPropagation()}>
        <div className="lightbox-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <span style={{ fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {asset.name}
            </span>
            <span className="mini-tag">{getCategoryLabel(asset.category)}</span>
            {activeFile && (
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                {activeFile.name} · {formatBytes(activeFile.size)}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            {activeFile && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onOpenLocal('default', asset.id, activeFile.relPath)}
              >
                <ExternalLink size={12} /> 外部打开
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onOpenLocal('folder', asset.id, activeFile?.relPath)}
            >
              <FolderOpen size={12} /> 所在目录
            </button>
            <button type="button" className="btn btn-icon btn-sm" onClick={onClose} title="关闭放大预览 (Esc)">
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="lightbox-body">
          {asset.files.length > 1 && (
            <div className="pill-scroll" style={{ flexShrink: 0 }}>
              {asset.files.map((f) => (
                <button
                  key={f.relPath}
                  type="button"
                  className={`tag-chip ${activeFile?.relPath === f.relPath ? 'active' : ''}`}
                  onClick={() => setActiveRelPath(f.relPath)}
                >
                  <FileIcon size={11} />
                  {f.name}
                </button>
              ))}
            </div>
          )}

          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            {activeFile && activeFile.kind === 'model3d' ? (
              <Model3DViewer
                app={app}
                assetId={asset.id}
                relPath={activeFile.relPath}
                ext={activeFile.ext}
                fullscreen
              />
            ) : activeFile && activeFile.kind === 'image' ? (
              <SpriteViewer
                app={app}
                assetId={asset.id}
                relPath={activeFile.relPath}
                isPixelCategory={asset.category === 'pixel'}
                sprite={asset.sprite}
                extraImageFiles={extraImages}
                fullscreen
                onSaveSprite={(s) => onSaveSprite(asset.id, s)}
              />
            ) : activeFile ? (
              <MediaAndVfxViewer
                app={app}
                asset={asset}
                activeFile={activeFile}
                previewBaseUrl={previewBaseUrl}
                fullscreen
                onGenerateBlendPreview={async (blendRel) => {
                  await onGenerateBlendPreview(asset.id, blendRel);
                }}
                onOpenLocal={(mode, rel) => onOpenLocal(mode, asset.id, rel)}
                onToast={onToast}
              />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};
