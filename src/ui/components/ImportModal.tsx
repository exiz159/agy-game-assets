import React, { useRef, useState } from 'react';
import { FolderPlus, Upload, X } from 'lucide-react';
import { CATEGORIES } from '../../shared/taxonomy.js';
import type { AssetCategory } from '../../shared/types.js';

interface ImportMetaParams {
  name?: string;
  category?: AssetCategory;
  collections?: string[];
  sourceTool?: string;
  notes?: string;
}

interface Props {
  allCollections: string[];
  defaultCollection?: string;
  onClose: () => void;
  onUploadFiles: (params: ImportMetaParams & { files: Array<{ relPath: string; base64: string }> }) => Promise<void>;
  onImportPaths: (params: ImportMetaParams & { paths: string[] }) => Promise<void>;
  onPickNative: (kind: 'files' | 'folder', meta?: ImportMetaParams) => Promise<void>;
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export const ImportModal: React.FC<Props> = ({
  allCollections,
  defaultCollection,
  onClose,
  onUploadFiles,
  onImportPaths,
  onPickNative,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>('');
  const [collection, setCollection] = useState(
    defaultCollection && defaultCollection !== '__uncollected__' ? defaultCollection : '',
  );
  const [sourceTool, setSourceTool] = useState('');
  const [notes, setNotes] = useState('');
  const [pathInput, setPathInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const buildMeta = (): ImportMetaParams => ({
    name: name.trim() || undefined,
    category: (category as AssetCategory) || undefined,
    collections: collection.trim() ? [collection.trim()] : undefined,
    sourceTool: sourceTool.trim() || undefined,
    notes: notes.trim() || undefined,
  });

  const handleBrowserFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    setErr('');
    try {
      const payload: Array<{ relPath: string; base64: string }> = [];
      for (const f of Array.from(fileList)) {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        const base64 = await fileToBase64(f);
        payload.push({ relPath: rel, base64 });
      }
      await onUploadFiles({
        ...buildMeta(),
        files: payload,
      });
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handlePathSubmit = async () => {
    const paths = pathInput
      .split(/\r?\n/)
      .map((s) => s.trim().replace(/^"|"$/g, ''))
      .filter(Boolean);
    if (paths.length === 0) {
      setErr('请先输入至少一个本地文件或文件夹路径');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      await onImportPaths({
        ...buildMeta(),
        paths,
      });
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const triggerNative = async (kind: 'files' | 'folder') => {
    setBusy(true);
    setErr('');
    try {
      await onPickNative(kind, buildMeta());
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>导入素材到素材库</span>
          <button type="button" className="btn btn-icon btn-sm" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
          以下所有标签和说明都是可选的，不填也能直接导入。大体积 Blender / Live2D 文件夹推荐使用“选择本地文件夹”。
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 42 }}
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={15} /> 选择文件上传
          </button>
          <button
            type="button"
            className="btn"
            style={{ height: 42 }}
            disabled={busy}
            onClick={() => void triggerNative('folder')}
          >
            <FolderPlus size={15} /> 选择本地文件夹
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => void handleBrowserFiles(e.target.files)}
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div className="field-block">
            <div className="field-label">名称（可选）</div>
            <input
              className="glass-input"
              placeholder="默认取文件名"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="field-block">
            <div className="field-label">大类（可选，默认自动识别）</div>
            <select
              className="glass-select"
              style={{ height: 34, fontSize: 12.5 }}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="">自动识别</option>
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div className="field-block">
            <div className="field-label">归入合集（可选）</div>
            <input
              list="import-collections-list"
              className="glass-input"
              placeholder="选已有合集或输新合集名"
              value={collection}
              onChange={(e) => setCollection(e.target.value)}
            />
            <datalist id="import-collections-list">
              {allCollections.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div className="field-block">
            <div className="field-label">来源工具（可选）</div>
            <input
              className="glass-input"
              placeholder="如 ComfyUI / Blender / Aseprite"
              value={sourceTool}
              onChange={(e) => setSourceTool(e.target.value)}
            />
          </div>
        </div>

        <div className="field-block">
          <div className="field-label">制作说明（可选）</div>
          <textarea
            className="glass-textarea"
            style={{ minHeight: 58 }}
            placeholder="简短记录做法、提示词或用途，以后随时可补写..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="field-block">
          <div className="field-label">或者直接粘贴本地文件/文件夹路径（每行一个）</div>
          <textarea
            className="glass-textarea"
            style={{ minHeight: 54, fontFamily: 'var(--font-mono)', fontSize: 11.5 }}
            placeholder={'D:\\Projects\\xxx\\hero.png'}
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
          />
        </div>

        {err && <div style={{ fontSize: 12, color: 'var(--danger-text)' }}>{err}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            取消
          </button>
          {pathInput.trim() && (
            <button type="button" className="btn btn-primary" onClick={() => void handlePathSubmit()} disabled={busy}>
              {busy ? '导入中...' : '按路径导入'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
