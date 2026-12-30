import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  Camera,
  Copy,
  ExternalLink,
  FolderOpen,
  Hand,
  Maximize2,
  MousePointerClick,
  Music,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  RotateCcw,
  Sliders,
  Wand2,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import { injectVaultHtmlBridge } from '../../shared/htmlPreviewBridge.js';
import { getSemanticFileLabel } from '../../shared/semanticLabels.js';
import type { AssetFileInfo, AssetItem, VaultBootstrap, VaultCustomControl } from '../../shared/types.js';
import { buildPreviewHttpUrl, callAppTool, copyTextReliably } from '../bridge.js';

interface Props {
  app: App;
  asset: AssetItem;
  activeFile: AssetFileInfo;
  previewBaseUrl: string;
  siblingAudios?: AssetFileInfo[];
  onSelectRelPath?: (relPath: string) => void;
  fullscreen?: boolean;
  onExpand?: () => void;
  onGenerateBlendPreview: (blendRelPath: string) => Promise<void>;
  onOpenLocal: (mode: 'folder' | 'default' | 'blender', relPath?: string) => void;
  onBootstrapUpdated?: (bootstrap: VaultBootstrap, selectAssetId?: string) => void;
  onToast: (msg: string) => void;
}

const HTML_MIN_ZOOM = 0.5;
const HTML_MAX_ZOOM = 5;

function clampSnapZoom(raw: number): number {
  const clamped = Math.max(HTML_MIN_ZOOM, Math.min(HTML_MAX_ZOOM, Number(raw.toFixed(2))));
  return Math.abs(clamped - 1) <= 0.03 ? 1 : clamped;
}

export const MediaAndVfxViewer: React.FC<Props> = ({
  app,
  asset,
  activeFile,
  previewBaseUrl,
  siblingAudios = [],
  onSelectRelPath,
  fullscreen = false,
  onExpand,
  onGenerateBlendPreview,
  onOpenLocal,
  onBootstrapUpdated,
  onToast,
}) => {
  const [mediaUrl, setMediaUrl] = useState('');
  const [htmlDoc, setHtmlDoc] = useState('');
  const [useSrcDoc, setUseSrcDoc] = useState(false);
  const [textContent, setTextContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [bakingBlend, setBakingBlend] = useState(false);
  const [customControls, setCustomControls] = useState<VaultCustomControl[]>([]);
  const [showCustomControls, setShowCustomControls] = useState(true);

  // Universal stage zoom/pan for HTML iframes & Videos (works even on legacy HTML previews without built-in zoom!)
  // Supports TWO crisp modes for HTML previews:
  // 1) Native HD Camera Zoom (if iframe announces `vault:native-zoom-ready`, e.g. Live2D WebGL2 players):
  //    iframe stays 1:1 native resolution and receives `{ type: 'vault:set-view', zoom, resetPan }` directly!
  // 2) Generic Responsive HD Zoom (for all other HTML previews):
  //    zoom > 1 resizes the iframe layout box to (stageZoom*100)% instead of CSS transform:scale(),
  //    so WebGL/Canvas2D/SVG re-render at TRUE HD resolution with ZERO blurry bitmap stretching!
  const [stageZoom, setStageZoom] = useState(1);
  const [stagePan, setStagePan] = useState({ x: 0, y: 0 });
  const [panMode, setPanMode] = useState(false);
  const [nativeHtmlZoom, setNativeHtmlZoom] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [codeFontSize, setCodeFontSize] = useState(12);

  const stageOverlayRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const videoStageRef = useRef<HTMLDivElement>(null);
  const videoElRef = useRef<HTMLVideoElement>(null);
  const codeBoxRef = useRef<HTMLPreElement>(null);
  const [capturingVideoCover, setCapturingVideoCover] = useState(false);
  const [capturingHtmlCover, setCapturingHtmlCover] = useState(false);
  const pendingHtmlCoverRef = useRef<{
    reqId: string;
    resolve: (res: { base64?: string; error?: string }) => void;
  } | null>(null);
  const dragRef = useRef({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);

  const isPixelLikeHtml = asset.category === 'pixel' || asset.category === 'vfx';

  useEffect(() => {
    let cancelled = false;
    setMediaUrl('');
    setHtmlDoc('');
    setUseSrcDoc(false);
    setTextContent('');
    setPlaying(false);
    setProgress(0);
    setDuration(0);
    setStageZoom(1);
    setStagePan({ x: 0, y: 0 });
    setPanMode(false);
    setNativeHtmlZoom(false);
    setCustomControls([]);

    if (activeFile.kind === 'html') {
      const base = buildPreviewHttpUrl(previewBaseUrl, asset.id, activeFile.relPath);
      const url = base ? `${base}${base.includes('?') ? '&' : '?'}vault_preview=1` : '';
      setMediaUrl(url);
      // Prefetch HTML text (up to 6MB server-side) for seamless srcDoc fallback
      void (async () => {
        try {
          const res = await callAppTool<{ text?: string }>(app, 'app_read_file_data', {
            assetId: asset.id,
            relPath: activeFile.relPath,
            asText: true,
          });
          if (!cancelled && res.text) {
            setHtmlDoc(injectVaultHtmlBridge(res.text));
            if (!url) setUseSrcDoc(true);
          }
        } catch {
          // ignore
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    if (activeFile.kind === 'video') {
      const httpUrl = buildPreviewHttpUrl(previewBaseUrl, asset.id, activeFile.relPath);
      if (httpUrl) {
        setMediaUrl(httpUrl);
        return;
      }
    }

    if (activeFile.kind === 'audio' || activeFile.kind === 'video') {
      setLoading(true);
      void (async () => {
        try {
          const res = await callAppTool<{ mimeType: string; base64?: string }>(app, 'app_read_file_data', {
            assetId: asset.id,
            relPath: activeFile.relPath,
          });
          if (!cancelled && res.base64) {
            setMediaUrl(`data:${res.mimeType};base64,${res.base64}`);
          }
        } catch {
          // ignore
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    if (activeFile.kind === 'code') {
      setLoading(true);
      void (async () => {
        try {
          const res = await callAppTool<{ text?: string }>(app, 'app_read_file_data', {
            assetId: asset.id,
            relPath: activeFile.relPath,
            asText: true,
          });
          if (!cancelled) setTextContent(res.text || '');
        } catch {
          // ignore
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }
  }, [app, asset.id, activeFile.relPath, activeFile.kind, previewBaseUrl]);

  // Sync native HD camera zoom into iframes that support `vault:set-view`
  const postNativeView = (zoomVal: number, resetPan = false) => {
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'vault:set-view', zoom: zoomVal, resetPan },
        '*',
      );
    } catch {
      // ignore
    }
  };

  // Unified mouse-wheel zoom across HTML iframes (via injected postMessage bridge),
  // HTML pan overlay, Video stage, and Ctrl+Wheel on Code previews!
  useEffect(() => {
    if (activeFile.kind !== 'html') return;
    const onMessage = (e: MessageEvent) => {
      if (!e.data || !iframeRef.current || e.source !== iframeRef.current.contentWindow) return;
      if (e.data.type === 'vault:register-controls' && Array.isArray(e.data.controls)) {
        setCustomControls(e.data.controls as VaultCustomControl[]);
        return;
      }
      if (e.data.type === 'vault:cover-captured') {
        const pending = pendingHtmlCoverRef.current;
        if (pending && (!e.data.reqId || e.data.reqId === pending.reqId)) {
          pendingHtmlCoverRef.current = null;
          pending.resolve({
            base64: typeof e.data.base64 === 'string' ? e.data.base64 : undefined,
            error: typeof e.data.error === 'string' ? e.data.error : undefined,
          });
        }
        return;
      }
      if (e.data.type === 'vault:native-zoom-ready') {
        setNativeHtmlZoom(true);
        setPanMode(false);
        if (typeof e.data.zoom === 'number' && Number.isFinite(e.data.zoom)) {
          setStageZoom(clampSnapZoom(e.data.zoom));
        }
        return;
      }
      if (e.data.type === 'vault:view-changed' && typeof e.data.zoom === 'number') {
        setStageZoom(clampSnapZoom(e.data.zoom));
        return;
      }
      if (e.data.type !== 'vault:iframe-wheel') return;
      const deltaY = Number(e.data.deltaY) || 0;
      if (deltaY === 0) return;
      const factor = deltaY < 0 ? 1.15 : 1 / 1.15;
      setStageZoom((z) => {
        const next = clampSnapZoom(z * factor);
        if (nativeHtmlZoom) {
          postNativeView(next, next <= 1);
          setStagePan({ x: 0, y: 0 });
          setPanMode(false);
        } else if (next > 1) {
          setPanMode(true);
        } else {
          setStagePan({ x: 0, y: 0 });
          setPanMode(false);
        }
        return next;
      });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeFile.kind, nativeHtmlZoom]);

  useEffect(() => {
    const el: HTMLElement | null =
      activeFile.kind === 'html'
        ? stageOverlayRef.current
        : activeFile.kind === 'video'
          ? videoStageRef.current
          : activeFile.kind === 'code'
            ? codeBoxRef.current
            : null;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (activeFile.kind === 'code') {
        if (!e.ctrlKey) return;
        e.preventDefault();
        e.stopPropagation();
        setCodeFontSize((s) => Math.max(10, Math.min(20, s + (e.deltaY < 0 ? 1 : -1))));
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      setStageZoom((z) => {
        const next = clampSnapZoom(z * factor);
        if (next <= 1) {
          setStagePan({ x: 0, y: 0 });
          setPanMode(false);
        }
        return next;
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [activeFile.kind, panMode, stageZoom]);

  const applyStageZoom = (nextRaw: number) => {
    const next = clampSnapZoom(nextRaw);
    setStageZoom(next);
    if (activeFile.kind === 'html' && nativeHtmlZoom) {
      postNativeView(next, next <= 1);
      setStagePan({ x: 0, y: 0 });
      setPanMode(false);
      return;
    }
    if (next > 1) {
      setPanMode(true);
    } else {
      setStagePan({ x: 0, y: 0 });
      setPanMode(false);
    }
  };

  const resetStageView = () => {
    setStageZoom(1);
    setStagePan({ x: 0, y: 0 });
    setPanMode(false);
    if (activeFile.kind === 'html' && nativeHtmlZoom) {
      postNativeView(1, true);
    }
  };

  const onPanPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: stagePan.x,
      origY: stagePan.y,
    };
    setDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPanPointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current.active) return;
    setStagePan({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  };

  const onPanPointerUp = (e: React.PointerEvent) => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    setDragging(false);
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  if (activeFile.kind === 'html') {
    // 1. Native HD Zoom (e.g. Live2D WebGL2): keep iframe 1:1 native resolution (ZERO CSS stretch!).
    // 2. Generic HTML zoom < 1: enlarge virtual layout box (100%/z) and scale down cleanly to unwrap cramped HUDs.
    // 3. Generic HTML zoom > 1: resize the iframe box to (z * 100)% WITHOUT CSS transform:scale(),
    //    forcing Canvas/WebGL/SVG inside to re-render at TRUE HD resolution instead of stretching a blurry bitmap!
    const isZoomOut = !nativeHtmlZoom && stageZoom < 0.999;
    const isZoomInGeneric = !nativeHtmlZoom && stageZoom > 1.001;
    const iframeStyle: React.CSSProperties = isZoomOut
      ? {
          position: 'absolute',
          top: '50%',
          left: '50%',
          width: `${(100 / stageZoom).toFixed(2)}%`,
          height: `${(100 / stageZoom).toFixed(2)}%`,
          transform: `translate(-50%, -50%) scale(${stageZoom})`,
          transformOrigin: 'center center',
          border: 'none',
          background: '#070b14',
        }
      : isZoomInGeneric
        ? {
            position: 'absolute',
            top: '50%',
            left: '50%',
            width: `${(stageZoom * 100).toFixed(1)}%`,
            height: `${(stageZoom * 100).toFixed(1)}%`,
            transform: `translate(calc(-50% + ${Math.round(stagePan.x)}px), calc(-50% + ${Math.round(stagePan.y)}px))`,
            border: 'none',
            background: '#070b14',
          }
        : {
            width: '100%',
            height: '100%',
            border: 'none',
            background: '#070b14',
          };

    const showPanCapture = !nativeHtmlZoom && panMode && stageZoom > 1;

    const handleCaptureHtmlCover = async () => {
      const win = iframeRef.current?.contentWindow;
      if (!win || capturingHtmlCover) return;
      setCapturingHtmlCover(true);
      try {
        const reqId = `cover_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const captured = await new Promise<{ base64?: string; error?: string }>((resolve) => {
          const timer = window.setTimeout(() => {
            if (pendingHtmlCoverRef.current?.reqId === reqId) {
              pendingHtmlCoverRef.current = null;
              resolve({ error: '页面截图超时，请确认交互页已加载完成并包含画布' });
            }
          }, 3500);
          pendingHtmlCoverRef.current = {
            reqId,
            resolve: (res) => {
              window.clearTimeout(timer);
              resolve(res);
            },
          };
          try {
            win.postMessage({ type: 'vault:capture-cover', reqId }, '*');
          } catch {
            window.clearTimeout(timer);
            pendingHtmlCoverRef.current = null;
            resolve({ error: '无法向预览页发送截图指令' });
          }
        });

        if (!captured.base64) {
          onToast(captured.error || '未能捕获交互页画面');
          return;
        }
        const coverRel =
          asset.isLooseFile ||
          asset.files.some((f) => f.relPath.startsWith('gallery/') || f.relPath.startsWith('main/'))
            ? 'gallery/cover.png'
            : 'cover.png';
        const res = await callAppTool<{ asset: AssetItem; bootstrap: VaultBootstrap }>(
          app,
          'app_write_asset_files',
          {
            id: asset.id,
            files: [{ relPath: coverRel, base64: captured.base64 }],
            setPreviewFile: coverRel,
          },
        );
        if (res.bootstrap && onBootstrapUpdated) {
          onBootstrapUpdated(res.bootstrap, res.asset?.id);
        }
        onToast('已将当前交互预览画面设为素材封面（卡片缩略图已刷新）');
      } catch (e) {
        onToast(e instanceof Error ? e.message : '保存封面失败');
      } finally {
        setCapturingHtmlCover(false);
      }
    };

    return (
      <div className={`preview-stage-card ${fullscreen ? 'fullscreen' : ''}`}>
        <div className={`preview-stage-surface bg-dark ${isPixelLikeHtml && stageZoom > 1 ? 'pixelated' : ''}`}>
          {!useSrcDoc && mediaUrl ? (
            <iframe
              ref={iframeRef}
              key={`http-${iframeKey}`}
              src={mediaUrl}
              title={activeFile.name}
              sandbox="allow-scripts allow-same-origin allow-downloads"
              style={iframeStyle}
              onError={() => {
                if (htmlDoc) setUseSrcDoc(true);
              }}
            />
          ) : htmlDoc ? (
            <iframe
              ref={iframeRef}
              key={`doc-${iframeKey}`}
              srcDoc={htmlDoc}
              title={activeFile.name}
              sandbox="allow-scripts allow-downloads"
              style={iframeStyle}
            />
          ) : (
            <div style={{ padding: 18, textAlign: 'center', fontSize: 12, color: 'var(--text-secondary)' }}>
              正在载入实时预览...
            </div>
          )}

          {/* Drag-pan + wheel-zoom capture layer when zoomed in (>100%) */}
          {showPanCapture && (
            <div
              ref={stageOverlayRef}
              className="html-pan-overlay"
              style={{ cursor: dragging ? 'grabbing' : 'grab' }}
              onPointerDown={onPanPointerDown}
              onPointerMove={onPanPointerMove}
              onPointerUp={onPanPointerUp}
              onPointerCancel={onPanPointerUp}
              onDoubleClick={resetStageView}
              title="拖拽平移 · 滚轮继续缩放 · 双击重置 100%"
            />
          )}

          {stageZoom !== 1 && (
            <div className="stage-info-pill">
              {Math.round(stageZoom * 100)}%
              {nativeHtmlZoom
                ? ' · 高清镜头缩放（页内左键拖拽平移）'
                : stageZoom < 1
                  ? ' · 宽视野适配'
                  : showPanCapture
                    ? ' · 高清缩放 / 拖拽平移'
                    : ' · 页面交互中'}
            </div>
          )}

          <div className="stage-top-actions" onPointerDown={(e) => e.stopPropagation()}>
            {(mediaUrl || htmlDoc) && (
              <button
                type="button"
                className="stage-top-btn"
                disabled={capturingHtmlCover}
                onClick={() => void handleCaptureHtmlCover()}
                title="截取当前交互画布实时画面保存为素材卡片封面"
              >
                <Camera size={12} /> {capturingHtmlCover ? '截图中' : '设封面'}
              </button>
            )}
            {!fullscreen && onExpand && (
              <button type="button" className="stage-top-btn" onClick={onExpand}>
                <Maximize2 size={12} /> 放大预览
              </button>
            )}
          </div>
        </div>

        {/* Standard Custom Parameter Bridge (`vault:register-controls`) */}
        {customControls.length > 0 && showCustomControls && (
          <div className="stage-adaptive-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', width: '100%' }}>
              <span className="zone-label">
                <Sliders size={11} /> 专属参数
              </span>
              {customControls.map((ctrl) => {
                const dispatchCtrl = (val: number | string | boolean) => {
                  setCustomControls((prev) =>
                    prev.map((c) => (c.id === ctrl.id ? { ...c, value: val } : c)),
                  );
                  try {
                    iframeRef.current?.contentWindow?.postMessage(
                      { type: 'vault:control-change', id: ctrl.id, value: val },
                      '*',
                    );
                  } catch {
                    // ignore
                  }
                };

                if (ctrl.type === 'slider') {
                  const numVal = Number(ctrl.value ?? ctrl.min ?? 0);
                  return (
                    <label key={ctrl.id} className="morph-slider-pill">
                      <span>
                        {ctrl.label}: {Number(numVal.toFixed(2))}
                      </span>
                      <input
                        type="range"
                        min={ctrl.min ?? 0}
                        max={ctrl.max ?? 100}
                        step={ctrl.step ?? 1}
                        value={numVal}
                        onChange={(e) => dispatchCtrl(Number(e.target.value))}
                      />
                    </label>
                  );
                }
                if (ctrl.type === 'select' && ctrl.options) {
                  return (
                    <label key={ctrl.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
                      <span>{ctrl.label}</span>
                      <select
                        className="glass-select"
                        style={{ height: 22, fontSize: 11 }}
                        value={String(ctrl.value ?? '')}
                        onChange={(e) => dispatchCtrl(e.target.value)}
                      >
                        {ctrl.options.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  );
                }
                if (ctrl.type === 'toggle') {
                  const on = Boolean(ctrl.value);
                  return (
                    <button
                      key={ctrl.id}
                      type="button"
                      className={`tag-chip ${on ? 'active' : ''}`}
                      onClick={() => dispatchCtrl(!on)}
                    >
                      {ctrl.label}
                    </button>
                  );
                }
                if (ctrl.type === 'color') {
                  return (
                    <label key={ctrl.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
                      <span>{ctrl.label}</span>
                      <input
                        type="color"
                        value={String(ctrl.value || '#6384ff')}
                        onChange={(e) => dispatchCtrl(e.target.value)}
                        style={{ width: 22, height: 18, border: 'none', background: 'transparent' }}
                      />
                    </label>
                  );
                }
                return (
                  <button
                    key={ctrl.id}
                    type="button"
                    className="btn btn-sm"
                    style={{ height: 22, fontSize: 11 }}
                    onClick={() => dispatchCtrl(true)}
                  >
                    {ctrl.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="stage-toolbar stage-toolbar-nowrap">
          <div className="stage-scroll-row">
            {customControls.length > 0 && (
              <button
                type="button"
                className={`btn btn-sm ${showCustomControls ? 'btn-primary' : ''}`}
                onClick={() => setShowCustomControls((v) => !v)}
              >
                <Sliders size={11} /> 参数({customControls.length})
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => applyStageZoom(stageZoom / 1.25)}
              title="缩小画布（<100% 自动扩展虚拟视野，适合工具栏较多的网页）"
            >
              <ZoomOut size={11.5} />
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={resetStageView}
              title="点击恢复 100% 原始视野"
            >
              {Math.round(stageZoom * 100)}%
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => applyStageZoom(stageZoom * 1.25)}
              title="放大预览画布（所有交互 HTML 均支持）"
            >
              <ZoomIn size={11.5} />
            </button>
            {!nativeHtmlZoom && (
              <button
                type="button"
                className={`btn btn-sm ${Math.abs(stageZoom - 0.72) < 0.04 ? 'btn-primary' : ''}`}
                onClick={() => (Math.abs(stageZoom - 0.72) < 0.04 ? resetStageView() : applyStageZoom(0.72))}
                title="缩放到 72% 宽视野，防止狭小预览窗内底部控制栏遮挡素材"
              >
                宽视野
              </button>
            )}
            {!nativeHtmlZoom && stageZoom > 1 && (
              <button
                type="button"
                className={`btn btn-sm ${panMode ? 'btn-primary' : ''}`}
                onClick={() => setPanMode((v) => !v)}
                title={panMode ? '当前为拖拽平移模式，点击切回点击页面内按钮' : '当前为页面交互模式，点击开启拖拽平移'}
              >
                {panMode ? <Hand size={11} /> : <MousePointerClick size={11} />}
                {panMode ? '平移中' : '点选页内'}
              </button>
            )}
            {(stageZoom !== 1 || stagePan.x !== 0 || stagePan.y !== 0) && (
              <button type="button" className="btn btn-sm" onClick={resetStageView} title="重置缩放与位置">
                <RotateCcw size={11} />
              </button>
            )}
            {htmlDoc && mediaUrl && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setUseSrcDoc((v) => !v)}
                title="如果预览框为空白，可切换渲染通道"
              >
                {useSrcDoc ? '切本地通道' : '切内嵌通道'}
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={() => setIframeKey((k) => k + 1)} title="重新加载预览">
              <RefreshCw size={11.5} />
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onOpenLocal('default', activeFile.relPath)}>
              <ExternalLink size={11.5} /> 浏览器
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (activeFile.kind === 'video') {
    const fallbackVideoToData = async () => {
      if (mediaUrl.startsWith('data:')) return;
      try {
        const res = await callAppTool<{ mimeType: string; base64?: string }>(app, 'app_read_file_data', {
          assetId: asset.id,
          relPath: activeFile.relPath,
        });
        if (res.base64) setMediaUrl(`data:${res.mimeType};base64,${res.base64}`);
      } catch {
        // ignore
      }
    };

    const handleCaptureVideoCover = async () => {
      const video = videoElRef.current;
      if (!video || !video.videoWidth || !video.videoHeight || capturingVideoCover) {
        onToast('视频帧尚未就绪，请稍后再试');
        return;
      }
      setCapturingVideoCover(true);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('无法创建视频截帧画布');
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const base64 = canvas.toDataURL('image/png').split(',')[1] || '';
        if (!base64) throw new Error('视频截帧失败');
        const coverRel =
          asset.isLooseFile || asset.files.some((f) => f.relPath.startsWith('gallery/') || f.relPath.startsWith('main/'))
            ? 'gallery/cover.png'
            : 'cover.png';
        const res = await callAppTool<{ asset: AssetItem; bootstrap: VaultBootstrap }>(
          app,
          'app_write_asset_files',
          {
            id: asset.id,
            files: [{ relPath: coverRel, base64 }],
            setPreviewFile: coverRel,
          },
        );
        if (res.bootstrap && onBootstrapUpdated) {
          onBootstrapUpdated(res.bootstrap, res.asset?.id);
        }
        onToast('已截取当前视频帧设为素材封面');
      } catch (e) {
        onToast(e instanceof Error ? e.message : '截取视频封面失败');
      } finally {
        setCapturingVideoCover(false);
      }
    };

    return (
      <div className={`preview-stage-card ${fullscreen ? 'fullscreen' : ''}`}>
        <div
          ref={videoStageRef}
          className="preview-stage-surface bg-dark"
          style={{ cursor: stageZoom > 1 ? (dragging ? 'grabbing' : 'grab') : 'default' }}
          onPointerDown={stageZoom > 1 ? onPanPointerDown : undefined}
          onPointerMove={stageZoom > 1 ? onPanPointerMove : undefined}
          onPointerUp={stageZoom > 1 ? onPanPointerUp : undefined}
          onPointerCancel={stageZoom > 1 ? onPanPointerUp : undefined}
        >
          {mediaUrl ? (
            <video
              ref={videoElRef}
              src={mediaUrl}
              crossOrigin="anonymous"
              controls
              loop
              autoPlay
              muted
              onError={() => void fallbackVideoToData()}
              style={{
                maxWidth: '100%',
                maxHeight: '100%',
                objectFit: 'contain',
                transform:
                  stageZoom !== 1 || stagePan.x !== 0 || stagePan.y !== 0
                    ? `translate(${Math.round(stagePan.x)}px, ${Math.round(stagePan.y)}px) scale(${stageZoom})`
                    : undefined,
              }}
            />
          ) : (
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>载入视频预览中...</span>
          )}
          <div className="stage-top-actions" onPointerDown={(e) => e.stopPropagation()}>
            {mediaUrl && (
              <button
                type="button"
                className="stage-top-btn"
                disabled={capturingVideoCover}
                onClick={() => void handleCaptureVideoCover()}
                title="截取当前视频画面设为素材卡片封面"
              >
                <Camera size={12} /> {capturingVideoCover ? '截帧中' : '设封面'}
              </button>
            )}
            {!fullscreen && onExpand && (
              <button type="button" className="stage-top-btn" onClick={onExpand}>
                <Maximize2 size={12} /> 放大预览
              </button>
            )}
          </div>
        </div>
        <div className="stage-toolbar">
          <div className="stage-group">
            <button type="button" className="btn btn-sm" onClick={() => applyStageZoom(stageZoom / 1.25)}>
              <ZoomOut size={12} />
            </button>
            <button type="button" className="btn btn-sm" onClick={resetStageView} style={{ minWidth: 46 }}>
              {Math.round(stageZoom * 100)}%
            </button>
            <button type="button" className="btn btn-sm" onClick={() => applyStageZoom(stageZoom * 1.25)}>
              <ZoomIn size={12} />
            </button>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => onOpenLocal('default', activeFile.relPath)}>
            <ExternalLink size={12} /> 外部播放
          </button>
        </div>
      </div>
    );
  }

  if (activeFile.kind === 'audio') {
    const toggleAudio = () => {
      const el = audioRef.current;
      if (!el) return;
      if (el.paused) {
        void el.play();
        setPlaying(true);
      } else {
        el.pause();
        setPlaying(false);
      }
    };

    const fmt = (sec: number) => {
      const m = Math.floor(sec / 60);
      const s = Math.floor(sec % 60);
      return `${m}:${String(s).padStart(2, '0')}`;
    };

    const triggerPitchRandomizedBurst = () => {
      if (!mediaUrl) return;
      try {
        const inst = new Audio(mediaUrl);
        const rate = Number((0.9 + Math.random() * 0.2).toFixed(2));
        (inst as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = false;
        inst.playbackRate = rate;
        void inst.play();
      } catch {
        // ignore
      }
    };

    return (
      <div className={`preview-stage-card ${fullscreen ? 'fullscreen' : ''}`}>
        <div
          className="preview-stage-surface bg-glass"
          style={{ flexDirection: 'column', gap: 14, padding: '18px 22px' }}
        >
          <div className={`eq-bars ${playing ? 'playing' : ''}`}>
            <div className="eq-bar" />
            <div className="eq-bar" />
            <div className="eq-bar" />
            <div className="eq-bar" />
            <div className="eq-bar" />
            <div className="eq-bar" />
          </div>
          <div style={{ fontSize: 13.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Music size={15} style={{ color: 'var(--accent-text)' }} />
            {getSemanticFileLabel(activeFile, asset.slug, asset.fileLabels)}
          </div>
          {mediaUrl && (
            <audio
              ref={audioRef}
              src={mediaUrl}
              loop={loop}
              onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
              onEnded={() => setPlaying(false)}
            />
          )}
          <div style={{ width: '100%', maxWidth: 320, display: 'flex', alignItems: 'center', gap: 10 }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={toggleAudio} disabled={!mediaUrl}>
              {playing ? <Pause size={13} /> : <Play size={13} />}
            </button>
            <input
              type="range"
              min={0}
              max={duration || 1}
              step={0.01}
              value={progress}
              onChange={(e) => {
                const v = Number(e.target.value);
                setProgress(v);
                if (audioRef.current) audioRef.current.currentTime = v;
              }}
              style={{ flex: 1, accentColor: '#6384ff' }}
            />
            <span style={{ fontSize: 11, color: 'var(--text-secondary)', minWidth: 66, textAlign: 'right' }}>
              {fmt(progress)} / {fmt(duration)}
            </span>
          </div>
        </div>

        {siblingAudios.length > 1 && onSelectRelPath && (
          <div className="stage-adaptive-bar">
            <div className="pill-scroll" style={{ width: '100%' }}>
              {siblingAudios.map((af) => (
                <button
                  key={af.relPath}
                  type="button"
                  className={`tag-chip ${af.relPath === activeFile.relPath ? 'active' : ''}`}
                  onClick={() => onSelectRelPath(af.relPath)}
                >
                  {getSemanticFileLabel(af, asset.slug, asset.fileLabels)}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="stage-toolbar">
          <div className="stage-group">
            <button
              type="button"
              className={`btn btn-sm ${loop ? 'btn-primary' : ''}`}
              onClick={() => setLoop((v) => !v)}
            >
              <Repeat size={12} /> 循环试听
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!mediaUrl}
              onClick={triggerPitchRandomizedBurst}
              title="模拟游戏引擎 ±10% 随机音高连发播放（快速连点可测试听觉疲劳度）"
            >
              <Zap size={12} /> ±10% 连发测试
            </button>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => onOpenLocal('default', activeFile.relPath)}>
            <ExternalLink size={12} /> 系统播放器
          </button>
        </div>
      </div>
    );
  }

  if (activeFile.kind === 'blend') {
    const triggerBake = async () => {
      setBakingBlend(true);
      try {
        await onGenerateBlendPreview(activeFile.relPath);
      } finally {
        setBakingBlend(false);
      }
    };
    return (
      <div className={`preview-stage-card ${fullscreen ? 'fullscreen' : ''}`}>
        <div
          className="preview-stage-surface bg-glass"
          style={{ flexDirection: 'column', gap: 12, padding: 20, textAlign: 'center' }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 16,
              background: 'var(--accent-soft)',
              border: '1px solid var(--border-accent)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--accent-text)',
            }}
          >
            <Box size={26} />
          </div>
          <div style={{ fontSize: 13.5, fontWeight: 600 }}>{activeFile.name}</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', maxWidth: 300, lineHeight: 1.55 }}>
            可直接后台调用本机 Blender 导出配套 `.glb` 预览文件，生成后即可在插件里 360° 拖拽旋转查看。
          </div>
          <div className="stage-group">
            <button type="button" className="btn btn-primary" onClick={triggerBake} disabled={bakingBlend}>
              <Wand2 size={14} /> {bakingBlend ? '正在后台导出 3D 预览...' : '生成插件内 3D 预览'}
            </button>
            <button type="button" className="btn" onClick={() => onOpenLocal('blender', activeFile.relPath)}>
              <ExternalLink size={14} /> 用 Blender 打开
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (activeFile.kind === 'code') {
    return (
      <div className={`preview-stage-card ${fullscreen ? 'fullscreen' : ''}`}>
        <div style={{ position: 'relative', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <pre ref={codeBoxRef} className="code-preview-box" style={{ fontSize: codeFontSize }}>
            {loading ? '读取代码中...' : textContent || '(空文件)'}
          </pre>
          {!fullscreen && onExpand && (
            <button type="button" className="stage-expand-btn" onClick={onExpand}>
              <Maximize2 size={12} /> 放大看代码
            </button>
          )}
        </div>
        <div className="stage-toolbar">
          <div className="stage-group">
            <span style={{ color: 'var(--text-secondary)' }}>{activeFile.name}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setCodeFontSize((s) => Math.max(10, s - 1))}
              title="缩小字号"
            >
              A-
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setCodeFontSize((s) => Math.min(18, s + 1))}
              title="放大字号"
            >
              A+
            </button>
          </div>
          <div className="stage-group">
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                const ok = await copyTextReliably(app, textContent);
                onToast(ok ? '已复制代码内容' : '复制失败');
              }}
            >
              <Copy size={12} /> 复制代码
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onOpenLocal('default', activeFile.relPath)}>
              <ExternalLink size={12} /> 本地打开
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`preview-stage-card ${fullscreen ? 'fullscreen' : ''}`}>
      <div
        className="preview-stage-surface bg-glass"
        style={{ flexDirection: 'column', gap: 10, padding: 20, textAlign: 'center' }}
      >
        <div style={{ fontSize: 13.5, fontWeight: 600 }}>{activeFile.name}</div>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', maxWidth: 280, lineHeight: 1.5 }}>
          {activeFile.kind === 'live2d'
            ? 'Live2D 模型资产（如果目录里放入了立绘封面、GIF 或 MP4 动作录屏，切换上方文件即可直接预览）。'
            : '已收录原文件，可一键打开所在文件夹或使用默认程序查看。'}
        </div>
        <div className="stage-group">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onOpenLocal('folder', activeFile.relPath)}>
            <FolderOpen size={13} /> 打开文件夹
          </button>
          <button type="button" className="btn btn-sm" onClick={() => onOpenLocal('default', activeFile.relPath)}>
            <ExternalLink size={13} /> 默认程序打开
          </button>
        </div>
      </div>
    </div>
  );
};
