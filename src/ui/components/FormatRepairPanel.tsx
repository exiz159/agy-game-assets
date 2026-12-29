import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  FolderTree,
  Image as ImageIcon,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { getSemanticFileLabel } from '../../shared/semanticLabels.js';
import { FILE_ROLE_LABELS, FILE_ROLES_ORDER, isEngineExportRole } from '../../shared/taxonomy.js';
import type {
  AssetHealthReport,
  AssetItem,
  FileMovePlanItem,
  FileRole,
  FormatIssueCode,
  VaultBootstrap,
} from '../../shared/types.js';
import { callAppTool, formatBytes } from '../bridge.js';

interface Props {
  app: App;
  asset: AssetItem;
  report: AssetHealthReport | null;
  onClose: () => void;
  onBootstrapUpdated: (bootstrap: VaultBootstrap, nextAssetId?: string) => void;
  onUpdateMeta: (id: string, patch: Record<string, unknown>) => Promise<void>;
  onSaveFileRole: (id: string, relPath: string, role: FileRole) => Promise<void>;
  onJumpToFile: (relPath: string) => void;
  onToast: (msg: string) => void;
  onReloadReport: () => Promise<void>;
}

export const FormatRepairPanel: React.FC<Props> = ({
  app,
  asset,
  report,
  onClose,
  onBootstrapUpdated,
  onUpdateMeta,
  onSaveFileRole,
  onJumpToFile,
  onToast,
  onReloadReport,
}) => {
  const [busy, setBusy] = useState(false);
  const [renameFolder, setRenameFolder] = useState(false);
  const [showMovePreview, setShowMovePreview] = useState(false);
  const [showFileTable, setShowFileTable] = useState(false);
  const [labelDrafts, setLabelDrafts] = useState<Record<string, string>>({});
  const [stripOverrides, setStripOverrides] = useState<
    Record<string, { cols: number; rows: number; fps: number }>
  >({});

  useEffect(() => {
    setRenameFolder(Boolean(report?.hasNonAsciiFolder));
    const initStrips: Record<string, { cols: number; rows: number; fps: number }> = {};
    for (const iss of report?.issues || []) {
      if (iss.code === 'unconfigured_pixel_strip' && iss.targetRelPath && iss.suggestedSprite) {
        initStrips[iss.targetRelPath] = { ...iss.suggestedSprite };
      }
    }
    setStripOverrides(initStrips);
  }, [asset.id, report]);

  useEffect(() => {
    const nextDrafts: Record<string, string> = {};
    for (const f of asset.files) {
      nextDrafts[f.relPath] = asset.fileLabels?.[f.relPath] || '';
    }
    setLabelDrafts(nextDrafts);
  }, [asset.id, asset.files, asset.fileLabels]);

  const executeRepair = async (opts: {
    normalizeLayout?: boolean;
    renameFolderToSlug?: boolean;
    issueCodes?: FormatIssueCode[];
    successMsg?: string;
  }) => {
    setBusy(true);
    try {
      const res = await callAppTool<{
        asset: AssetItem;
        report: AssetHealthReport;
        movedFiles: FileMovePlanItem[];
        repairedCodes: FormatIssueCode[];
        renamedFolder: boolean;
        bootstrap: VaultBootstrap;
      }>(app, 'app_repair_asset', {
        id: asset.id,
        normalizeLayout: opts.normalizeLayout,
        renameFolderToSlug: opts.renameFolderToSlug,
        issueCodes: opts.issueCodes,
        customSpriteOverrides: stripOverrides,
      });

      if (res.bootstrap) {
        onBootstrapUpdated(res.bootstrap, res.asset?.id);
      }
      await onReloadReport();

      const parts: string[] = [];
      if (res.movedFiles.length > 0) parts.push(`归整 ${res.movedFiles.length} 个文件至标准分层目录`);
      if (res.renamedFolder) parts.push(`目录重命名为 ${res.asset.id}`);
      if (res.repairedCodes.length > 0) parts.push(`完成 ${res.repairedCodes.length} 项格式修复`);
      onToast(opts.successMsg || (parts.length > 0 ? `已整理修复：${parts.join('，')}` : '已完成格式校准'));
    } catch (e) {
      onToast(e instanceof Error ? e.message : '整理或修复失败');
    } finally {
      setBusy(false);
    }
  };

  const commitFileLabel = async (relPath: string) => {
    const val = (labelDrafts[relPath] || '').trim();
    const prev = (asset.fileLabels?.[relPath] || '').trim();
    if (val === prev) return;
    const nextLabels: Record<string, string> = { ...(asset.fileLabels || {}) };
    if (val) nextLabels[relPath] = val;
    else delete nextLabels[relPath];
    await onUpdateMeta(asset.id, { fileLabels: nextLabels });
    onToast(val ? `已保存中文显示名：${val}` : '已恢复自动语义中文名');
  };

  const exportableCount = asset.files.filter((f) => isEngineExportRole(f.role)).length;
  const moveCount = report?.movePlan.length || 0;
  const protectedCount = report?.protectedFiles.length || 0;
  const nonLayoutIssues = (report?.issues || []).filter(
    (i) => i.code !== 'flat_unorganized_layout' && i.code !== 'non_ascii_folder_name' && i.code !== 'loose_single_file',
  );

  return (
    <div className="inspector-subcard repair-panel-card">
      <div className="field-label" style={{ marginBottom: 2 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--text-primary)' }}>
          <Wrench size={13} style={{ color: 'var(--accent-text)' }} />
          资产包标准化整理与格式修复
        </span>
        <button type="button" className="btn btn-icon btn-sm" onClick={onClose} title="收起面板">
          <X size={13} />
        </button>
      </div>

      {/* Section 1: Standard Directory Layout (Scheme B) */}
      <div className="repair-section-box">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
            <FolderTree size={13} style={{ color: 'var(--accent-text)' }} />
            <span>标准目录模板 (main / engine / gallery / source)</span>
          </div>
          {report?.isStandardLayout && !report.hasNonAsciiFolder ? (
            <span className="mini-tag" style={{ color: '#34d399', borderColor: 'rgba(52,211,153,0.35)', maxWidth: 'none' }}>
              <CheckCircle2 size={10.5} style={{ verticalAlign: 'middle', marginRight: 3 }} />
              已符合标准目录
            </span>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || (moveCount === 0 && !(renameFolder && report?.hasNonAsciiFolder) && !asset.isLooseFile)}
              onClick={() =>
                void executeRepair({
                  normalizeLayout: moveCount > 0 || asset.isLooseFile,
                  renameFolderToSlug: renameFolder && Boolean(report?.hasNonAsciiFolder),
                  issueCodes: ['quoted_or_stale_meta_keys'],
                })
              }
            >
              <Sparkles size={11.5} />
              {busy ? '整理中...' : '一键标准化整理目录'}
            </button>
          )}
        </div>

        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
          {asset.isLooseFile ? (
            <span>
              当前为散落单文件，整理后将封装为标准目录{' '}
              <code style={{ fontFamily: 'var(--font-mono)', color: 'var(--accent-text)' }}>
                {report?.suggestedSlug}/main/
              </code>{' '}
              并自动写入元数据。
            </span>
          ) : moveCount > 0 ? (
            <span>
              检测到 <strong>{moveCount}</strong> 个散落文件可按角色自动归入{' '}
              <code>main/</code>（成品）、<code>engine/</code>（贴图/Shader）、<code>gallery/</code>（质检图集）、
              <code>source/</code>（源工程）
              {protectedCount > 0 ? `，同时原地保护 ${protectedCount} 个 HTML/配置引用文件不破链` : ''}
              ，导出游戏工程时自动解包无污染。
            </span>
          ) : (
            <span>
              文件目录结构已规整（导出工程时将拷贝 {exportableCount}/{asset.files.length} 个文件）。
              {protectedCount > 0 ? ` 已原地保护 ${protectedCount} 个 HTML/骨骼相对引用文件。` : ''}
            </span>
          )}
        </div>

        {report?.hasNonAsciiFolder && (
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 11.5,
              color: 'var(--text-primary)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={renameFolder}
              onChange={(e) => setRenameFolder(e.target.checked)}
            />
            <span>
              同时将旧版中文/符号目录名重命名为干净英文标识{' '}
              <code style={{ fontFamily: 'var(--font-mono)', color: 'var(--accent-text)' }}>
                {report.suggestedSlug}
              </code>
            </span>
          </label>
        )}

        {moveCount > 0 && (
          <div>
            <button
              type="button"
              className="btn btn-sm"
              style={{ height: 22, fontSize: 11, padding: '0 8px' }}
              onClick={() => setShowMovePreview((v) => !v)}
            >
              {showMovePreview ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
              {showMovePreview ? '收起路径变更预览' : `预览 ${moveCount} 项文件路径归整方案`}
            </button>
            {showMovePreview && (
              <div className="repair-move-list">
                {report?.movePlan.map((mv) => (
                  <div key={mv.fromRel} className="repair-move-row">
                    <span className="mono-trunc" title={mv.fromRel}>
                      {mv.fromRel}
                    </span>
                    <ArrowRight size={10.5} style={{ flexShrink: 0, opacity: 0.6 }} />
                    <span className="mono-trunc" style={{ color: 'var(--accent-text)' }} title={mv.toRel}>
                      {mv.toRel}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Section 2: Format Anomaly Diagnostics & One-Click / Parametric Fix */}
      {nonLayoutIssues.length > 0 && (
        <div className="repair-section-box">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 600 }}>
              <AlertTriangle size={13} style={{ color: '#fbbf24' }} />
              检测到 {nonLayoutIssues.length} 项格式或预览配置问题
            </span>
            {nonLayoutIssues.length > 1 && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() =>
                  void executeRepair({
                    issueCodes: nonLayoutIssues.map((i) => i.code),
                  })
                }
              >
                一键修复全部 ({nonLayoutIssues.length})
              </button>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            {nonLayoutIssues.map((iss, idx) => {
              const stripCfg = iss.targetRelPath ? stripOverrides[iss.targetRelPath] : undefined;
              return (
                <div key={`${iss.code}-${iss.targetRelPath || idx}`} className="repair-issue-item">
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>{iss.title}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2, lineHeight: 1.45 }}>
                        {iss.detail}
                      </div>
                    </div>
                    {iss.autoFixable && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ flexShrink: 0, height: 24, fontSize: 11 }}
                        disabled={busy}
                        onClick={() => void executeRepair({ issueCodes: [iss.code] })}
                      >
                        修复
                      </button>
                    )}
                  </div>

                  {iss.code === 'unconfigured_pixel_strip' && iss.targetRelPath && stripCfg && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 11 }}>
                      <span style={{ color: 'var(--text-muted)' }}>切片参数微调：</span>
                      <span>列</span>
                      <input
                        type="number"
                        min={1}
                        max={64}
                        className="mini-num-input"
                        value={stripCfg.cols}
                        onChange={(e) =>
                          setStripOverrides((prev) => ({
                            ...prev,
                            [iss.targetRelPath!]: {
                              ...stripCfg,
                              cols: Math.max(1, Math.min(64, Number(e.target.value) || 1)),
                            },
                          }))
                        }
                      />
                      <span>行</span>
                      <input
                        type="number"
                        min={1}
                        max={64}
                        className="mini-num-input"
                        value={stripCfg.rows}
                        onChange={(e) =>
                          setStripOverrides((prev) => ({
                            ...prev,
                            [iss.targetRelPath!]: {
                              ...stripCfg,
                              rows: Math.max(1, Math.min(64, Number(e.target.value) || 1)),
                            },
                          }))
                        }
                      />
                      <span>FPS</span>
                      <input
                        type="number"
                        min={1}
                        max={60}
                        className="mini-num-input"
                        value={stripCfg.fps}
                        onChange={(e) =>
                          setStripOverrides((prev) => ({
                            ...prev,
                            [iss.targetRelPath!]: {
                              ...stripCfg,
                              fps: Math.max(1, Math.min(60, Number(e.target.value) || 8)),
                            },
                          }))
                        }
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Section 3: Interactive Per-File Chinese Alias, Role & Primary/Cover Editor */}
      <div>
        <button
          type="button"
          className="btn btn-sm"
          style={{ width: '100%', justifyContent: 'space-between', height: 27, fontSize: 11.5 }}
          onClick={() => setShowFileTable((v) => !v)}
        >
          <span>
            单文件中文别名 · 导出角色 · 主预览手动校准（共 {asset.files.length} 个文件，导出 {exportableCount} 个）
          </span>
          {showFileTable ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>

        {showFileTable && (
          <div className="repair-file-table">
            {asset.files.map((f) => {
              const autoZh = getSemanticFileLabel(f, asset.slug);
              const isCover = asset.previewFile === f.relPath;
              return (
                <div key={f.relPath} className="repair-file-row">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span
                      className="mono-trunc"
                      style={{ fontSize: 10.5, color: 'var(--text-muted)' }}
                      title={`${f.relPath}${f.width && f.height ? ` (${f.width}×${f.height})` : ''} · ${formatBytes(f.size)}`}
                    >
                      {f.relPath} {f.width && f.height ? `(${f.width}×${f.height})` : ''}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ height: 20, padding: '0 6px', fontSize: 10.5 }}
                        onClick={() => onJumpToFile(f.relPath)}
                        title="在预览台中查看此文件"
                      >
                        <Eye size={10} /> 查看
                      </button>
                      {f.kind === 'image' && (
                        <button
                          type="button"
                          className={`btn btn-sm ${isCover ? 'btn-primary' : ''}`}
                          style={{ height: 20, padding: '0 6px', fontSize: 10.5 }}
                          onClick={() => {
                            void onUpdateMeta(asset.id, { previewFile: f.relPath });
                            onToast(`已将 ${f.name} 设为卡片封面`);
                          }}
                          title="设为素材列表缩略封面"
                        >
                          <ImageIcon size={10} /> {isCover ? '当前封面' : '设封面'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 142px', gap: 6, marginTop: 4 }}>
                    <input
                      className="glass-input"
                      style={{ height: 24, padding: '0 7px', fontSize: 11.5 }}
                      placeholder={`自动中文名：${autoZh}`}
                      value={labelDrafts[f.relPath] ?? ''}
                      onChange={(e) =>
                        setLabelDrafts((prev) => ({ ...prev, [f.relPath]: e.target.value }))
                      }
                      onBlur={() => void commitFileLabel(f.relPath)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void commitFileLabel(f.relPath);
                      }}
                    />
                    <select
                      className="glass-select"
                      style={{ height: 24, fontSize: 11, padding: '0 5px' }}
                      value={f.role}
                      onChange={(e) => void onSaveFileRole(asset.id, f.relPath, e.target.value as FileRole)}
                    >
                      {FILE_ROLES_ORDER.map((r) => (
                        <option key={r} value={r}>
                          {FILE_ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
