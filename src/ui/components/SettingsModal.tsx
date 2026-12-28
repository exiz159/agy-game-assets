import React, { useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import type { VaultSettings } from '../../shared/types.js';

interface Props {
  settings: VaultSettings;
  onClose: () => void;
  onSave: (patch: Partial<VaultSettings>) => Promise<void>;
  onOpenVaultFolder: () => void;
}

export const SettingsModal: React.FC<Props> = ({ settings, onClose, onSave, onOpenVaultFolder }) => {
  const [vaultDir, setVaultDir] = useState(settings.vaultDir);
  const [blenderPath, setBlenderPath] = useState(settings.blenderPath);
  const [godotPath, setGodotPath] = useState(settings.godotPath);
  const [themeMode, setThemeMode] = useState<'auto' | 'dark' | 'light'>(settings.themeMode);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({ vaultDir, blenderPath, godotPath, themeMode });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>素材库设置</span>
          <button type="button" className="btn btn-icon btn-sm" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="field-block">
          <div className="field-label">
            <span>本地素材库文件夹</span>
            <button
              type="button"
              className="btn btn-sm"
              style={{ height: 22, fontSize: 11 }}
              onClick={onOpenVaultFolder}
            >
              <FolderOpen size={11} /> 打开目录
            </button>
          </div>
          <input
            className="glass-input"
            style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
            value={vaultDir}
            onChange={(e) => setVaultDir(e.target.value)}
          />
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            所有素材都以普通本地文件夹保存于此，随时可手动拖入或备份。
          </span>
        </div>

        <div className="field-block">
          <div className="field-label">本机 Blender 路径（用于后台一键生成 3D 预览）</div>
          <input
            className="glass-input"
            style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
            value={blenderPath}
            onChange={(e) => setBlenderPath(e.target.value)}
          />
        </div>

        <div className="field-block">
          <div className="field-label">本机 Godot 路径（用于一键本地打开 Godot 场景）</div>
          <input
            className="glass-input"
            style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
            value={godotPath}
            onChange={(e) => setGodotPath(e.target.value)}
          />
        </div>

        <div className="field-block">
          <div className="field-label">界面外观</div>
          <div style={{ display: 'flex', gap: 8 }}>
            {(['auto', 'dark', 'light'] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={`btn ${themeMode === m ? 'btn-primary' : ''}`}
                style={{ flex: 1 }}
                onClick={() => setThemeMode(m)}
              >
                {m === 'auto' ? '跟随反重力' : m === 'dark' ? '深色磨砂' : '浅色磨砂'}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void handleSave()} disabled={saving}>
            {saving ? '保存中...' : '保存设置'}
          </button>
        </div>
      </div>
    </div>
  );
};
