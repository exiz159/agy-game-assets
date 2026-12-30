import React, { useEffect, useState } from 'react';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { Camera, CopyPlus, Palette, RotateCcw, Save, X } from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import type { AssetItem, VaultBootstrap } from '../../shared/types.js';
import { callAppTool } from '../bridge.js';

export interface MaterialSlotRecord {
  id: string;
  name: string;
  material: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
  isUnlit: boolean;
  hasTextureMap: boolean;
  origColorHex: string;
  origEmissiveHex: string;
  origEmissiveIntensity: number;
  origRoughness: number;
  origMetalness: number;
}

export function collectMaterialSlots(root: THREE.Object3D): MaterialSlotRecord[] {
  const seen = new Map<string, MaterialSlotRecord>();
  let fallbackIdx = 1;

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const rawMat of mats) {
      if (!rawMat) continue;
      const isStd = Boolean((rawMat as THREE.MeshStandardMaterial).isMeshStandardMaterial);
      const isBasic = Boolean((rawMat as THREE.MeshBasicMaterial).isMeshBasicMaterial);
      if (!isStd && !isBasic) continue;
      if (seen.has(rawMat.uuid)) continue;
      const cleanName = rawMat.name?.trim() || mesh.name?.trim() || `材质槽 ${fallbackIdx++}`;
      if (isStd) {
        const mat = rawMat as THREE.MeshStandardMaterial;
        seen.set(mat.uuid, {
          id: mat.uuid,
          name: cleanName,
          material: mat,
          isUnlit: false,
          hasTextureMap: Boolean(mat.map),
          origColorHex: `#${mat.color.getHexString().toUpperCase()}`,
          origEmissiveHex: `#${mat.emissive.getHexString().toUpperCase()}`,
          origEmissiveIntensity: Number((mat.emissiveIntensity ?? 1).toFixed(2)),
          origRoughness: Number((mat.roughness ?? 0.5).toFixed(2)),
          origMetalness: Number((mat.metalness ?? 0).toFixed(2)),
        });
      } else {
        const mat = rawMat as THREE.MeshBasicMaterial;
        seen.set(mat.uuid, {
          id: mat.uuid,
          name: cleanName,
          material: mat,
          isUnlit: true,
          hasTextureMap: Boolean(mat.map),
          origColorHex: `#${mat.color.getHexString().toUpperCase()}`,
          origEmissiveHex: '#000000',
          origEmissiveIntensity: 0,
          origRoughness: 1,
          origMetalness: 0,
        });
      }
    }
  });

  return Array.from(seen.values());
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

interface SlotEditState {
  colorHex: string;
  emissiveHex: string;
  emissiveIntensity: number;
  roughness: number;
  metalness: number;
}

interface Props {
  app: App;
  asset: AssetItem;
  activeRelPath: string;
  slots: MaterialSlotRecord[];
  exportTargetObj: THREE.Object3D | null;
  origTransform: { pos: THREE.Vector3; scale: THREE.Vector3 } | null;
  animations: THREE.AnimationClip[];
  captureViewportPngBase64: () => string | null;
  onClose: () => void;
  onBootstrapUpdated?: (bootstrap: VaultBootstrap, selectAssetId?: string) => void;
  onToast?: (msg: string) => void;
}

export const Material3DTuner: React.FC<Props> = ({
  app,
  asset,
  activeRelPath,
  slots,
  exportTargetObj,
  origTransform,
  animations,
  captureViewportPngBase64,
  onClose,
  onBootstrapUpdated,
  onToast,
}) => {
  const [selectedSlotId, setSelectedSlotId] = useState<string>(slots[0]?.id || '');
  const [edits, setEdits] = useState<Record<string, SlotEditState>>({});
  const [saving, setSaving] = useState(false);
  const [showVariantBar, setShowVariantBar] = useState(false);
  const [variantName, setVariantName] = useState(`${asset.name} · 材质变体`);
  const [variantSlug, setVariantSlug] = useState(`${asset.slug || asset.id}_variant`);

  useEffect(() => {
    const init: Record<string, SlotEditState> = {};
    for (const s of slots) {
      init[s.id] = {
        colorHex: s.origColorHex,
        emissiveHex: s.origEmissiveHex,
        emissiveIntensity: s.origEmissiveIntensity,
        roughness: s.origRoughness,
        metalness: s.origMetalness,
      };
    }
    setEdits(init);
    if (slots.length > 0 && !slots.some((s) => s.id === selectedSlotId)) {
      setSelectedSlotId(slots[0].id);
    }
  }, [slots]);

  useEffect(() => {
    setVariantName(`${asset.name} · 材质变体`);
    setVariantSlug(`${asset.slug || asset.id}_variant`);
  }, [asset.id, asset.name, asset.slug]);

  const activeSlot = slots.find((s) => s.id === selectedSlotId) || slots[0];
  const curEdit = activeSlot ? edits[activeSlot.id] : undefined;

  const isAnyModified = slots.some((s) => {
    const e = edits[s.id];
    if (!e) return false;
    if (s.isUnlit) return e.colorHex !== s.origColorHex;
    return (
      e.colorHex !== s.origColorHex ||
      e.emissiveHex !== s.origEmissiveHex ||
      Math.abs(e.emissiveIntensity - s.origEmissiveIntensity) > 0.01 ||
      Math.abs(e.roughness - s.origRoughness) > 0.01 ||
      Math.abs(e.metalness - s.origMetalness) > 0.01
    );
  });

  const updateActiveSlot = (patch: Partial<SlotEditState>) => {
    if (!activeSlot || !curEdit) return;
    const next: SlotEditState = { ...curEdit, ...patch };
    setEdits((prev) => ({ ...prev, [activeSlot.id]: next }));

    activeSlot.material.color.set(next.colorHex);
    if (!activeSlot.isUnlit) {
      const stdMat = activeSlot.material as THREE.MeshStandardMaterial;
      stdMat.emissive.set(next.emissiveHex);
      stdMat.emissiveIntensity = next.emissiveIntensity;
      stdMat.roughness = next.roughness;
      stdMat.metalness = next.metalness;
    }
    activeSlot.material.needsUpdate = true;
  };

  const resetAllMaterials = () => {
    const resetMap: Record<string, SlotEditState> = {};
    for (const s of slots) {
      s.material.color.set(s.origColorHex);
      if (!s.isUnlit) {
        const stdMat = s.material as THREE.MeshStandardMaterial;
        stdMat.emissive.set(s.origEmissiveHex);
        stdMat.emissiveIntensity = s.origEmissiveIntensity;
        stdMat.roughness = s.origRoughness;
        stdMat.metalness = s.origMetalness;
      }
      s.material.needsUpdate = true;
      resetMap[s.id] = {
        colorHex: s.origColorHex,
        emissiveHex: s.origEmissiveHex,
        emissiveIntensity: s.origEmissiveIntensity,
        roughness: s.origRoughness,
        metalness: s.origMetalness,
      };
    }
    setEdits(resetMap);
  };

  const serializeTunedGlbBase64 = async (): Promise<string> => {
    if (!exportTargetObj) throw new Error('当前 3D 场景未就绪');
    // Temporarily restore true unscaled metric transform so exported GLB keeps exact (0,0,0) pivot & real meters!
    const savedPos = exportTargetObj.position.clone();
    const savedScale = exportTargetObj.scale.clone();
    if (origTransform) {
      exportTargetObj.position.copy(origTransform.pos);
      exportTargetObj.scale.copy(origTransform.scale);
      exportTargetObj.updateMatrixWorld(true);
    }

    try {
      const exporter = new GLTFExporter();
      const glbBuf = await new Promise<ArrayBuffer>((resolve, reject) => {
        exporter.parse(
          exportTargetObj,
          (result) => {
            if (result instanceof ArrayBuffer) resolve(result);
            else reject(new Error('GLTFExporter 未返回二进制 GLB'));
          },
          (err) => reject(err),
          {
            binary: true,
            animations,
          },
        );
      });
      return arrayBufferToBase64(glbBuf);
    } finally {
      exportTargetObj.position.copy(savedPos);
      exportTargetObj.scale.copy(savedScale);
      exportTargetObj.updateMatrixWorld(true);
    }
  };

  const handleCaptureCover = async () => {
    const pngBase64 = captureViewportPngBase64();
    if (!pngBase64) {
      onToast?.('截图失败，请稍后重试');
      return;
    }
    setSaving(true);
    try {
      const coverRel =
        asset.isLooseFile || asset.files.some((f) => f.relPath.startsWith('gallery/') || f.relPath.startsWith('main/'))
          ? 'gallery/cover.png'
          : 'cover.png';
      const res = await callAppTool<{ asset: AssetItem; bootstrap: VaultBootstrap }>(
        app,
        'app_write_asset_files',
        {
          id: asset.id,
          files: [{ relPath: coverRel, base64: pngBase64 }],
          setPreviewFile: coverRel,
        },
      );
      if (res.bootstrap && onBootstrapUpdated) {
        onBootstrapUpdated(res.bootstrap, res.asset?.id);
      }
      onToast?.('已将当前 3D 视角拍立得设为素材封面');
    } catch (e) {
      onToast?.(e instanceof Error ? e.message : '保存封面失败');
    } finally {
      setSaving(false);
    }
  };

  const collectUpdatedPalette = (): string[] => {
    const set = new Set<string>();
    for (const s of slots) {
      const e = edits[s.id];
      if (!e) continue;
      set.add(e.colorHex.toUpperCase());
      if (e.emissiveHex !== '#000000' && e.emissiveIntensity > 0.05) {
        set.add(e.emissiveHex.toUpperCase());
      }
    }
    return Array.from(set).slice(0, 12);
  };

  const handleSaveVariantGlb = async () => {
    setSaving(true);
    try {
      const glbBase64 = await serializeTunedGlbBase64();
      const coverBase64 = captureViewportPngBase64();
      const targetGlbRel = activeRelPath.endsWith('.glb')
        ? activeRelPath
        : `main/${asset.slug || 'model'}.glb`;
      const filesToWrite: Array<{ relPath: string; base64: string }> = [
        { relPath: targetGlbRel, base64: glbBase64 },
      ];
      if (coverBase64) {
        filesToWrite.push({ relPath: 'gallery/cover.png', base64: coverBase64 });
      }
      const res = await callAppTool<{ asset: AssetItem; bootstrap: VaultBootstrap }>(
        app,
        'app_save_variant_asset',
        {
          sourceAssetId: asset.id,
          name: variantName.trim() || `${asset.name} (材质变体)`,
          slug: variantSlug.trim() || undefined,
          files: filesToWrite,
          palette: collectUpdatedPalette(),
          notesAppend: '通过库内 3D 材质调色台调整材质槽颜色/发光/粗糙度并导出二进制 .glb（保留全部骨骼、动画剪辑与挂点）。',
        },
      );
      if (res.bootstrap && onBootstrapUpdated) {
        onBootstrapUpdated(res.bootstrap, res.asset?.id);
      }
      setShowVariantBar(false);
      onToast?.(`已另存 3D 配色变体「${res.asset.name}」并自动生成新封面`);
    } catch (e) {
      onToast?.(e instanceof Error ? e.message : '导出 3D 变体失败');
    } finally {
      setSaving(false);
    }
  };

  const handleOverwriteGlb = async () => {
    if (!activeRelPath.toLowerCase().endsWith('.glb')) {
      onToast?.('仅支持直接覆盖 .glb 格式模型，建议选择「另存为新变体」');
      return;
    }
    setSaving(true);
    try {
      const glbBase64 = await serializeTunedGlbBase64();
      const coverBase64 = captureViewportPngBase64();
      const filesToWrite: Array<{ relPath: string; base64: string }> = [
        { relPath: activeRelPath, base64: glbBase64 },
      ];
      const coverRel = asset.files.some((f) => f.relPath.startsWith('gallery/'))
        ? 'gallery/cover.png'
        : 'cover.png';
      if (coverBase64) {
        filesToWrite.push({ relPath: coverRel, base64: coverBase64 });
      }
      const res = await callAppTool<{ asset: AssetItem; bootstrap: VaultBootstrap }>(
        app,
        'app_write_asset_files',
        {
          id: asset.id,
          files: filesToWrite,
          ...(coverBase64 ? { setPreviewFile: coverRel } : {}),
          palette: collectUpdatedPalette(),
          notesAppend: `已通过库内 3D 材质调色台更新 ${activeRelPath} 材质参数。`,
        },
      );
      if (res.bootstrap && onBootstrapUpdated) {
        onBootstrapUpdated(res.bootstrap, res.asset?.id);
      }
      onToast?.('已覆盖保存修改后的 .glb 模型与封面');
    } catch (e) {
      onToast?.(e instanceof Error ? e.message : '覆盖保存 .glb 失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="recolor-drawer">
      <div className="recolor-drawer-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12 }}>
          <Palette size={13} style={{ color: 'var(--accent-text)' }} />
          3D 材质槽实时改色与封面工坊 ({slots.length} 个材质槽)
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <button
            type="button"
            className="btn btn-sm"
            style={{ height: 22, fontSize: 11 }}
            disabled={saving}
            onClick={() => void handleCaptureCover()}
            title="将当前旋转角度、打光与配色直接拍立得设为素材封面"
          >
            <Camera size={11} /> 拍设为封面
          </button>
          {isAnyModified && (
            <button
              type="button"
              className="btn btn-sm"
              style={{ height: 22, fontSize: 11 }}
              onClick={resetAllMaterials}
            >
              <RotateCcw size={11} /> 还原材质
            </button>
          )}
          <button type="button" className="btn btn-icon btn-sm" style={{ width: 22, height: 22 }} onClick={onClose}>
            <X size={12} />
          </button>
        </div>
      </div>

      {slots.length === 0 ? (
        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>当前模型未检测到可调材质槽。</div>
      ) : (
        <>
          {/* Material Slot Selector */}
          <div className="pill-scroll">
            {slots.map((s) => {
              const e = edits[s.id];
              return (
                <button
                  key={s.id}
                  type="button"
                  className={`tag-chip ${s.id === activeSlot?.id ? 'active' : ''}`}
                  onClick={() => setSelectedSlotId(s.id)}
                >
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 3,
                      background: e?.colorHex || s.origColorHex,
                      border: '1px solid rgba(255,255,255,0.35)',
                    }}
                  />
                  <span>{s.name}</span>
                </button>
              );
            })}
          </div>

          {activeSlot && curEdit && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, cursor: 'pointer' }}>
                    <span>基础色</span>
                    <input
                      type="color"
                      value={curEdit.colorHex.toLowerCase()}
                      onChange={(e) => updateActiveSlot({ colorHex: e.target.value.toUpperCase() })}
                      style={{ width: 24, height: 20, border: 'none', background: 'transparent', cursor: 'pointer' }}
                    />
                    <code style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{curEdit.colorHex}</code>
                  </label>

                  {!activeSlot.isUnlit && (
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, cursor: 'pointer' }}>
                      <span>自发光</span>
                      <input
                        type="color"
                        value={curEdit.emissiveHex.toLowerCase()}
                        onChange={(e) => {
                          const hex = e.target.value.toUpperCase();
                          updateActiveSlot({
                            emissiveHex: hex,
                            emissiveIntensity:
                              curEdit.emissiveIntensity === 0 && hex !== '#000000' ? 1.2 : curEdit.emissiveIntensity,
                          });
                        }}
                        style={{ width: 24, height: 20, border: 'none', background: 'transparent', cursor: 'pointer' }}
                      />
                    </label>
                  )}
                </div>

                {activeSlot.isUnlit ? (
                  <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                    无光照材质 (Unlit){activeSlot.hasTextureMap ? ' · 按乘色染色生效' : ' · 仅调整基础色'}
                  </span>
                ) : activeSlot.hasTextureMap ? (
                  <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                    含烘焙贴图 · 基础色按乘色染色 (Multiply Tint) 生效
                  </span>
                ) : null}
              </div>

              {!activeSlot.isUnlit && (
                <div className="recolor-sliders-grid">
                  <label className="recolor-slider-item">
                    <span>发光强度 {curEdit.emissiveIntensity.toFixed(1)}×</span>
                    <input
                      type="range"
                      min={0}
                      max={5}
                      step={0.1}
                      value={curEdit.emissiveIntensity}
                      onChange={(e) => updateActiveSlot({ emissiveIntensity: Number(e.target.value) })}
                    />
                  </label>
                  <label className="recolor-slider-item">
                    <span>粗糙度 {curEdit.roughness.toFixed(2)}</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={curEdit.roughness}
                      onChange={(e) => updateActiveSlot({ roughness: Number(e.target.value) })}
                    />
                  </label>
                  <label className="recolor-slider-item">
                    <span>金属度 {curEdit.metalness.toFixed(2)}</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={curEdit.metalness}
                      onChange={(e) => updateActiveSlot({ metalness: Number(e.target.value) })}
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          {isAnyModified && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 2 }}>
              {!showVariantBar ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    导出为二进制 .glb（完整保留动画、骨骼与挂点）
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {activeRelPath.toLowerCase().endsWith('.glb') && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={saving}
                        onClick={() => void handleOverwriteGlb()}
                      >
                        <Save size={11.5} /> 覆盖当前 .glb
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={saving}
                      onClick={() => setShowVariantBar(true)}
                    >
                      <CopyPlus size={11.5} /> 另存为新配色变体
                    </button>
                  </div>
                </div>
              ) : (
                <div className="variant-save-bar">
                  <input
                    className="glass-input"
                    style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
                    placeholder="新变体名称"
                    value={variantName}
                    onChange={(e) => setVariantName(e.target.value)}
                  />
                  <input
                    className="glass-input"
                    style={{ height: 26, padding: '0 8px', fontSize: 11, fontFamily: 'var(--font-mono)', maxWidth: 165 }}
                    placeholder="英文 slug"
                    value={variantSlug}
                    onChange={(e) => setVariantSlug(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={saving}
                    onClick={() => void handleSaveVariantGlb()}
                  >
                    {saving ? '导出中...' : '确认创建'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={saving}
                    onClick={() => setShowVariantBar(false)}
                  >
                    取消
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
