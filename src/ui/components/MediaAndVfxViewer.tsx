import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  Copy,
  ExternalLink,
  FolderOpen,
  Maximize2,
  Music,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type { App } from '@modelcontextprotocol/ext-apps';
import type { AssetFileInfo, AssetItem } from '../../shared/types.js';
import { buildPreviewHttpUrl, callAppTool, copyTextReliably } from '../bridge.js';

interface Props {
  app: App;
  asset: AssetItem;
  activeFile: AssetFileInfo;
  previewBaseUrl: string;
  fullscreen?: boolean;
  onExpand?: () => void;
  onGenerateBlendPreview: (blendRelPath: string) => Promise<void>;
  onOpenLocal: (mode: 'folder' | 'default' | 'blender' | 'godot', relPath?: string) => void;
  onToast: (msg: string) => void;
}

export const MediaAndVfxViewer: React.FC<Props> = ({
  app,
  asset,
  activeFile,
  previewBaseUrl,
  fullscreen = false,
  onExpand,
  onGenerateBlendPreview,
  onOpenLocal,
  onToast,
}) => {
  const [mediaUrl, setMediaUrl] = useState('');
  const [htmlDoc, setHtmlDoc] = useState('');
  const [useSrcDoc, setUseSrcDoc] = useState(false);
  const [textContent, setTextContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [bakingBlend, setBakingBlend] = useState(false);

  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setMediaUrl('');
    setHtmlDoc('');
    setUseSrcDoc(false);
    setTextContent('');
    setPlaying(false);
    setProgress(0);
    setDuration(0);

    if (activeFile.kind === 'html') {
      const url = buildPreviewHttpUrl(previewBaseUrl, asset.id, activeFile.relPath);
      setMediaUrl(url);
      // Also prefetch HTML text so user can switch to inline srcDoc if needed or if localhost port is unavailable
      void (async () => {
        try {
          const res = await callAppTool<{ text?: string }>(app, 'app_read_file_data', {
            assetId: asset.id,
            relPath: activeFile.relPath,
            asText: true,
          });
          if (!cancelled && res.text) {
            setHtmlDoc(res.text);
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

  if (activeFile.kind === 'html') {
    return (
      <div className={`preview-stage-card ${fullscreen ? 'fullscreen' : ''}`}>
        <div className="preview-stage-surface bg-dark">
          {!useSrcDoc && mediaUrl ? (
            <iframe
              key={`http-${iframeKey}`}
              src={mediaUrl}
              title={activeFile.name}
              sandbox="allow-scripts allow-same-origin allow-downloads"
              style={{ width: '100%', height: '100%', border: 'none', background: '#070b14' }}
            />
          ) : htmlDoc ? (
            <iframe
              key={`doc-${iframeKey}`}
              srcDoc={htmlDoc}
              title={activeFile.name}
              sandbox="allow-scripts allow-downloads"
              style={{ width: '100%', height: '100%', border: 'none', background: '#070b14' }}
            />
          ) : (
            <div style={{ padding: 18, textAlign: 'center', fontSize: 12, color: 'var(--text-secondary)' }}>
              正在载入实时预览...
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
            <Sparkles size={13} style={{ color: 'var(--accent-text)' }} />
            <span style={{ color: 'var(--text-secondary)' }}>实时交互预览</span>
          </div>
          <div className="stage-group">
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
            <button type="button" className="btn btn-sm" onClick={() => setIframeKey((k) => k + 1)}>
              <RefreshCw size={12} /> 重载
            </button>
            <button type="button" className="btn btn-sm" onClick={() => onOpenLocal('default', activeFile.relPath)}>
              <ExternalLink size={12} /> 浏览器打开
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (activeFile.kind === 'video') {
    return (
      <div className={`preview-stage-card ${fullscreen ? 'fullscreen' : ''}`}>
        <div className="preview-stage-surface bg-dark">
          {mediaUrl ? (
            <video
              src={mediaUrl}
              controls
              loop
              autoPlay
              muted
              style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
            />
          ) : (
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>载入视频预览中...</span>
          )}
          {!fullscreen && onExpand && (
            <button type="button" className="stage-expand-btn" onClick={onExpand}>
              <Maximize2 size={12} /> 放大预览
            </button>
          )}
        </div>
        <div className="stage-toolbar">
          <span style={{ color: 'var(--text-secondary)' }}>{activeFile.name}</span>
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

    return (
      <div className={`preview-stage-card ${fullscreen ? 'fullscreen' : ''}`}>
        <div
          className="preview-stage-surface bg-glass"
          style={{ flexDirection: 'column', gap: 16, padding: '20px 24px' }}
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
            {activeFile.name}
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
        <div className="stage-toolbar">
          <button
            type="button"
            className={`btn btn-sm ${loop ? 'btn-primary' : ''}`}
            onClick={() => setLoop((v) => !v)}
          >
            <Repeat size={12} /> 循环试听
          </button>
          <button type="button" className="btn btn-sm" onClick={() => onOpenLocal('default', activeFile.relPath)}>
            <ExternalLink size={12} /> 系统播放器打开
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
          <pre className="code-preview-box">{loading ? '读取代码中...' : textContent || '(空文件)'}</pre>
          {!fullscreen && onExpand && (
            <button type="button" className="stage-expand-btn" onClick={onExpand}>
              <Maximize2 size={12} /> 放大看代码
            </button>
          )}
        </div>
        <div className="stage-toolbar">
          <span style={{ color: 'var(--text-secondary)' }}>{activeFile.name}</span>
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
