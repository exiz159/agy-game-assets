import React, { useEffect, useMemo, useState } from 'react';
import { CopyPlus, Palette, RotateCcw, Save, Sparkles, X } from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import type { AssetItem, VaultBootstrap } from '../../shared/types.js';
import { callAppTool } from '../bridge.js';

export type HueTargetBand = 'vivid' | 'all' | 'muted';

export interface PixelRecolorState {
  colorMap: Record<string, string>;
  hueShift: number;
  satShift: number;
  lightShift: number;
  targetBand: HueTargetBand;
}

export const DEFAULT_PIXEL_RECOLOR: PixelRecolorState = {
  colorMap: {},
  hueShift: 0,
  satShift: 0,
  lightShift: 0,
  targetBand: 'vivid',
};

export function hasActivePixelRecolor(st: PixelRecolorState): boolean {
  return (
    Object.keys(st.colorMap).length > 0 ||
    st.hueShift !== 0 ||
    st.satShift !== 0 ||
    st.lightShift !== 0
  );
}

export function serializeRecolorKey(st: PixelRecolorState): string {
  const mapEntries = Object.entries(st.colorMap)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}>${v}`)
    .join(',');
  return `${st.targetBand}|${st.hueShift}|${st.satShift}|${st.lightShift}|${mapEntries}`;
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length !== 6) return null;
  const num = parseInt(clean, 16);
  if (Number.isNaN(num)) return null;
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h * 360, s, l];
}

function hslToRgb(hDeg: number, s: number, l: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const sc = Math.max(0, Math.min(1, s));
  const lc = Math.max(0, Math.min(1, l));
  if (sc === 0) {
    const v = Math.round(lc * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, tInput: number) => {
    let t = tInput;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = lc < 0.5 ? lc * (1 + sc) : lc + sc - lc * sc;
  const p = 2 * lc - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

/**
 * Extracts up to `maxColors` discrete hex swatches from an image element, sorted by hue & luminance.
 */
export function extractDiscretePalette(img: HTMLImageElement, maxColors = 32): string[] {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) return [];

  const sampleScale = Math.min(1, 256 / Math.max(w, h));
  const sw = Math.max(1, Math.round(w * sampleScale));
  const sh = Math.max(1, Math.round(h * sampleScale));
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0, sw, sh);

  const data = ctx.getImageData(0, 0, sw, sh).data;
  const counts = new Map<string, number>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 24) continue;
    const hex = rgbToHex(data[i], data[i + 1], data[i + 2]);
    counts.set(hex, (counts.get(hex) || 0) + 1);
  }

  const top = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxColors)
    .map(([hex]) => hex);

  return top.sort((a, b) => {
    const ra = hexToRgb(a)!;
    const rb = hexToRgb(b)!;
    const [ha, sa, la] = rgbToHsl(ra[0], ra[1], ra[2]);
    const [hb, sb, lb] = rgbToHsl(rb[0], rb[1], rb[2]);
    const aGray = sa < 0.14 ? 0 : 1;
    const bGray = sb < 0.14 ? 0 : 1;
    if (aGray !== bGray) return aGray - bGray;
    if (aGray === 0) return la - lb;
    if (Math.abs(ha - hb) > 18) return ha - hb;
    return la - lb;
  });
}

/**
 * Applies lossless per-swatch palette replacement + selective HSL shift to an image, returning an offscreen Canvas.
 */
export function applyPixelRecolorToCanvas(
  img: HTMLImageElement,
  state: PixelRecolorState,
): HTMLCanvasElement {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, w);
  canvas.height = Math.max(1, h);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !w || !h) return canvas;

  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0);
  if (!hasActivePixelRecolor(state)) return canvas;

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Build integer RGB lookup table for explicit swatch overrides + memoized HSL transform per 24-bit color
  const explicitLut = new Map<number, [number, number, number]>();
  for (const [srcHex, dstHex] of Object.entries(state.colorMap)) {
    const sRgb = hexToRgb(srcHex);
    const dRgb = hexToRgb(dstHex);
    if (sRgb && dRgb) {
      const key = (sRgb[0] << 16) | (sRgb[1] << 8) | sRgb[2];
      explicitLut.set(key, dRgb);
    }
  }

  const hasHsl = state.hueShift !== 0 || state.satShift !== 0 || state.lightShift !== 0;
  const colorCache = new Map<number, [number, number, number]>();

  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const key = (r << 16) | (g << 8) | b;

    const cached = colorCache.get(key);
    if (cached) {
      d[i] = cached[0];
      d[i + 1] = cached[1];
      d[i + 2] = cached[2];
      continue;
    }

    let nr = r;
    let ng = g;
    let nb = b;

    const explicit = explicitLut.get(key);
    if (explicit) {
      [nr, ng, nb] = explicit;
    } else if (hasHsl) {
      const [hue, sat, light] = rgbToHsl(r, g, b);
      const matchesBand =
        state.targetBand === 'all' ||
        (state.targetBand === 'vivid' && sat >= 0.2 && light >= 0.08 && light <= 0.95) ||
        (state.targetBand === 'muted' && sat < 0.2 && light >= 0.08);
      if (matchesBand) {
        [nr, ng, nb] = hslToRgb(
          hue + state.hueShift,
          sat + state.satShift / 100,
          light + state.lightShift / 100,
        );
      }
    }

    const res: [number, number, number] = [nr, ng, nb];
    colorCache.set(key, res);
    d[i] = nr;
    d[i + 1] = ng;
    d[i + 2] = nb;
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

interface Props {
  app: App;
  asset: AssetItem;
  currentImage: HTMLImageElement | null;
  siblingImageRels: string[];
  state: PixelRecolorState;
  onChange: (next: PixelRecolorState) => void;
  onClose: () => void;
  onBootstrapUpdated?: (bootstrap: VaultBootstrap, selectAssetId?: string) => void;
  onToast?: (msg: string) => void;
}

const HUE_PRESETS: Array<{ label: string; hue: number; sat: number; band: HueTargetBand; suffix: string; slugSuffix: string }> = [
  { label: '烈焰赤金', hue: 155, sat: 10, band: 'vivid', suffix: '烈焰赤金版', slugSuffix: 'gold_flame' },
  { label: '猩红血能', hue: 175, sat: 16, band: 'vivid', suffix: '猩红血能版', slugSuffix: 'crimson' },
  { label: '虚空暗紫', hue: 72, sat: 8, band: 'vivid', suffix: '虚空暗紫版', slugSuffix: 'void_purple' },
  { label: '翡翠毒液', hue: -76, sat: 6, band: 'vivid', suffix: '翡翠毒液版', slugSuffix: 'emerald' },
];

export const PixelRecolorPanel: React.FC<Props> = ({
  app,
  asset,
  currentImage,
  siblingImageRels,
  state,
  onChange,
  onClose,
  onBootstrapUpdated,
  onToast,
}) => {
  const [saving, setSaving] = useState(false);
  const [showVariantInput, setShowVariantInput] = useState(false);
  const [variantName, setVariantName] = useState(`${asset.name} · 换色变体`);
  const [variantSlug, setVariantSlug] = useState(`${asset.slug || asset.id}_recolor`);

  const swatches = useMemo(() => {
    if (!currentImage) return asset.palette || [];
    const extracted = extractDiscretePalette(currentImage, 32);
    return extracted.length > 0 ? extracted : asset.palette || [];
  }, [currentImage, asset.palette]);

  useEffect(() => {
    setVariantName(`${asset.name} · 换色变体`);
    setVariantSlug(`${asset.slug || asset.id}_recolor`);
  }, [asset.id, asset.name, asset.slug]);

  const loadAndRecolorAllSiblings = async (): Promise<{
    files: Array<{ relPath: string; base64: string }>;
    newPalette: string[];
  }> => {
    const targets = siblingImageRels.length > 0 ? siblingImageRels : [asset.primaryFile].filter(Boolean);
    const outFiles: Array<{ relPath: string; base64: string }> = [];
    const paletteSet = new Set<string>();

    for (const rel of targets) {
      if (rel.toLowerCase().endsWith('.gif')) continue;
      const fileRes = await callAppTool<{ mimeType: string; base64?: string }>(app, 'app_read_file_data', {
        assetId: asset.id,
        relPath: rel,
      });
      if (!fileRes.base64) continue;
      const dataUrl = `data:${fileRes.mimeType};base64,${fileRes.base64}`;
      const im = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error(`加载图片失败: ${rel}`));
        image.src = dataUrl;
      });
      const canvas = applyPixelRecolorToCanvas(im, state);
      if (paletteSet.size < 14) {
        const tempImg = await new Promise<HTMLImageElement>((resolve) => {
          const ti = new Image();
          ti.onload = () => resolve(ti);
          ti.src = canvas.toDataURL('image/png');
        });
        for (const hex of extractDiscretePalette(tempImg, 14)) {
          if (paletteSet.size < 14) paletteSet.add(hex);
        }
      }
      const pngDataUrl = canvas.toDataURL('image/png');
      const base64 = pngDataUrl.split(',')[1] || '';
      if (base64) {
        outFiles.push({ relPath: rel, base64 });
      }
    }
    return { files: outFiles, newPalette: Array.from(paletteSet) };
  };

  const handleSaveVariant = async () => {
    if (!hasActivePixelRecolor(state)) return;
    setSaving(true);
    try {
      const { files, newPalette } = await loadAndRecolorAllSiblings();
      if (files.length === 0) throw new Error('未能生成换色贴图');
      const noteDesc = `色相偏移 ${state.hueShift}°，饱和度 ${state.satShift}%，明度 ${state.lightShift}%，替换色块 ${Object.keys(state.colorMap).length} 处（同步重绘 ${files.length} 张贴图/序列帧）。`;
      const res = await callAppTool<{ asset: AssetItem; bootstrap: VaultBootstrap }>(
        app,
        'app_save_variant_asset',
        {
          sourceAssetId: asset.id,
          name: variantName.trim() || `${asset.name} (换色变体)`,
          slug: variantSlug.trim() || undefined,
          files,
          palette: newPalette,
          notesAppend: noteDesc,
        },
      );
      if (res.bootstrap && onBootstrapUpdated) {
        onBootstrapUpdated(res.bootstrap, res.asset?.id);
      }
      onChange(DEFAULT_PIXEL_RECOLOR);
      setShowVariantInput(false);
      onToast?.(`已另存为新配色变体「${res.asset.name}」（同步重绘 ${files.length} 张序列帧/贴图）`);
    } catch (e) {
      onToast?.(e instanceof Error ? e.message : '保存新变体失败');
    } finally {
      setSaving(false);
    }
  };

  const handleOverwriteInPlace = async () => {
    if (!hasActivePixelRecolor(state)) return;
    setSaving(true);
    try {
      const { files, newPalette } = await loadAndRecolorAllSiblings();
      if (files.length === 0) throw new Error('未能生成换色贴图');
      const res = await callAppTool<{ asset: AssetItem; bootstrap: VaultBootstrap }>(
        app,
        'app_write_asset_files',
        {
          id: asset.id,
          files,
          palette: newPalette,
          notesAppend: `已执行库内无损换色（同步更新 ${files.length} 张贴图/序列帧）。`,
        },
      );
      if (res.bootstrap && onBootstrapUpdated) {
        onBootstrapUpdated(res.bootstrap);
      }
      onChange(DEFAULT_PIXEL_RECOLOR);
      onToast?.(`已更新当前素材全部 ${files.length} 张贴图与色板`);
    } catch (e) {
      onToast?.(e instanceof Error ? e.message : '更新贴图失败');
    } finally {
      setSaving(false);
    }
  };

  const activeModified = hasActivePixelRecolor(state);

  return (
    <div className="recolor-drawer">
      <div className="recolor-drawer-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12 }}>
          <Palette size={13} style={{ color: 'var(--accent-text)' }} />
          无损色板换色台（全动作序列帧同步生效）
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          {activeModified && (
            <button
              type="button"
              className="btn btn-sm"
              style={{ height: 22, fontSize: 11 }}
              onClick={() => onChange(DEFAULT_PIXEL_RECOLOR)}
            >
              <RotateCcw size={11} /> 还原原色
            </button>
          )}
          <button type="button" className="btn btn-icon btn-sm" style={{ width: 22, height: 22 }} onClick={onClose}>
            <X size={12} />
          </button>
        </div>
      </div>

      {/* Quick Theme Presets + Target Band */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>一键改色：</span>
          {HUE_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className={`tag-chip ${state.hueShift === p.hue && state.targetBand === p.band ? 'active' : ''}`}
              style={{ padding: '2px 7px', fontSize: 11 }}
              onClick={() => {
                onChange({
                  ...state,
                  hueShift: p.hue,
                  satShift: p.sat,
                  targetBand: p.band,
                });
                setVariantName(`${asset.name} · ${p.suffix}`);
                setVariantSlug(`${asset.slug || asset.id}_${p.slugSuffix}`);
              }}
            >
              <Sparkles size={10} /> {p.label}
            </button>
          ))}
        </div>

        <select
          className="glass-select"
          style={{ height: 23, fontSize: 11 }}
          value={state.targetBand}
          onChange={(e) => onChange({ ...state, targetBand: e.target.value as HueTargetBand })}
          title="选择色相偏移作用的像素范围"
        >
          <option value="vivid">仅改主色/能量（锁定银灰与黑描边）</option>
          <option value="all">全局改色（含中性灰）</option>
          <option value="muted">仅改金属/低饱和暗部</option>
        </select>
      </div>

      {/* HSL Sliders */}
      <div className="recolor-sliders-grid">
        <label className="recolor-slider-item">
          <span>色相 {state.hueShift > 0 ? `+${state.hueShift}°` : `${state.hueShift}°`}</span>
          <input
            type="range"
            min={-180}
            max={180}
            step={1}
            value={state.hueShift}
            onChange={(e) => onChange({ ...state, hueShift: Number(e.target.value) })}
          />
        </label>
        <label className="recolor-slider-item">
          <span>饱和 {state.satShift > 0 ? `+${state.satShift}%` : `${state.satShift}%`}</span>
          <input
            type="range"
            min={-60}
            max={60}
            step={1}
            value={state.satShift}
            onChange={(e) => onChange({ ...state, satShift: Number(e.target.value) })}
          />
        </label>
        <label className="recolor-slider-item">
          <span>明度 {state.lightShift > 0 ? `+${state.lightShift}%` : `${state.lightShift}%`}</span>
          <input
            type="range"
            min={-40}
            max={40}
            step={1}
            value={state.lightShift}
            onChange={(e) => onChange({ ...state, lightShift: Number(e.target.value) })}
          />
        </label>
      </div>

      {/* Per-Swatch Palette Swap */}
      {swatches.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
            精准单色替换（点击任一色块单独指定新色，右键已改色块恢复）：
          </span>
          <div className="swatch-remap-row">
            {swatches.map((origHex) => {
              const mapped = state.colorMap[origHex];
              return (
                <label
                  key={origHex}
                  className={`swatch-remap-cell ${mapped ? 'modified' : ''}`}
                  title={mapped ? `原色 ${origHex} → ${mapped}（右键恢复单色）` : `点击替换色块 ${origHex}`}
                  onContextMenu={(e) => {
                    if (!mapped) return;
                    e.preventDefault();
                    const nextMap = { ...state.colorMap };
                    delete nextMap[origHex];
                    onChange({ ...state, colorMap: nextMap });
                  }}
                >
                  <span className="swatch-half" style={{ background: origHex }} />
                  <span className="swatch-half" style={{ background: mapped || origHex }} />
                  <input
                    type="color"
                    value={(mapped || origHex).toLowerCase()}
                    onChange={(e) =>
                      onChange({
                        ...state,
                        colorMap: {
                          ...state.colorMap,
                          [origHex]: e.target.value.toUpperCase(),
                        },
                      })
                    }
                  />
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Save as New Variant or Overwrite */}
      {activeModified && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 2 }}>
          {!showVariantInput ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                将同步处理包内 {Math.max(1, siblingImageRels.length)} 张成品贴图/序列帧
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={saving}
                  onClick={() => void handleOverwriteInPlace()}
                  title="直接覆盖当前素材内的 PNG 文件与色板"
                >
                  <Save size={11.5} /> 覆盖当前素材
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={saving}
                  onClick={() => setShowVariantInput(true)}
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
                onClick={() => void handleSaveVariant()}
              >
                {saving ? '生成中...' : '确认创建'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={saving}
                onClick={() => setShowVariantInput(false)}
              >
                取消
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
