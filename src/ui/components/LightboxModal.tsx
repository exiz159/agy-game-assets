import React, { useEffect, useState } from 'react';
import { Code2, ExternalLink, File as FileIcon, FolderOpen, Layers, X } from 'lucide-react';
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
  onSaveFileSprite: (assetId: string, relPath: string, sprite: SpriteConfig) => void;
  onGenerateBlendPreview: (assetId: string, blendRelPath: string) => Promise<void>;
  onOpenLocal: (
    mode: 'folder' | 'default' | 'blender' | 'godot' | 'source_project',
    assetId: string,
    relPath?: string,
  ) => void;
  onToast: (msg: string) => void;
}

export const LightboxModal: React.FC<Props> = ({
  app,
  asset,
  initialRelPath,
  previewBaseUrl,
  onClose,
  onSaveFileSprite,
  onGenerateBlendPreview,
  onOpenLocal,
  onToast,
}) => {
  const [activeRelPath, setActiveRelPath] = useState(
    initialRelPath || asset.preview3dFile || asset.primaryFile || asset.files[0]?.relPath || '',
  );
  const [showInternalFiles, setShowInternalFiles] = useState(false);

  useEffect(() => {
    const nextRel = initialRelPath || asset.preview3dFile || asset.primaryFile || asset.files[0]?.relPath || '';
    setActiveRelPath(nextRel);
    const f = asset.files.find((x) => x.relPath === nextRel);
    setShowInternalFiles(Boolean(f && f.role !== 'showcase'));
  }, [asset.id, initialRelPath]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const activeFile = asset.files.find((f) => f.relPath === activeRelPath) || asset.files[0];
  const showcaseFiles = asset.files.filter((f) => f.role === 'showcase');
  const internalFiles = asset.files.filter((f) => f.role !== 'showcase');
  const visiblePrimaryTabs = showcaseFiles.length > 0 ? showcaseFiles : asset.files;
  const extraImages = showcaseFiles
    .filter((f) => f.kind === 'image' && f.ext !== '.gif')
    .map((f) => f.relPath);
  const activeSpriteCfg =
    (activeFile && asset.spriteMap?.[activeFile.relPath]) || {
      ...asset.sprite,
      enabled: false,
    };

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
                {activeFile.name}
                {activeFile.width && activeFile.height ? ` (${activeFile.width}×${activeFile.height})` : ''} ·{' '}
                {formatBytes(activeFile.size)}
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
          {(visiblePrimaryTabs.length > 1 || internalFiles.length > 0) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0 }}>
              <div className="pill-scroll">
                {visiblePrimaryTabs.map((f) => (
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
                {internalFiles.length > 0 && (
                  <button
                    type="button"
                    className={`tag-chip tag-chip-muted ${showInternalFiles ? 'active' : ''}`}
                    onClick={() => setShowInternalFiles((v) => !v)}
                  >
                    <Layers size={11} />
                    组件/源码 ({internalFiles.length})
                  </button>
                )}
              </div>
              {showInternalFiles && internalFiles.length > 0 && (
                <div className="pill-scroll internal-file-strip">
                  {internalFiles.map((f) => (
                    <button
                      key={f.relPath}
                      type="button"
                      className={`tag-chip ${activeFile?.relPath === f.relPath ? 'active' : ''}`}
                      onClick={() => setActiveRelPath(f.relPath)}
                    >
                      {f.role === 'source' ? <Code2 size={11} /> : <Layers size={11} />}
                      {f.name}
                    </button>
                  ))}
                </div>
              )}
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
                sprite={activeSpriteCfg}
                extraImageFiles={extraImages}
                fullscreen
                onSaveSprite={(rel, s) => onSaveFileSprite(asset.id, rel, s)}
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
