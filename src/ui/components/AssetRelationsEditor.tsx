import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Link2, Plus, Search, X } from 'lucide-react';
import {
  getCategoryShortLabel,
  RELATION_ROLE_LABELS,
  RELATION_ROLE_SHORT_LABELS,
  RELATION_ROLES_ORDER,
} from '../../shared/taxonomy.js';
import type { AssetItem, AssetRelation, AssetRelationRole } from '../../shared/types.js';

interface Props {
  asset: AssetItem;
  allAssets: AssetItem[];
  onUpdateRelations: (next: AssetRelation[]) => Promise<void>;
  onSelectAsset: (assetId: string) => void;
  onToast: (msg: string) => void;
}

export const AssetRelationsEditor: React.FC<Props> = ({
  asset,
  allAssets,
  onUpdateRelations,
  onSelectAsset,
  onToast,
}) => {
  const [adding, setAdding] = useState(false);
  const [role, setRole] = useState<AssetRelationRole>('ammo_projectile');
  const [search, setSearch] = useState('');
  const [note, setNote] = useState('');

  const assetById = useMemo(() => new Map(allAssets.map((a) => [a.id, a])), [allAssets]);

  const outgoing = asset.relations || [];

  const incoming = useMemo(() => {
    const out: Array<{ source: AssetItem; role: AssetRelationRole; note?: string }> = [];
    for (const other of allAssets) {
      if (other.id === asset.id || !other.relations?.length) continue;
      for (const rel of other.relations) {
        if (rel.targetId === asset.id) {
          out.push({ source: other, role: rel.role, note: rel.note });
        }
      }
    }
    return out;
  }, [allAssets, asset.id]);

  const candidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    const boundKeys = new Set(outgoing.map((r) => `${r.role}::${r.targetId}`));
    return allAssets
      .filter((a) => {
        if (a.id === asset.id) return false;
        if (boundKeys.has(`${role}::${a.id}`)) return false;
        if (!q) return true;
        return `${a.name} ${a.slug} ${a.collections.join(' ')} ${a.usageTags.join(' ')} ${a.styleTags.join(' ')}`
          .toLowerCase()
          .includes(q);
      })
      .slice(0, 12);
  }, [allAssets, asset.id, outgoing, role, search]);

  const handleBind = async (target: AssetItem) => {
    const cleanNote = note.trim();
    const next: AssetRelation[] = [
      ...outgoing,
      cleanNote ? { targetId: target.id, role, note: cleanNote } : { targetId: target.id, role },
    ];
    await onUpdateRelations(next);
    setSearch('');
    setNote('');
    setAdding(false);
    onToast(`已关联${RELATION_ROLE_SHORT_LABELS[role]}「${target.name}」`);
  };

  const handleRemove = async (idx: number) => {
    const removed = outgoing[idx];
    const next = outgoing.filter((_, i) => i !== idx);
    await onUpdateRelations(next);
    if (removed) {
      const targetName = assetById.get(removed.targetId)?.name || removed.targetId;
      onToast(`已解除与「${targetName}」的关联`);
    }
  };

  return (
    <div className="field-block">
      <div className="field-label">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Link2 size={12} /> 配套资产关联（弹药 / 特效 / 音效 / 同源版）
        </span>
        <button
          type="button"
          className={`btn btn-sm ${adding ? 'btn-primary' : ''}`}
          style={{ height: 22, padding: '0 7px', fontSize: 11 }}
          onClick={() => setAdding((v) => !v)}
        >
          <Plus size={11} /> {adding ? '收起' : '添加配套'}
        </button>
      </div>

      {adding && (
        <div className="inspector-subcard" style={{ gap: 7 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <select
              className="glass-select"
              style={{ height: 27, fontSize: 11.5 }}
              value={role}
              onChange={(e) => setRole(e.target.value as AssetRelationRole)}
            >
              {RELATION_ROLES_ORDER.map((r) => (
                <option key={r} value={r}>
                  {RELATION_ROLE_LABELS[r]}
                </option>
              ))}
            </select>
            <input
              className="glass-input"
              style={{ height: 27, padding: '0 8px', fontSize: 11.5 }}
              placeholder="可选备注（如 主发射弹种）"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <Search size={12} style={{ position: 'absolute', left: 8, color: 'var(--text-muted)' }} />
            <input
              className="glass-input"
              style={{ height: 27, padding: '0 8px 0 26px', fontSize: 11.5 }}
              placeholder="搜索库内目标素材（名称 / slug / 合集）..."
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="relation-picker-list">
            {candidates.length === 0 ? (
              <div style={{ fontSize: 11, color: 'var(--text-muted)', padding: '6px 4px' }}>
                没有找到可绑定的候选素材
              </div>
            ) : (
              candidates.map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  className="relation-pick-row"
                  onClick={() => void handleBind(cand)}
                >
                  <span className="relation-pick-name">{cand.name}</span>
                  <span className="mini-tag">{getCategoryShortLabel(cand.category)}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {outgoing.length === 0 && incoming.length === 0 ? (
        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
          暂无配套关联（例如为枪械绑定弹药/开火特效/音效，或在多选栏批量配发同一弹药）
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {outgoing.length > 0 && (
            <div className="relation-chip-list">
              {outgoing.map((rel, idx) => {
                const target = assetById.get(rel.targetId);
                return (
                  <div key={`${rel.role}-${rel.targetId}-${idx}`} className="relation-item-pill">
                    <span className="relation-role-badge">{RELATION_ROLE_SHORT_LABELS[rel.role]}</span>
                    <button
                      type="button"
                      className="relation-jump-btn"
                      disabled={!target}
                      onClick={() => target && onSelectAsset(target.id)}
                      title={
                        target
                          ? `点击跳转到「${target.name}」${rel.note ? `（${rel.note}）` : ''}`
                          : `找不到素材 ID: ${rel.targetId}`
                      }
                    >
                      <span>{target ? target.name : `${rel.targetId} (已移除)`}</span>
                      {rel.note && <span className="relation-note">· {rel.note}</span>}
                      {target && <ArrowUpRight size={11} style={{ flexShrink: 0, opacity: 0.72 }} />}
                    </button>
                    <button
                      type="button"
                      className="relation-del-btn"
                      onClick={() => void handleRemove(idx)}
                      title="解除此配套关联"
                    >
                      <X size={11} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {incoming.length > 0 && (
            <div className="relation-incoming-box">
              <div style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
                被以下 {incoming.length} 项素材作为配套引用：
              </div>
              <div className="chip-cloud" style={{ padding: 0 }}>
                {incoming.map((inc, idx) => (
                  <button
                    key={`${inc.source.id}-${inc.role}-${idx}`}
                    type="button"
                    className="tag-chip"
                    onClick={() => onSelectAsset(inc.source.id)}
                    title={`「${inc.source.name}」将当前素材绑定为【${RELATION_ROLE_LABELS[inc.role]}】，点击跳转`}
                  >
                    <span>{inc.source.name}</span>
                    <span className="chip-cnt">{RELATION_ROLE_SHORT_LABELS[inc.role]}</span>
                    <ArrowUpRight size={10} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
