import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FolderTree,
  RefreshCw,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { getCategoryShortLabel } from '../../shared/taxonomy.js';
import type {
  VaultBootstrap,
  VaultHealthSummary,
} from '../../shared/types.js';
import { callAppTool } from '../bridge.js';

interface Props {
  app: App;
  initialSummary?: VaultHealthSummary | null;
  onClose: () => void;
  onSelectAsset: (assetId: string) => void;
  onBootstrapUpdated: (bootstrap: VaultBootstrap, nextSummary: VaultHealthSummary, idRemap?: Record<string, string>) => void;
  onToast: (msg: string) => void;
}

export const VaultBatchRepairModal: React.FC<Props> = ({
  app,
  initialSummary,
  onClose,
  onSelectAsset,
  onBootstrapUpdated,
  onToast,
}) => {
  const [summary, setSummary] = useState<VaultHealthSummary | null>(initialSummary || null);
  const [loading, setLoading] = useState(!initialSummary);
  const [running, setRunning] = useState(false);

  const [optNormalize, setOptNormalize] = useState(true);
  const [optFixIssues, setOptFixIssues] = useState(true);
  const [optRenameSlug, setOptRenameSlug] = useState(true);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());

  const loadSummary = async () => {
    setLoading(true);
    try {
      const res = await callAppTool<{ summary: VaultHealthSummary }>(app, 'app_diagnose_all_assets', {});
      if (res.summary) {
        setSummary(res.summary);
        setCheckedIds(new Set(res.summary.items.map((i) => i.assetId)));
      }
    } catch (e) {
      onToast(e instanceof Error ? e.message : '全库体检失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialSummary) {
      setSummary(initialSummary);
      setCheckedIds(new Set(initialSummary.items.map((i) => i.assetId)));
    } else {
      void loadSummary();
    }
  }, []);

  const toggleAssetCheck = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (!summary) return;
    if (checkedIds.size === summary.items.length) {
      setCheckedIds(new Set());
    } else {
      setCheckedIds(new Set(summary.items.map((i) => i.assetId)));
    }
  };

  const handleBatchExecute = async () => {
    if (!summary || checkedIds.size === 0) return;
    if (!optNormalize && !optFixIssues && !optRenameSlug) {
      onToast('请至少勾选一项要执行的整理或修复操作');
      return;
    }

    setRunning(true);
    try {
      const res = await callAppTool<{
        processedAssets: number;
        totalMovedFiles: number;
        totalRenamedFolders: number;
        totalRepairedIssues: number;
        idRemap: Record<string, string>;
        summary: VaultHealthSummary;
        bootstrap: VaultBootstrap;
      }>(app, 'app_batch_repair_assets', {
        assetIds: Array.from(checkedIds),
        normalizeLayout: optNormalize,
        renameFolderToSlug: optRenameSlug,
        fixFormatIssues: optFixIssues,
      });

      setSummary(res.summary);
      setCheckedIds(new Set(res.summary.items.map((i) => i.assetId)));
      if (res.bootstrap) {
        onBootstrapUpdated(res.bootstrap, res.summary, res.idRemap);
      }

      onToast(
        `一键修复完成：处理 ${res.processedAssets} 项素材（归整 ${res.totalMovedFiles} 个文件，重命名 ${res.totalRenamedFolders} 个目录，修复格式 ${res.totalRepairedIssues} 处）`,
      );
    } catch (e) {
      onToast(e instanceof Error ? e.message : '批量修复失败');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: 620, width: '95vw' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 600 }}>
            <Wrench size={16} style={{ color: 'var(--accent-text)' }} />
            <span>全库体检与一键标准化修复</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={loading || running}
              onClick={() => void loadSummary()}
              title="重新扫描检测全库"
            >
              <RefreshCw size={11.5} style={loading ? { animation: 'spin 0.9s linear infinite' } : undefined} />
              重检
            </button>
            <button type="button" className="btn btn-icon btn-sm" onClick={onClose}>
              <X size={14} />
            </button>
          </div>
        </div>

        {loading && !summary ? (
          <div style={{ padding: '28px 12px', textAlign: 'center', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            正在扫描全库素材结构与元数据健康度...
          </div>
        ) : summary ? (
          <>
            {/* Overview KPI Pills */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
              <div className="repair-section-box" style={{ padding: '8px 10px' }}>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>全库素材总数</span>
                <strong style={{ fontSize: 16 }}>{summary.totalAssets} 项</strong>
              </div>
              <div className="repair-section-box" style={{ padding: '8px 10px' }}>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>已达标健康素材</span>
                <strong style={{ fontSize: 16, color: '#34d399' }}>{summary.healthyAssets} 项</strong>
              </div>
              <div className="repair-section-box" style={{ padding: '8px 10px' }}>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>待整理 / 可修复</span>
                <strong style={{ fontSize: 16, color: summary.assetsWithIssues > 0 ? '#fbbf24' : '#34d399' }}>
                  {summary.assetsWithIssues} 项 ({summary.totalIssues} 处)
                </strong>
              </div>
            </div>

            {summary.items.length === 0 ? (
              <div
                className="repair-section-box"
                style={{
                  padding: '24px 16px',
                  alignItems: 'center',
                  textAlign: 'center',
                  gap: 8,
                }}
              >
                <CheckCircle2 size={28} style={{ color: '#34d399' }} />
                <div style={{ fontSize: 14, fontWeight: 600 }}>全库 {summary.totalAssets} 项素材全部符合标准模板！</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  所有目录分层（main / engine / gallery / source）、文件英文标识与序列帧/总览预览配置均处于最佳状态。
                </div>
              </div>
            ) : (
              <>
                {/* Batch Action Options */}
                <div className="repair-section-box" style={{ gap: 6 }}>
                  <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-primary)' }}>
                    一键批量执行内容（自动原地保护 HTML / Live2D 相对路径引用，零破链风险）：
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={optNormalize}
                      onChange={(e) => setOptNormalize(e.target.checked)}
                    />
                    <span>
                      标准化物理目录分层（归整 <strong>{summary.totalMovesPlanned}</strong> 个散落文件至{' '}
                      <code>main / engine / gallery / source</code>）
                    </span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={optFixIssues}
                      onChange={(e) => setOptFixIssues(e.target.checked)}
                    />
                    <span>
                      自动修复格式与预览异常（清洗转义引号坏键、关闭误开序列帧的 3D 质检图、开启宽幅序列帧切片、校准多模型同台总览首屏）
                    </span>
                  </label>
                  {summary.nonAsciiFolders > 0 && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={optRenameSlug}
                        onChange={(e) => setOptRenameSlug(e.target.checked)}
                      />
                      <span>
                        将 <strong>{summary.nonAsciiFolders}</strong> 个旧版中文/全角符号文件夹重命名为干净英文{' '}
                        <code>slug</code>
                      </span>
                    </label>
                  )}
                </div>

                {/* Checklist of affected assets */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 600 }}>
                    <input
                      type="checkbox"
                      checked={checkedIds.size === summary.items.length}
                      onChange={toggleSelectAll}
                    />
                    <span>
                      全选待处理素材（已选 {checkedIds.size} / {summary.items.length} 项）
                    </span>
                  </label>
                </div>

                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    maxHeight: '38vh',
                    overflowY: 'auto',
                    paddingRight: 2,
                  }}
                >
                  {summary.items.map((item) => {
                    const checked = checkedIds.has(item.assetId);
                    return (
                      <div
                        key={item.assetId}
                        className="repair-file-row"
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 8,
                          borderColor: checked ? 'var(--border-accent)' : undefined,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleAssetCheck(item.assetId)}
                          style={{ marginTop: 3 }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 12.5, fontWeight: 600 }}>{item.name}</span>
                            <span className="mini-tag">{getCategoryShortLabel(item.category)}</span>
                            {item.moveCount > 0 && (
                              <span className="mini-tag" style={{ maxWidth: 'none', color: 'var(--accent-text)' }}>
                                <FolderTree size={10} style={{ verticalAlign: 'middle', marginRight: 2 }} />
                                归整 {item.moveCount} 文件
                              </span>
                            )}
                            {item.hasNonAsciiFolder && (
                              <span className="mini-tag" style={{ maxWidth: 'none' }}>
                                → {item.slug}
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 3, lineHeight: 1.45 }}>
                            {item.issues.map((iss) => (
                              <div key={`${iss.code}-${iss.targetRelPath || ''}`} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                <AlertTriangle size={10.5} style={{ color: '#fbbf24', flexShrink: 0 }} />
                                <span>{iss.title}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ height: 23, padding: '0 7px', fontSize: 11, flexShrink: 0 }}
                          onClick={() => {
                            onSelectAsset(item.assetId);
                            onClose();
                          }}
                          title="定位到该素材单独查看详情"
                        >
                          <Eye size={11} /> 定位
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
                  <button type="button" className="btn" onClick={onClose} disabled={running}>
                    稍后处理
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={running || checkedIds.size === 0}
                    onClick={() => void handleBatchExecute()}
                  >
                    <Sparkles size={14} />
                    {running
                      ? `正在批量整理修复 (${checkedIds.size} 项)...`
                      : `一键标准化并修复全部 (${checkedIds.size} 项)`}
                  </button>
                </div>
              </>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
};
