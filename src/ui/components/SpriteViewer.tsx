import React, { useEffect, useRef, useState } from 'react';
import { Film, Maximize2, Pause, Play, SkipBack, SkipForward, ZoomIn, ZoomOut } from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import type { SpriteConfig } from '../../shared/types.js';
import { callAppTool } from '../bridge.js';

interface Props {
  app: App;
  assetId: string;
  relPath: string;
  isPixelCategory: boolean;
  sprite: SpriteConfig;
  extraImageFiles: string[];
  fullscreen?: boolean;
  onExpand?: () => void;
  onSaveSprite: (relPath: string, next: SpriteConfig) => void;
}

type StageBg = 'checker' | 'dark' | 'light' | 'glass';

export const SpriteViewer: React.FC<Props> = ({
  app,
  assetId,
  relPath,
  isPixelCategory,
  sprite,
  extraImageFiles,
  fullscreen = false,
  onExpand,
  onSaveSprite,
}) => {
  const [imgUrl, setImgUrl] = useState('');
  const [imgDims, setImgDims] = useState<{ w: number; h: number } | null>(null);
  const [frameUrls, setFrameUrls] = useState<string[]>([]);
  const [bg, setBg] = useState<StageBg>('checker');
  const [zoom, setZoom] = useState<number>(1);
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

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgObjRef = useRef<HTMLImageElement | null>(null);
  const multiImgsRef = useRef<HTMLImageElement[]>([]);

  const isGif = relPath.toLowerCase().endsWith('.gif');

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

  // Strictly bind playback state to THIS file's per-file sprite config (never leaks across sibling images!)
  useEffect(() => {
    setAnimateMode(!isGif && Boolean(sprite.enabled));
    setCols(sprite.cols || 4);
    setRows(sprite.rows || 1);
    setFrameCount(sprite.frameCount || 0);
    setFps(sprite.fps || 8);
    setPixelated(sprite.pixelated ?? isPixelCategory);
    setUseMultiFiles(!isGif && Boolean(sprite.frameFiles && sprite.frameFiles.length >= 2));
    setFrameIdx(0);
    setZoom(1);
  }, [assetId, relPath, isPixelCategory, isGif, sprite.enabled, sprite.cols, sprite.rows, sprite.frameCount, sprite.fps, sprite.pixelated]);

  useEffect(() => {
    let cancelled = false;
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

  useEffect(() => {
    if (!animateMode) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const stageW = Math.max(240, stageSize.w);
    const stageH = Math.max(200, stageSize.h);
    canvas.width = stageW;
    canvas.height = stageH;
    ctx.clearRect(0, 0, stageW, stageH);
    ctx.imageSmoothingEnabled = !pixelated;

    if (useMultiFiles) {
      const im = multiImgsRef.current[frameIdx % Math.max(1, multiImgsRef.current.length)];
      if (!im || !im.naturalWidth) return;
      const baseScale = Math.min((stageW * 0.9) / im.naturalWidth, (stageH * 0.9) / im.naturalHeight);
      const s = baseScale * zoom;
      const dw = im.naturalWidth * s;
      const dh = im.naturalHeight * s;
      ctx.drawImage(im, Math.round((stageW - dw) / 2), Math.round((stageH - dh) / 2), Math.round(dw), Math.round(dh));
      return;
    }

    const im = imgObjRef.current;
    if (!im || !im.naturalWidth) return;
    const safeCols = Math.max(1, cols);
    const safeRows = Math.max(1, rows);
    const fw = im.naturalWidth / safeCols;
    const fh = im.naturalHeight / safeRows;
    const idx = frameIdx % totalFrames;
    const col = idx % safeCols;
    const row = Math.floor(idx / safeCols);

    const baseScale = Math.min((stageW * 0.9) / fw, (stageH * 0.9) / fh);
    const s = baseScale * zoom;
    const dw = fw * s;
    const dh = fh * s;

    ctx.drawImage(
      im,
      col * fw,
      row * fh,
      fw,
      fh,
      Math.round((stageW - dw) / 2),
      Math.round((stageH - dh) / 2),
      Math.round(dw),
      Math.round(dh),
    );
  }, [animateMode, frameIdx, cols, rows, totalFrames, zoom, pixelated, imgDims, useMultiFiles, frameUrls, stageSize]);

  const persistSprite = (overrides?: Partial<SpriteConfig>) => {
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

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.2 : -0.2;
    setZoom((z) => Math.max(0.5, Math.min(6, Number((z + delta).toFixed(2)))));
  };

  return (
    <div className={`preview-stage-card ${fullscreen ? 'fullscreen' : ''}`}>
      <div
        ref={stageRef}
        className={`preview-stage-surface bg-${bg}`}
        onWheel={handleWheel}
        onDoubleClick={() => {
          if (!fullscreen && onExpand) onExpand();
        }}
        title={fullscreen ? '滚轮缩放' : '双击或点右上角按钮放大全屏查看'}
      >
        {animateMode ? (
          <canvas
            ref={canvasRef}
            className={pixelated ? 'pixelated' : ''}
            style={{ width: '100%', height: '100%' }}
          />
        ) : imgUrl ? (
          <img
            src={imgUrl}
            alt={relPath}
            className={pixelated ? 'pixelated' : ''}
            style={{
              maxWidth: '94%',
              maxHeight: '94%',
              objectFit: 'contain',
              transform: `scale(${zoom})`,
              transition: 'transform 0.12s ease',
            }}
          />
        ) : (
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>载入图片中...</span>
        )}

        {imgDims && (
          <div
            style={{
              position: 'absolute',
              top: 8,
              left: 10,
              padding: '3px 8px',
              borderRadius: 7,
              fontSize: 11,
              background: 'var(--glass-bg-strong)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            {imgDims.w} × {imgDims.h}px
            {animateMode ? ` · 帧 ${frameIdx + 1}/${totalFrames}` : ` · ${Math.round(zoom * 100)}%`}
          </div>
        )}

        {!fullscreen && onExpand && (
          <button type="button" className="stage-expand-btn" onClick={onExpand}>
            <Maximize2 size={12} /> 放大预览
          </button>
        )}
      </div>

      <div className="stage-toolbar">
        <div className="stage-group">
          {!isGif && (
            <button
              type="button"
              className={`btn btn-sm ${animateMode ? 'btn-primary' : ''}`}
              title="仅针对当前选中的这张图片单独保存序列帧切片设置"
              onClick={() => {
                const next = !animateMode;
                setAnimateMode(next);
                persistSprite({ enabled: next });
              }}
            >
              <Film size={12} /> 单图切片播帧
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
            像素锐利
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
          >
            <ZoomOut size={12} />
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setZoom((z) => Math.min(6, Number((z + 0.25).toFixed(2))))}
          >
            <ZoomIn size={12} />
          </button>
        </div>

        <div className="stage-group">
          {(['checker', 'dark', 'light', 'glass'] as StageBg[]).map((mode) => (
            <button
              key={mode}
              type="button"
              className={`btn btn-sm ${bg === mode ? 'btn-primary' : ''}`}
              onClick={() => setBg(mode)}
            >
              {mode === 'checker' ? '透明格' : mode === 'dark' ? '黑底' : mode === 'light' ? '白底' : '雾底'}
            </button>
          ))}
        </div>
      </div>

      {animateMode && (
        <div className="stage-toolbar" style={{ paddingTop: 6 }}>
          <div className="stage-group">
            <button type="button" className="btn btn-sm" onClick={() => setPlaying((v) => !v)}>
              {playing ? <Pause size={12} /> : <Play size={12} />}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setPlaying(false);
                setFrameIdx((f) => (f - 1 + totalFrames) % totalFrames);
              }}
            >
              <SkipBack size={12} />
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setPlaying(false);
                setFrameIdx((f) => (f + 1) % totalFrames);
              }}
            >
              <SkipForward size={12} />
            </button>

            {extraImageFiles.length >= 2 && (
              <button
                type="button"
                className={`btn btn-sm ${useMultiFiles ? 'btn-primary' : ''}`}
                onClick={() => {
                  const next = !useMultiFiles;
                  setUseMultiFiles(next);
                  persistSprite({ frameFiles: next ? extraImageFiles : [] });
                }}
              >
                多图连播({extraImageFiles.length})
              </button>
            )}
          </div>

          <div className="stage-group" style={{ color: 'var(--text-secondary)' }}>
            {!useMultiFiles && (
              <>
                <span>列</span>
                <input
                  type="number"
                  min={1}
                  max={64}
                  className="mini-num-input"
                  value={cols}
                  onChange={(e) => setCols(Math.max(1, Number(e.target.value) || 1))}
                  onBlur={() => persistSprite({ cols })}
                />
                <span>行</span>
                <input
                  type="number"
                  min={1}
                  max={64}
                  className="mini-num-input"
                  value={rows}
                  onChange={(e) => setRows(Math.max(1, Number(e.target.value) || 1))}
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
              onChange={(e) => setFps(Math.max(1, Math.min(60, Number(e.target.value) || 8)))}
              onBlur={() => persistSprite({ fps })}
            />
          </div>
        </div>
      )}
    </div>
  );
};
