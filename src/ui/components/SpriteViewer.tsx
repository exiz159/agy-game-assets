import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Film,
  Layers,
  Maximize2,
  Palette,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import {
  format2DAnchors,
  getSemanticFileLabel,
  parse2DAnchors,
  type ParsedAnchor2D,
} from '../../shared/semanticLabels.js';
import type { AssetFileInfo, AssetItem, SpriteConfig, VaultBootstrap } from '../../shared/types.js';
import { callAppTool } from '../bridge.js';
import {
  applyPixelRecolorToCanvas,
  DEFAULT_PIXEL_RECOLOR,
  hasActivePixelRecolor,
  PixelRecolorPanel,
  serializeRecolorKey,
  type PixelRecolorState,
} from './PixelRecolorPanel.js';

interface Props {
  app: App;
  asset?: AssetItem;
  assetId: string;
  relPath: string;
  isPixelCategory: boolean;
  sprite: SpriteConfig;
  extraImageFiles: string[];
  siblingDeliverables?: AssetFileInfo[];
  onSelectRelPath?: (relPath: string) => void;
  fullscreen?: boolean;
  onExpand?: () => void;
  onSaveSprite: (relPath: string, next: SpriteConfig) => void;
  onUpdateSpecAnchors?: (nextAnchorsStr: string) => void;
  onBootstrapUpdated?: (bootstrap: VaultBootstrap, selectAssetId?: string) => void;
  onToast?: (msg: string) => void;
}

type StageBg = 'checker' | 'dark' | 'light' | 'glass';

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 14;
const PRESET_ANCHOR_NAMES = ['握把', '枪口', '中心', '底部', '打击点'];

export const SpriteViewer: React.FC<Props> = ({
  app,
  asset,
  assetId,
  relPath,
  isPixelCategory,
  sprite,
  extraImageFiles,
  siblingDeliverables = [],
  onSelectRelPath,
  fullscreen = false,
  onExpand,
  onSaveSprite,
  onUpdateSpecAnchors,
  onBootstrapUpdated,
  onToast,
}) => {
  const [imgUrl, setImgUrl] = useState('');
  const [imgDims, setImgDims] = useState<{ w: number; h: number } | null>(null);
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null);
  const [frameUrls, setFrameUrls] = useState<string[]>([]);
  const [bg, setBg] = useState<StageBg>('checker');
  const [fitMode, setFitMode] = useState<'fit' | 'actual'>('fit');
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [pixelated, setPixelated] = useState<boolean>(sprite.pixelated ?? isPixelCategory);

  const [animateMode, setAnimateMode] = useState<boolean>(Boolean(sprite.enabled));
  const [useMultiFiles, setUseMultiFiles] = useState<boolean>(
    Boolean(sprite.frameFiles && sprite.frameFiles.length >= 2),
  );
  const [cols, setCols] = useState<number>(sprite.cols || 4);
  const [rows, setRows] = useState<number>(sprite.rows || 1);
  const [frameCount, setFrameCount] = useState<number>(sprite.frameCount || 0);
  const [fps, setFps] = useState<number>(sprite.fps || 8);
  const [playing, setPlaying] = useState<boolean>(true);
  const [frameIdx, setFrameIdx] = useState<number>(0);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 420, h: 310 });

  // 2D Anchor Crosshair Overlay & Interactive Calibration
  const [showAnchors, setShowAnchors] = useState(false);
  const [pickingAnchorName, setPickingAnchorName] = useState<string>('');

  // Live Pixel Recolor State (persisted across sibling action switches within same asset!)
  const [showRecolorDrawer, setShowRecolorDrawer] = useState(false);
  const [recolorState, setRecolorState] = useState<PixelRecolorState>(DEFAULT_PIXEL_RECOLOR);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgObjRef = useRef<HTMLImageElement | null>(null);
  const multiImgsRef = useRef<HTMLImageElement[]>([]);
  const recolorCacheRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
    moved: false,
  });
  const saveTimerRef = useRef<number | null>(null);

  const isGif = relPath.toLowerCase().endsWith('.gif');
  const parsedAnchors: ParsedAnchor2D[] = useMemo(
    () => parse2DAnchors(asset?.spec?.anchors),
    [asset?.spec?.anchors],
  );

  // Reset recolor state when switching to a completely different asset
  useEffect(() => {
    setRecolorState(DEFAULT_PIXEL_RECOLOR);
    setPickingAnchorName('');
    recolorCacheRef.current = null;
  }, [assetId]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 20 && rect.height > 20) {
        setStageSize({ w: Math.floor(rect.width), h: Math.floor(rect.height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      setZoom((z) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((z * factor).toFixed(3)))));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setAnimateMode(!isGif && Boolean(sprite.enabled));
    setCols(sprite.cols || 4);
    setRows(sprite.rows || 1);
    setFrameCount(sprite.frameCount || 0);
    setFps(sprite.fps || 8);
    setPixelated(sprite.pixelated ?? isPixelCategory);
    setUseMultiFiles(!isGif && Boolean(sprite.frameFiles && sprite.frameFiles.length >= 2));
    setFrameIdx(0);
    setFitMode('fit');
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [
    assetId,
    relPath,
    isPixelCategory,
    isGif,
    sprite.enabled,
    sprite.cols,
    sprite.rows,
    sprite.frameCount,
    sprite.fps,
    sprite.pixelated,
  ]);

  useEffect(() => {
    let cancelled = false;
    imgObjRef.current = null;
    recolorCacheRef.current = null;
    setLoadedImg(null);
    setImgUrl('');
    setImgDims(null);

    const load = async () => {
      try {
        const res = await callAppTool<{ mimeType: string; base64?: string }>(app, 'app_read_file_data', {
          assetId,
          relPath,
        });
        if (cancelled || !res.base64) return;
        const dataUrl = `data:${res.mimeType};base64,${res.base64}`;
        setImgUrl(dataUrl);
        const im = new Image();
        im.onload = () => {
          if (!cancelled) {
            imgObjRef.current = im;
            setLoadedImg(im);
            setImgDims({ w: im.naturalWidth, h: im.naturalHeight });
          }
        };
        im.src = dataUrl;
      } catch {
        // ignore
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [app, assetId, relPath]);

  useEffect(() => {
    if (!useMultiFiles || extraImageFiles.length < 2) {
      setFrameUrls([]);
      multiImgsRef.current = [];
      return;
    }
    let cancelled = false;
    const loadAll = async () => {
      const urls: string[] = [];
      const imgs: HTMLImageElement[] = [];
      for (const f of extraImageFiles.slice(0, 32)) {
        try {
          const res = await callAppTool<{ mimeType: string; base64?: string }>(app, 'app_read_file_data', {
            assetId,
            relPath: f,
          });
          if (cancelled || !res.base64) return;
          const u = `data:${res.mimeType};base64,${res.base64}`;
          urls.push(u);
          const im = new Image();
          await new Promise<void>((resolve) => {
            im.onload = () => resolve();
            im.onerror = () => resolve();
            im.src = u;
          });
          imgs.push(im);
        } catch {
          // ignore
        }
      }
      if (!cancelled) {
        setFrameUrls(urls);
        multiImgsRef.current = imgs;
      }
    };
    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [app, assetId, useMultiFiles, extraImageFiles]);

  const totalFrames = useMultiFiles
    ? Math.max(1, frameUrls.length)
    : Math.max(1, frameCount > 0 ? Math.min(frameCount, cols * rows) : cols * rows);

  useEffect(() => {
    if (!animateMode || !playing || totalFrames <= 1) return;
    const interval = Math.max(16, Math.round(1000 / Math.max(1, fps)));
    const timer = window.setInterval(() => {
      setFrameIdx((prev) => (prev + 1) % totalFrames);
    }, interval);
    return () => window.clearInterval(timer);
  }, [animateMode, playing, fps, totalFrames]);

  const computeBaseScale = (w: number, h: number): number => {
    if (fitMode === 'actual') return 1;
    const availW = Math.max(80, stageSize.w * 0.88);
    const availH = Math.max(80, stageSize.h * 0.88);
    const rawFit = Math.min(availW / Math.max(1, w), availH / Math.max(1, h));
    if (pixelated && rawFit >= 1) {
      return Math.max(1, Math.min(16, Math.floor(rawFit)));
    }
    return Math.min(8, rawFit);
  };

  const recolorActive = !isGif && hasActivePixelRecolor(recolorState);
  const useCanvasRenderer = animateMode || recolorActive;

  // Compute current logical frame dimensions & draw rect on stage (used by both Canvas draw & 2D Anchor Overlay!)
  const frameDrawMetrics = useMemo(() => {
    if (!imgDims) return null;
    const stageW = Math.max(240, stageSize.w);
    const stageH = Math.max(200, stageSize.h);
    let fw = imgDims.w;
    let fh = imgDims.h;
    if (animateMode && !useMultiFiles) {
      fw = imgDims.w / Math.max(1, cols);
      fh = imgDims.h / Math.max(1, rows);
    } else if (animateMode && useMultiFiles && multiImgsRef.current[frameIdx]) {
      fw = multiImgsRef.current[frameIdx].naturalWidth || imgDims.w;
      fh = multiImgsRef.current[frameIdx].naturalHeight || imgDims.h;
    }
    const baseScale = computeBaseScale(fw, fh);
    const effScale = baseScale * zoom;
    const dw = fw * effScale;
    const dh = fh * effScale;
    const left = (stageSize.w - dw) / 2 + pan.x;
    const top = (stageSize.h - dh) / 2 + pan.y;
    return { stageW, stageH, fw, fh, effScale, dw, dh, left, top };
  }, [imgDims, stageSize, animateMode, useMultiFiles, cols, rows, frameIdx, zoom, pan, fitMode, pixelated]);

  useEffect(() => {
    if (!useCanvasRenderer) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = pixelated ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    const stageW = Math.max(120, stageSize.w);
    const stageH = Math.max(120, stageSize.h);
    canvas.width = Math.round(stageW * dpr);
    canvas.height = Math.round(stageH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, stageW, stageH);
    ctx.imageSmoothingEnabled = !pixelated;

    const getSourceDrawable = (im: HTMLImageElement): CanvasImageSource => {
      if (!recolorActive) return im;
      const cacheKey = `${im.src.length}:${relPath}:${serializeRecolorKey(recolorState)}`;
      if (recolorCacheRef.current && recolorCacheRef.current.key === cacheKey) {
        return recolorCacheRef.current.canvas;
      }
      const recolored = applyPixelRecolorToCanvas(im, recolorState);
      recolorCacheRef.current = { key: cacheKey, canvas: recolored };
      return recolored;
    };

    if (animateMode && useMultiFiles) {
      const im = multiImgsRef.current[frameIdx % Math.max(1, multiImgsRef.current.length)];
      if (!im || !im.naturalWidth) return;
      const src = getSourceDrawable(im);
      const baseScale = computeBaseScale(im.naturalWidth, im.naturalHeight);
      const s = baseScale * zoom;
      const dw = im.naturalWidth * s;
      const dh = im.naturalHeight * s;
      ctx.drawImage(
        src,
        Math.round((stageW - dw) / 2 + pan.x),
        Math.round((stageH - dh) / 2 + pan.y),
        Math.round(dw),
        Math.round(dh),
      );
      return;
    }

    const im = imgObjRef.current;
    if (!im || !im.naturalWidth) return;
    const src = getSourceDrawable(im);

    if (!animateMode) {
      const baseScale = computeBaseScale(im.naturalWidth, im.naturalHeight);
      const s = baseScale * zoom;
      const dw = im.naturalWidth * s;
      const dh = im.naturalHeight * s;
      ctx.drawImage(
        src,
        Math.round((stageW - dw) / 2 + pan.x),
        Math.round((stageH - dh) / 2 + pan.y),
        Math.round(dw),
        Math.round(dh),
      );
      return;
    }

    const safeCols = Math.max(1, cols);
    const safeRows = Math.max(1, rows);
    const fw = im.naturalWidth / safeCols;
    const fh = im.naturalHeight / safeRows;
    const idx = frameIdx % totalFrames;
    const col = idx % safeCols;
    const row = Math.floor(idx / safeCols);

    const baseScale = computeBaseScale(fw, fh);
    const s = baseScale * zoom;
    const dw = fw * s;
    const dh = fh * s;

    ctx.drawImage(
      src,
      col * fw,
      row * fh,
      fw,
      fh,
      Math.round((stageW - dw) / 2 + pan.x),
      Math.round((stageH - dh) / 2 + pan.y),
      Math.round(dw),
      Math.round(dh),
    );
  }, [
    useCanvasRenderer,
    animateMode,
    recolorActive,
    recolorState,
    relPath,
    frameIdx,
    cols,
    rows,
    totalFrames,
    zoom,
    pan,
    fitMode,
    pixelated,
    imgDims,
    loadedImg,
    useMultiFiles,
    frameUrls,
    stageSize,
  ]);

  const persistSprite = (overrides?: Partial<SpriteConfig>) => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    onSaveSprite(relPath, {
      enabled: overrides?.enabled ?? animateMode,
      cols: overrides?.cols ?? cols,
      rows: overrides?.rows ?? rows,
      frameCount: overrides?.frameCount ?? frameCount,
      fps: overrides?.fps ?? fps,
      scale: sprite.scale || 4,
      pixelated: overrides?.pixelated ?? pixelated,
      frameFiles:
        overrides?.frameFiles !== undefined ? overrides.frameFiles : useMultiFiles ? extraImageFiles : undefined,
    });
  };

  const schedulePersistSprite = (overrides: Partial<SpriteConfig>) => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      persistSprite(overrides);
    }, 300);
  };

  const resetView = () => {
    setFitMode('fit');
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const toggleFitActual = () => {
    setFitMode((m) => (m === 'fit' ? 'actual' : 'fit'));
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const stepZoom = (dir: 1 | -1) => {
    const factor = dir > 0 ? 1.3 : 1 / 1.3;
    setZoom((z) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((z * factor).toFixed(3)))));
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if (pickingAnchorName && frameDrawMetrics && stageRef.current && onUpdateSpecAnchors) {
      const rect = stageRef.current.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const clickY = e.clientY - rect.top;
      const px = Math.max(
        0,
        Math.min(Math.round(frameDrawMetrics.fw), Math.round((clickX - frameDrawMetrics.left) / frameDrawMetrics.effScale)),
      );
      const py = Math.max(
        0,
        Math.min(Math.round(frameDrawMetrics.fh), Math.round((clickY - frameDrawMetrics.top) / frameDrawMetrics.effScale)),
      );
      const nextList = parsedAnchors.filter((a) => a.name !== pickingAnchorName);
      nextList.push({ name: pickingAnchorName, x: px, y: py });
      const formatted = format2DAnchors(nextList);
      onUpdateSpecAnchors(formatted);
      onToast?.(`已标定锚点「${pickingAnchorName}」→ [${px}, ${py}]`);
      setPickingAnchorName('');
      return;
    }

    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
      moved: false,
    };
    setDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragRef.current.moved = true;
    setPan({ x: dragRef.current.origX + dx, y: dragRef.current.origY + dy });
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    setDragging(false);
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const staticBaseScale = imgDims ? computeBaseScale(imgDims.w, imgDims.h) : 1;
  const staticEffectiveScale = staticBaseScale * zoom;
  const displayScaleLabel = imgDims
    ? animateMode
      ? `${Math.round(zoom * 100)}%`
      : staticEffectiveScale >= 1.5
        ? `${Number(staticEffectiveScale.toFixed(1))}×`
        : `${Math.round(staticEffectiveScale * 100)}%`
    : `${Math.round(zoom * 100)}%`;

  const isViewModified = zoom !== 1 || pan.x !== 0 || pan.y !== 0 || fitMode !== 'fit';

  return (
    <div className={`preview-stage-card ${fullscreen ? 'fullscreen' : ''}`}>
      {/* Zone 1: 2D / Pixel Stage */}
      <div
        ref={stageRef}
        className={`preview-stage-surface bg-${bg}`}
        style={{
          cursor: pickingAnchorName ? 'crosshair' : dragging ? 'grabbing' : 'grab',
          userSelect: 'none',
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={() => {
          if (dragRef.current.moved || pickingAnchorName) return;
          if (isViewModified) {
            resetView();
          } else if (!fullscreen && onExpand) {
            onExpand();
          }
        }}
        title={
          pickingAnchorName
            ? `点击画面任意像素标定「${pickingAnchorName}」锚点坐标`
            : isViewModified
              ? '滚轮缩放 · 拖拽平移 · 双击重置视角'
              : fullscreen
                ? '滚轮缩放 · 拖拽平移'
                : '滚轮缩放 · 拖拽平移 · 双击放大全屏'
        }
      >
        {useCanvasRenderer ? (
          <canvas
            ref={canvasRef}
            className={pixelated ? 'pixelated' : ''}
            style={{ width: '100%', height: '100%', pointerEvents: 'none' }}
          />
        ) : imgUrl ? (
          <img
            src={imgUrl}
            alt={relPath}
            draggable={false}
            className={pixelated ? 'pixelated' : ''}
            style={
              imgDims
                ? {
                    width: `${Math.max(1, Math.round(imgDims.w * staticEffectiveScale))}px`,
                    height: `${Math.max(1, Math.round(imgDims.h * staticEffectiveScale))}px`,
                    maxWidth: 'none',
                    maxHeight: 'none',
                    transform: `translate(${Math.round(pan.x)}px, ${Math.round(pan.y)}px)`,
                    pointerEvents: 'none',
                    flexShrink: 0,
                  }
                : {
                    maxWidth: '90%',
                    maxHeight: '90%',
                    objectFit: 'contain',
                    pointerEvents: 'none',
                  }
            }
          />
        ) : (
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>载入图片中...</span>
        )}

        {/* Visual Frame Box & 2D Anchor Crosshair Overlay */}
        {showAnchors && frameDrawMetrics && (
          <>
            <div
              className="sprite-frame-outline"
              style={{
                left: `${Math.round(frameDrawMetrics.left)}px`,
                top: `${Math.round(frameDrawMetrics.top)}px`,
                width: `${Math.round(frameDrawMetrics.dw)}px`,
                height: `${Math.round(frameDrawMetrics.dh)}px`,
              }}
            />
            {parsedAnchors.map((anc) => {
              const ax = Math.round(frameDrawMetrics.left + anc.x * frameDrawMetrics.effScale);
              const ay = Math.round(frameDrawMetrics.top + anc.y * frameDrawMetrics.effScale);
              return (
                <div
                  key={anc.name}
                  className="anchor-2d-crosshair"
                  style={{ left: `${ax}px`, top: `${ay}px` }}
                >
                  <span className="anchor-2d-tag">
                    {anc.name} [{anc.x},{anc.y}]
                  </span>
                </div>
              );
            })}
          </>
        )}

        {pickingAnchorName && (
          <div
            style={{
              position: 'absolute',
              top: 8,
              left: 10,
              padding: '3px 9px',
              borderRadius: 8,
              background: 'rgba(245, 158, 11, 0.92)',
              color: '#0f172a',
              fontSize: 11,
              fontWeight: 600,
              pointerEvents: 'none',
            }}
          >
            请点击画面标定「{pickingAnchorName}」像素坐标...
          </div>
        )}

        {imgDims && (
          <div className="stage-info-pill">
            {animateMode && frameDrawMetrics
              ? `单帧 ${Math.round(frameDrawMetrics.fw)}×${Math.round(frameDrawMetrics.fh)}px (原图 ${imgDims.w}×${imgDims.h})`
              : `${imgDims.w} × ${imgDims.h}px`}
            {animateMode ? ` · 帧 ${frameIdx + 1}/${totalFrames}` : ''}
            {' · '}
            {displayScaleLabel}
            {fitMode === 'actual' ? ' (1:1)' : ''}
            {recolorActive ? ' · 预览换色中' : ''}
          </div>
        )}

        {!fullscreen && onExpand && (
          <button
            type="button"
            className="stage-expand-btn"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onExpand();
            }}
          >
            <Maximize2 size={12} /> 放大预览
          </button>
        )}
      </div>

      {/* Zone 2: Multi-Action / Sibling Deliverable Switcher (auto-hidden on single-image assets!) */}
      {siblingDeliverables.length > 1 && onSelectRelPath && (
        <div className="stage-adaptive-bar">
          <div className="pill-scroll" style={{ width: '100%' }}>
            <span className="zone-label">
              <Layers size={11} /> 动作/部件
            </span>
            {siblingDeliverables.map((sf) => {
              const label = getSemanticFileLabel(sf, asset?.slug, asset?.fileLabels);
              const sfCfg = asset?.spriteMap?.[sf.relPath];
              const framesCnt =
                sfCfg?.enabled && (sfCfg.cols > 1 || sfCfg.rows > 1)
                  ? sfCfg.frameCount > 0
                    ? sfCfg.frameCount
                    : sfCfg.cols * sfCfg.rows
                  : 0;
              return (
                <button
                  key={sf.relPath}
                  type="button"
                  className={`tag-chip ${sf.relPath === relPath ? 'active' : ''}`}
                  onClick={() => onSelectRelPath(sf.relPath)}
                  title={`${sf.relPath}${sf.width && sf.height ? ` (${sf.width}×${sf.height})` : ''}`}
                >
                  <span>{label}</span>
                  {framesCnt > 1 && <span className="chip-cnt">{framesCnt}帧</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Zone 3: Frame Timeline Scrubber & Slice Config (shown only when animateMode is active) */}
      {animateMode && (
        <div className="stage-timeline-bar">
          <div className="timeline-scrubber-row">
            <button type="button" className="btn btn-sm" onClick={() => setPlaying((v) => !v)}>
              {playing ? <Pause size={11.5} /> : <Play size={11.5} />}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setPlaying(false);
                setFrameIdx((f) => (f - 1 + totalFrames) % totalFrames);
              }}
            >
              <SkipBack size={11.5} />
            </button>
            <input
              type="range"
              min={0}
              max={Math.max(0, totalFrames - 1)}
              step={1}
              value={frameIdx % totalFrames}
              onChange={(e) => {
                setPlaying(false);
                setFrameIdx(Number(e.target.value));
              }}
              style={{ flex: 1, accentColor: '#6384ff', height: 4 }}
              title="拖拽逐帧检查像素对齐与动作连贯度"
            />
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setPlaying(false);
                setFrameIdx((f) => (f + 1) % totalFrames);
              }}
            >
              <SkipForward size={11.5} />
            </button>

            <div className="stage-group" style={{ color: 'var(--text-secondary)', fontSize: 11 }}>
              {!useMultiFiles && (
                <>
                  <span>列</span>
                  <input
                    type="number"
                    min={1}
                    max={64}
                    className="mini-num-input"
                    value={cols}
                    onChange={(e) => {
                      const next = Math.max(1, Math.min(64, Number(e.target.value) || 1));
                      setCols(next);
                      schedulePersistSprite({ cols: next });
                    }}
                    onBlur={() => persistSprite({ cols })}
                  />
                  <span>行</span>
                  <input
                    type="number"
                    min={1}
                    max={64}
                    className="mini-num-input"
                    value={rows}
                    onChange={(e) => {
                      const next = Math.max(1, Math.min(64, Number(e.target.value) || 1));
                      setRows(next);
                      schedulePersistSprite({ rows: next });
                    }}
                    onBlur={() => persistSprite({ rows })}
                  />
                </>
              )}
              <span>FPS</span>
              <input
                type="number"
                min={1}
                max={60}
                className="mini-num-input"
                value={fps}
                onChange={(e) => {
                  const next = Math.max(1, Math.min(60, Number(e.target.value) || 8));
                  setFps(next);
                  schedulePersistSprite({ fps: next });
                }}
                onBlur={() => persistSprite({ fps })}
              />
            </div>
          </div>
        </div>
      )}

      {/* Zone 4: Environment, Anchor Crosshair Calibration & Pixel Recolor Toolbar */}
      <div className="stage-toolbar">
        <div className="stage-group">
          {!isGif && (
            <button
              type="button"
              className={`btn btn-sm ${animateMode ? 'btn-primary' : ''}`}
              title="开启/关闭当前图片的序列帧切片播放"
              onClick={() => {
                const next = !animateMode;
                setAnimateMode(next);
                setZoom(1);
                setPan({ x: 0, y: 0 });
                persistSprite({ enabled: next });
              }}
            >
              <Film size={11.5} /> 切片
            </button>
          )}
          <button
            type="button"
            className={`btn btn-sm ${pixelated ? 'btn-primary' : ''}`}
            onClick={() => {
              const next = !pixelated;
              setPixelated(next);
              persistSprite({ pixelated: next });
            }}
          >
            锐利
          </button>
          <button type="button" className="btn btn-sm" onClick={() => stepZoom(-1)} title="缩小">
            <ZoomOut size={11.5} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={resetView}
            title="重置居中"
            style={{ minWidth: 42 }}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" className="btn btn-sm" onClick={() => stepZoom(1)} title="放大">
            <ZoomIn size={11.5} />
          </button>
          <button
            type="button"
            className={`btn btn-sm ${fitMode === 'actual' ? 'btn-primary' : ''}`}
            onClick={toggleFitActual}
            title="切换 1:1 原始像素与适应舞台"
          >
            {fitMode === 'actual' ? '适应' : '1:1'}
          </button>
          {isViewModified && (
            <button type="button" className="btn btn-sm" onClick={resetView} title="重置缩放与平移">
              <RotateCcw size={11} />
            </button>
          )}
          {onUpdateSpecAnchors && (
            <button
              type="button"
              className={`btn btn-sm ${showAnchors ? 'btn-primary' : ''}`}
              onClick={() => {
                setShowAnchors((v) => !v);
                setPickingAnchorName('');
              }}
              title="叠显单帧边框与关键锚点准星，支持点击画面直接拾取像素坐标"
            >
              <Crosshair size={11.5} /> 锚点{parsedAnchors.length > 0 ? `(${parsedAnchors.length})` : ''}
            </button>
          )}
        </div>

        <div className="stage-group">
          {(['checker', 'dark', 'light', 'glass'] as StageBg[]).map((mode) => (
            <button
              key={mode}
              type="button"
              className={`btn btn-sm ${bg === mode ? 'btn-primary' : ''}`}
              onClick={() => setBg(mode)}
            >
              {mode === 'checker' ? '格' : mode === 'dark' ? '黑' : mode === 'light' ? '白' : '雾'}
            </button>
          ))}
          {!isGif && asset && (
            <button
              type="button"
              className={`btn btn-sm ${showRecolorDrawer || recolorActive ? 'btn-primary' : ''}`}
              onClick={() => setShowRecolorDrawer((v) => !v)}
              title="打开无损色板替换与局部色相换色台（支持一键另存为新配色变体）"
            >
              <Palette size={11.5} /> 换色
            </button>
          )}
        </div>
      </div>

      {/* Anchor Calibration Quick Bar when Anchor Overlay is Toggled On */}
      {showAnchors && onUpdateSpecAnchors && (
        <div className="stage-adaptive-bar" style={{ justifyContent: 'space-between', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', fontSize: 11 }}>
            <span style={{ color: 'var(--text-muted)' }}>点击拾取坐标：</span>
            {PRESET_ANCHOR_NAMES.map((aName) => (
              <button
                key={aName}
                type="button"
                className={`tag-chip ${pickingAnchorName === aName ? 'active' : ''}`}
                style={{ padding: '1.5px 7px', fontSize: 11 }}
                onClick={() => setPickingAnchorName((cur) => (cur === aName ? '' : aName))}
              >
                + {aName}
              </button>
            ))}
          </div>
          {parsedAnchors.length > 0 && (
            <button
              type="button"
              className="btn btn-sm"
              style={{ height: 21, fontSize: 10.5 }}
              onClick={() => {
                onUpdateSpecAnchors('');
                onToast?.('已清空 2D 锚点标定');
              }}
            >
              清空锚点
            </button>
          )}
        </div>
      )}

      {/* Expandable Pixel Recolor & Variant Saving Drawer */}
      {showRecolorDrawer && asset && (
        <PixelRecolorPanel
          app={app}
          asset={asset}
          currentImage={loadedImg}
          siblingImageRels={
            siblingDeliverables.length > 0 ? siblingDeliverables.map((s) => s.relPath) : [relPath]
          }
          state={recolorState}
          onChange={setRecolorState}
          onClose={() => setShowRecolorDrawer(false)}
          onBootstrapUpdated={onBootstrapUpdated}
          onToast={onToast}
        />
      )}
    </div>
  );
};
