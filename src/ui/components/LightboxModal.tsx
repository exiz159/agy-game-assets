import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, FolderOpen, X } from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { getSemanticFileLabel } from '../../shared/semanticLabels.js';
import { FILE_ROLE_SHORT_LABELS, getCategoryLabel, isPrimaryStageRole } from '../../shared/taxonomy.js';
import type { AssetItem, SpriteConfig, VaultBootstrap } from '../../shared/types.js';
import { formatBytes } from '../bridge.js';
import { MediaAndVfxViewer } from './MediaAndVfxViewer.js';
import { Model3DViewer } from './Model3DViewer.js';
import {
  partitionAssetFilesSemantically,
  resolveViewForRelPath,
  SemanticStageNav,
  type SemanticViewId,
} from './SemanticStageNav.js';
import { SpriteViewer } from './SpriteViewer.js';

interface Props {
  app: App;
  asset: AssetItem;
  initialRelPath?: string;
  previewBaseUrl: string;
  onClose: () => void;
  onUpdate: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onSaveFileSprite: (assetId: string, relPath: string, sprite: SpriteConfig) => void;
  onGenerateBlendPreview: (assetId: string, blendRelPath: string) => Promise<void>;
  onOpenLocal: (
    mode: 'folder' | 'default' | 'blender' | 'godot' | 'source_project',
    assetId: string,
    relPath?: string,
  ) => void;
  onBootstrapUpdated: (bootstrap: VaultBootstrap, selectAssetId?: string) => void;
  onToast: (msg: string) => void;
}

export const LightboxModal: React.FC<Props> = ({
  app,
  asset,
  initialRelPath,
  previewBaseUrl,
  onClose,
  onUpdate,
  onSaveFileSprite,
  onGenerateBlendPreview,
  onOpenLocal,
  onBootstrapUpdated,
  onToast,
}) => {
  const partition = useMemo(() => partitionAssetFilesSemantically(asset), [asset]);

  const initRel = initialRelPath || partition.workbenchDefaultFile?.relPath || asset.files[0]?.relPath || '';
  const [activeRelPath, setActiveRelPath] = useState(initRel);
  const [activeView, setActiveView] = useState<SemanticViewId>(() =>
    resolveViewForRelPath(partition, initRel),
  );

  useEffect(() => {
    const nextRel = initialRelPath || partition.workbenchDefaultFile?.relPath || asset.files[0]?.relPath || '';
    setActiveRelPath(nextRel);
    setActiveView(resolveViewForRelPath(partition, nextRel));
  }, [asset.id, initialRelPath]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const activeFile = asset.files.find((f) => f.relPath === activeRelPath) || asset.files[0];
  const primaryStageFiles = asset.files.filter((f) => isPrimaryStageRole(f.role));
  const extraImages = primaryStageFiles
    .filter((f) => f.kind === 'image' && f.ext !== '.gif')
    .map((f) => f.relPath);
  const activeSpriteCfg =
    (activeFile && asset.spriteMap?.[activeFile.relPath]) || {
      ...asset.sprite,
      enabled: false,
    };

  const workbenchModels =
    activeView === 'workbench' ? partition.workbenchSiblings.filter((f) => f.kind === 'model3d') : [];
  const workbenchDeliverableImgs =
    activeView === 'workbench' ? partition.workbenchSiblings.filter((f) => f.kind === 'image') : [];
  const workbenchAudios =
    activeView === 'workbench' ? partition.workbenchSiblings.filter((f) => f.kind === 'audio') : [];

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
                {getSemanticFileLabel(activeFile, asset.slug, asset.fileLabels)} ({activeFile.name}) [
                {FILE_ROLE_SHORT_LABELS[activeFile.role]}]
                {activeFile.width && activeFile.height ? ` · ${activeFile.width}×${activeFile.height}` : ''} ·{' '}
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
          <SemanticStageNav
            asset={asset}
            partition={partition}
            activeView={activeView}
            activeRelPath={activeFile?.relPath || ''}
            onSelectView={(view, rel) => {
              setActiveView(view);
              if (rel) setActiveRelPath(rel);
            }}
            onSelectRelPath={setActiveRelPath}
          />

          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            {activeFile && activeFile.kind === 'model3d' ? (
              <Model3DViewer
                app={app}
                asset={asset}
                assetId={asset.id}
                relPath={activeFile.relPath}
                ext={activeFile.ext}
                siblingModels={workbenchModels}
                onSelectModel={setActiveRelPath}
                fullscreen
                onBootstrapUpdated={onBootstrapUpdated}
                onToast={onToast}
              />
            ) : activeFile && activeFile.kind === 'image' ? (
              <SpriteViewer
                app={app}
                asset={asset}
                assetId={asset.id}
                relPath={activeFile.relPath}
                isPixelCategory={asset.category === 'pixel'}
                sprite={activeSpriteCfg}
                extraImageFiles={extraImages}
                siblingDeliverables={workbenchDeliverableImgs}
                onSelectRelPath={setActiveRelPath}
                fullscreen
                onSaveSprite={(rel, s) => onSaveFileSprite(asset.id, rel, s)}
                onUpdateSpecAnchors={(anchors) =>
                  void onUpdate(asset.id, { spec: { ...(asset.spec || {}), anchors } })
                }
                onBootstrapUpdated={onBootstrapUpdated}
                onToast={onToast}
              />
            ) : activeFile ? (
              <MediaAndVfxViewer
                app={app}
                asset={asset}
                activeFile={activeFile}
                previewBaseUrl={previewBaseUrl}
                siblingAudios={workbenchAudios}
                onSelectRelPath={setActiveRelPath}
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
