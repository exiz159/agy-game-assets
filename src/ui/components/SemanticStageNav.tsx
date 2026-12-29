import React from 'react';
import {
  CheckCircle2,
  Code2,
  Compass,
  FolderTree,
  Images,
  Layers,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { getSemanticFileLabel } from '../../shared/semanticLabels.js';
import { FILE_ROLE_SHORT_LABELS } from '../../shared/taxonomy.js';
import type { AssetFileInfo, AssetHealthReport, AssetItem } from '../../shared/types.js';
import { formatBytes } from '../bridge.js';

export type SemanticViewId = 'workbench' | 'custom_html' | 'gallery' | 'internals';

export interface SemanticAssetPartition {
  /** The file rendered when `workbench` (★ 主调试台) is active */
  workbenchDefaultFile: AssetFileInfo | undefined;
  /** Sibling files switched inside the workbench itself (e.g. multiple .glb sub-models or deliverable sprite sheets / audio clips) */
  workbenchSiblings: AssetFileInfo[];
  /** Optional custom interactive HTML page when the workbench uses native 3D/Pixel viewer */
  customHtmlFile: AssetFileInfo | undefined;
  /** QA renders, contact strips, comparison sheets, upscaled covers, demo GIFs/videos */
  galleryFiles: AssetFileInfo[];
  /** Engine textures/masks/shaders/parts + authoring source .blend/.py/.aseprite */
  internalFiles: AssetFileInfo[];
}

/**
 * Partitions an asset's raw file list into clean semantic buckets so `★ 主调试台` is ALWAYS #1
 * and raw alphabetical English filenames never bury the primary preview.
 */
export function partitionAssetFilesSemantically(asset: AssetItem): SemanticAssetPartition {
  const files = asset.files;
  if (files.length === 0) {
    return {
      workbenchDefaultFile: undefined,
      workbenchSiblings: [],
      customHtmlFile: undefined,
      galleryFiles: [],
      internalFiles: [],
    };
  }

  const htmlFiles = files.filter((f) => f.kind === 'html');
  const modelFiles = files.filter((f) => f.kind === 'model3d');
  const deliverableImages = files.filter((f) => f.role === 'deliverable' && f.kind === 'image');
  const deliverableAudio = files.filter((f) => f.role === 'deliverable' && f.kind === 'audio');
  const primaryFileObj = files.find((f) => f.relPath === asset.primaryFile);

  let workbenchDefaultFile: AssetFileInfo | undefined;
  let workbenchSiblings: AssetFileInfo[] = [];
  let customHtmlFile: AssetFileInfo | undefined;

  // Live2D / VFX with custom WebGL/Canvas HTML -> HTML is the primary interactive engine
  const htmlIsPrimaryEngine =
    htmlFiles.length > 0 &&
    (asset.category === 'live2d' ||
      asset.category === 'vfx' ||
      (modelFiles.length === 0 && deliverableImages.length === 0 && deliverableAudio.length === 0));

  if (htmlIsPrimaryEngine) {
    workbenchDefaultFile =
      (primaryFileObj?.kind === 'html' ? primaryFileObj : undefined) || htmlFiles[0];
    workbenchSiblings = htmlFiles;
  } else if (modelFiles.length > 0) {
    // 3D asset: Unified 3D Workbench is #1 (preferring *_showcase*.glb via asset.preview3dFile), all .glbs become Zone-2 sub-models
    const preferred3d =
      files.find((f) => f.relPath === asset.preview3dFile && f.kind === 'model3d') ||
      modelFiles.find((f) => /(showcase|diorama|_preview)/i.test(f.name)) ||
      modelFiles[0];
    workbenchDefaultFile = preferred3d;
    // Put showcase model first in Zone-2 sub-model bar, followed by deliverable models
    workbenchSiblings = [...modelFiles].sort((a, b) => {
      const aShow = /(showcase|diorama|_preview)/i.test(a.name) ? 0 : 1;
      const bShow = /(showcase|diorama|_preview)/i.test(b.name) ? 0 : 1;
      if (aShow !== bShow) return aShow - bShow;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
    customHtmlFile = htmlFiles[0];
  } else if (deliverableImages.length > 0) {
    // Pixel / 2D / UI asset: Unified 2D/Pixel Workbench is #1, aggregating static base + all animation sheets!
    // Order: static base sprite first, then idle -> walk/run -> fire/attack -> recoil -> reload -> others
    const actionRank = (name: string, isSheet: boolean): number => {
      if (!isSheet) return 0;
      if (/idle|stand|breath/i.test(name)) return 1;
      if (/walk|run|move/i.test(name)) return 2;
      if (/fire|shoot|attack|slash/i.test(name)) return 3;
      if (/recoil|hit/i.test(name)) return 4;
      if (/reload|charge|morph/i.test(name)) return 5;
      return 6;
    };
    workbenchSiblings = [...deliverableImages].sort((a, b) => {
      const aSheet = Boolean(asset.spriteMap?.[a.relPath]?.enabled);
      const bSheet = Boolean(asset.spriteMap?.[b.relPath]?.enabled);
      const ra = actionRank(a.name, aSheet);
      const rb = actionRank(b.name, bSheet);
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
    // Default to first animated sheet if present (more alive!), or static base if single
    const firstAnimated = workbenchSiblings.find((f) => asset.spriteMap?.[f.relPath]?.enabled);
    workbenchDefaultFile =
      (primaryFileObj && workbenchSiblings.some((s) => s.relPath === primaryFileObj.relPath)
        ? primaryFileObj
        : undefined) ||
      firstAnimated ||
      workbenchSiblings[0];
    customHtmlFile = htmlFiles[0];
  } else if (deliverableAudio.length > 0) {
    workbenchSiblings = deliverableAudio;
    workbenchDefaultFile =
      (primaryFileObj?.kind === 'audio' ? primaryFileObj : undefined) || deliverableAudio[0];
    customHtmlFile = htmlFiles[0];
  } else {
    workbenchDefaultFile = primaryFileObj || files[0];
    workbenchSiblings = workbenchDefaultFile ? [workbenchDefaultFile] : [];
  }

  const workbenchSet = new Set<string>(workbenchSiblings.map((f) => f.relPath));
  if (workbenchDefaultFile) workbenchSet.add(workbenchDefaultFile.relPath);
  if (customHtmlFile) workbenchSet.add(customHtmlFile.relPath);

  const galleryFiles = files.filter(
    (f) =>
      !workbenchSet.has(f.relPath) &&
      f.role === 'preview' &&
      (f.kind === 'image' || f.kind === 'video'),
  );

  const gallerySet = new Set<string>(galleryFiles.map((f) => f.relPath));
  const internalFiles = files.filter(
    (f) => !workbenchSet.has(f.relPath) && !gallerySet.has(f.relPath),
  );

  return {
    workbenchDefaultFile,
    workbenchSiblings,
    customHtmlFile,
    galleryFiles,
    internalFiles,
  };
}

export function resolveViewForRelPath(
  partition: SemanticAssetPartition,
  relPath: string,
): SemanticViewId {
  if (partition.customHtmlFile?.relPath === relPath) return 'custom_html';
  if (partition.galleryFiles.some((f) => f.relPath === relPath)) return 'gallery';
  if (partition.internalFiles.some((f) => f.relPath === relPath)) return 'internals';
  return 'workbench';
}

interface NavProps {
  asset: AssetItem;
  partition: SemanticAssetPartition;
  activeView: SemanticViewId;
  activeRelPath: string;
  healthReport?: AssetHealthReport | null;
  repairOpen?: boolean;
  onSelectView: (view: SemanticViewId, targetRelPath?: string) => void;
  onSelectRelPath: (relPath: string) => void;
  onToggleRepair?: () => void;
}

export const SemanticStageNav: React.FC<NavProps> = ({
  asset,
  partition,
  activeView,
  activeRelPath,
  healthReport,
  repairOpen = false,
  onSelectView,
  onSelectRelPath,
  onToggleRepair,
}) => {
  const issueCount = healthReport?.issues.length || 0;
  const isCleanStandard = Boolean(healthReport && issueCount === 0 && healthReport.isStandardLayout);

  const showTopNav =
    Boolean(partition.customHtmlFile) ||
    partition.galleryFiles.length > 0 ||
    partition.internalFiles.length > 0 ||
    Boolean(onToggleRepair);

  if (!showTopNav) return null;

  return (
    <div className="semantic-nav-wrap">
      <div className="semantic-nav-bar">
        <div className="pill-scroll" style={{ flex: 1, minWidth: 0 }}>
          <button
            type="button"
            className={`semantic-tab ${activeView === 'workbench' ? 'active' : ''}`}
            onClick={() =>
              onSelectView('workbench', partition.workbenchDefaultFile?.relPath)
            }
            title="主交互预览与统一自适应调试台"
          >
            <Sparkles size={11.5} />
            <span>主调试台</span>
            {partition.workbenchSiblings.length > 1 && (
              <span className="chip-cnt">{partition.workbenchSiblings.length}</span>
            )}
          </button>

          {partition.customHtmlFile && (
            <button
              type="button"
              className={`semantic-tab ${activeView === 'custom_html' ? 'active' : ''}`}
              onClick={() => onSelectView('custom_html', partition.customHtmlFile!.relPath)}
              title={`打开附带的专属交互网页 (${partition.customHtmlFile.relPath})`}
            >
              <Compass size={11.5} />
              <span>定制交互页</span>
            </button>
          )}

          {partition.galleryFiles.length > 0 && (
            <button
              type="button"
              className={`semantic-tab ${activeView === 'gallery' ? 'active' : ''}`}
              onClick={() => onSelectView('gallery', partition.galleryFiles[0]?.relPath)}
              title="查看渲染三视图、动作质检帧条、对比验收图与宣传封面"
            >
              <Images size={11.5} />
              <span>质检图集</span>
              <span className="chip-cnt">{partition.galleryFiles.length}</span>
            </button>
          )}

          {partition.internalFiles.length > 0 && (
            <button
              type="button"
              className={`semantic-tab ${activeView === 'internals' ? 'active' : ''}`}
              onClick={() => onSelectView('internals', partition.internalFiles[0]?.relPath)}
              title="查看 PBR 贴图、遮罩、Shader 着色器、Blender 源工程与生成脚本"
            >
              <Layers size={11.5} />
              <span>组件与源码</span>
              <span className="chip-cnt">{partition.internalFiles.length}</span>
            </button>
          )}
        </div>

        {onToggleRepair && (
          <button
            type="button"
            className={`semantic-repair-btn ${repairOpen ? 'active' : ''} ${issueCount > 0 ? 'has-issues' : ''}`}
            onClick={onToggleRepair}
            title={
              issueCount > 0
                ? `检测到 ${issueCount} 项可优化目录结构或格式问题，点击一键整理/修复`
                : '标准资产包结构 · 点击可编辑文件中文别名、导出角色或校准格式'
            }
          >
            {issueCount > 0 ? (
              <>
                <Wrench size={11} />
                <span>整理/修复</span>
                <span className="repair-badge">{issueCount}</span>
              </>
            ) : isCleanStandard ? (
              <>
                <CheckCircle2 size={11} />
                <span>标准包</span>
              </>
            ) : (
              <>
                <FolderTree size={11} />
                <span>目录/格式</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Secondary Chinese File Strip ONLY when inspecting Gallery or Internals */}
      {activeView === 'gallery' && partition.galleryFiles.length > 0 && (
        <div className="pill-scroll internal-file-strip">
          {partition.galleryFiles.map((f) => {
            const label = getSemanticFileLabel(f, asset.slug, asset.fileLabels);
            return (
              <button
                key={f.relPath}
                type="button"
                className={`tag-chip ${activeRelPath === f.relPath ? 'active' : ''}`}
                onClick={() => onSelectRelPath(f.relPath)}
                title={`${f.relPath}${f.width && f.height ? ` (${f.width}×${f.height})` : ''} · ${formatBytes(f.size)}`}
              >
                <Images size={10.5} />
                <span>{label}</span>
                {f.width && f.height && (
                  <span style={{ opacity: 0.62, fontSize: 10 }}>
                    {f.width}×{f.height}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {activeView === 'internals' && partition.internalFiles.length > 0 && (
        <div className="pill-scroll internal-file-strip">
          {partition.internalFiles.map((f) => {
            const label = getSemanticFileLabel(f, asset.slug, asset.fileLabels);
            return (
              <button
                key={f.relPath}
                type="button"
                className={`tag-chip ${activeRelPath === f.relPath ? 'active' : ''}`}
                onClick={() => onSelectRelPath(f.relPath)}
                title={`[${FILE_ROLE_SHORT_LABELS[f.role]}] ${f.relPath} (${formatBytes(f.size)})`}
              >
                {f.role === 'source' ? <Code2 size={10.5} /> : <Layers size={10.5} />}
                <span>{label}</span>
                <span className="chip-cnt">{FILE_ROLE_SHORT_LABELS[f.role]}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
