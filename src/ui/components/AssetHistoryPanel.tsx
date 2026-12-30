import React, { useCallback, useEffect, useState } from 'react';
import { History, RefreshCw, RotateCcw } from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import type { AssetItem, AssetSnapshotInfo, VaultBootstrap } from '../../shared/types.js';
import { callAppTool, formatBytes } from '../bridge.js';

interface Props {
  app: App;
  asset: AssetItem;
  onBootstrapUpdated: (bootstrap: VaultBootstrap, selectAssetId?: string) => void;
  onToast: (msg: string) => void;
}

function formatSnapTime(iso: string): string {
  try {
    const d = new Date(iso);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${mm}-${dd} ${hh}:${mi}:${ss}`;
  } catch {
    return iso.slice(0, 19);
  }
}

export const AssetHistoryPanel: React.FC<Props> = ({
  app,
  asset,
  onBootstrapUpdated,
  onToast,
}) => {
  const [versions, setVersions] = useState<AssetSnapshotInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [restoringId, setRestoringId] = useState<string>('');
  const [confirmId, setConfirmId] = useState<string>('');

  const loadVersions = useCallback(async () => {
    if (asset.isLooseFile) {
      setVersions([]);
      return;
    }
    setLoading(true);
    try {
      const res = await callAppTool<{ versions: AssetSnapshotInfo[] }>(app, 'app_list_versions', {
        id: asset.id,
      });
      setVersions(Array.isArray(res.versions) ? res.versions : []);
    } catch {
      setVersions([]);
    } finally {
      setLoading(false);
    }
  }, [app, asset.id, asset.isLooseFile]);

  useEffect(() => {
    setConfirmId('');
    void loadVersions();
  }, [loadVersions, asset.updatedAt]);

  const handleRollback = async (versionId: string) => {
    setRestoringId(versionId);
    try {
      const res = await callAppTool<{
        asset: AssetItem;
        restored: AssetSnapshotInfo;
        versions: AssetSnapshotInfo[];
        bootstrap: VaultBootstrap;
      }>(app, 'app_rollback_version', {
        id: asset.id,
        versionId,
      });
      if (res.bootstrap) {
        onBootstrapUpdated(res.bootstrap, res.asset?.id);
      }
      if (Array.isArray(res.versions)) {
        setVersions(res.versions);
      }
      setConfirmId('');
      onToast(`已安全回退至快照「${res.restored.reason}」（当前状态已自动保留保护副本）`);
    } catch (e) {
      onToast(e instanceof Error ? e.message : '版本回退失败');
    } finally {
      setRestoringId('');
    }
  };

  return (
    <div className="field-block">
      <div className="field-label">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <History size={12} /> 历史自动快照与一键回退（保留最近 8 版）
        </span>
        <button
          type="button"
          className="btn btn-sm"
          style={{ height: 22, padding: '0 7px', fontSize: 11 }}
          disabled={loading}
          onClick={() => void loadVersions()}
        >
          <RefreshCw size={10.5} style={loading ? { animation: 'spin 0.9s linear infinite' } : undefined} />
          刷新
        </button>
      </div>

      {asset.isLooseFile ? (
        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
          散落单文件暂不支持自动快照，请先点击上方「整理/修复」封装为标准目录包。
        </div>
      ) : versions.length === 0 ? (
        <div className="inspector-subcard" style={{ fontSize: 11.5, color: 'var(--text-muted)', gap: 4 }}>
          <span>暂无历史快照。</span>
          <span>后续对本素材执行 AI 增量覆盖、源工程同步、库内覆盖换色或目录修复前，系统都会自动留存一份可一键回退的快照。</span>
        </div>
      ) : (
        <div className="history-list">
          {versions.map((v) => {
            const isConfirming = confirmId === v.id;
            const isBusy = restoringId === v.id;
            return (
              <div key={v.id} className="history-item">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>{v.reason}</div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
                    {formatSnapTime(v.createdAt)} · {v.fileCount} 文件 · {formatBytes(v.totalSize)}
                    {v.skippedLargeFiles && v.skippedLargeFiles.length > 0
                      ? ` · 跳过 ${v.skippedLargeFiles.length} 个超大源文件`
                      : ''}
                  </div>
                </div>
                {!isConfirming ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ height: 24, fontSize: 11, flexShrink: 0 }}
                    disabled={Boolean(restoringId)}
                    onClick={() => setConfirmId(v.id)}
                  >
                    <RotateCcw size={11} /> 回退
                  </button>
                ) : (
                  <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ height: 24, fontSize: 11 }}
                      disabled={isBusy}
                      onClick={() => setConfirmId('')}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ height: 24, fontSize: 11 }}
                      disabled={isBusy}
                      onClick={() => void handleRollback(v.id)}
                    >
                      {isBusy ? '恢复中...' : '确认回退'}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
