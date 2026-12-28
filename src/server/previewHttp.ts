import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { AssetVault, getMimeType } from './vault.js';

export const PREVIEW_PORT = 47892;

export class LocalPreviewServer {
  private server: http.Server | null = null;
  private boundUrl = '';

  constructor(private readonly vault: AssetVault) {}

  async start(): Promise<string> {
    if (this.server) return this.boundUrl;

    const srv = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${PREVIEW_PORT}`);
        if (reqUrl.pathname === '/health') {
          res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }

        if (!reqUrl.pathname.startsWith('/files/')) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }

        const rest = reqUrl.pathname.slice('/files/'.length);
        const slashIdx = rest.indexOf('/');
        if (slashIdx <= 0) {
          res.writeHead(400);
          res.end('Bad Request');
          return;
        }

        const assetId = decodeURIComponent(rest.slice(0, slashIdx));
        const relPath = decodeURIComponent(rest.slice(slashIdx + 1));

        const fullPath = this.vault.resolveAssetFilePath(assetId, relPath);
        if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
          res.writeHead(404);
          res.end('File Not Found');
          return;
        }

        const stat = fs.statSync(fullPath);
        const mime = getMimeType(fullPath);
        const range = req.headers.range;

        if (range) {
          const match = /bytes=(\d+)-(\d*)/.exec(range);
          if (match) {
            const start = parseInt(match[1], 10);
            const end = match[2] ? Math.min(parseInt(match[2], 10), stat.size - 1) : stat.size - 1;
            const chunkSize = end - start + 1;
            res.writeHead(206, {
              'Content-Range': `bytes ${start}-${end}/${stat.size}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': chunkSize,
              'Content-Type': mime,
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': 'no-cache',
            });
            fs.createReadStream(fullPath, { start, end }).pipe(res);
            return;
          }
        }

        res.writeHead(200, {
          'Content-Type': mime,
          'Content-Length': stat.size,
          'Accept-Ranges': 'bytes',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache',
          'Cross-Origin-Resource-Policy': 'cross-origin',
        });
        fs.createReadStream(fullPath).pipe(res);
      } catch {
        res.writeHead(404);
        res.end('Unavailable');
      }
    });

    await new Promise<void>((resolve) => {
      srv.once('error', () => {
        // Port may already be served by another active instance of this plugin
        const probe = http.get(`http://127.0.0.1:${PREVIEW_PORT}/health`, (r) => {
          this.boundUrl = r.statusCode === 200 ? `http://127.0.0.1:${PREVIEW_PORT}` : '';
          r.resume();
          resolve();
        });
        probe.on('error', () => {
          this.boundUrl = '';
          resolve();
        });
        probe.setTimeout(1000, () => {
          probe.destroy();
          this.boundUrl = '';
          resolve();
        });
      });
      srv.listen(PREVIEW_PORT, '127.0.0.1', () => {
        this.server = srv;
        this.boundUrl = `http://127.0.0.1:${PREVIEW_PORT}`;
        resolve();
      });
    });

    return this.boundUrl;
  }

  getBaseUrl(): string {
    return this.boundUrl;
  }

  dispose(): void {
    if (this.server) {
      try {
        this.server.close();
      } catch {
        // ignore
      }
      this.server = null;
    }
  }
}

export function buildFilePreviewUrl(baseUrl: string, assetId: string, relPath: string): string {
  if (!baseUrl || !relPath) return '';
  const encodedRel = relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `${baseUrl}/files/${encodeURIComponent(assetId)}/${encodedRel}`;
}

export function formatAssetReferenceMarkdown(
  assets: Array<{
    name: string;
    category: string;
    usageTags: string[];
    styleTags: string[];
    genreTags: string[];
    sourceTool: string;
    notes: string;
    comfyPrompt: string;
    palette: string[];
    folderPath: string;
    primaryFile: string;
    preview3dFile: string;
    files: Array<{ relPath: string; kind: string }>;
    sprite: { enabled: boolean; cols: number; rows: number; fps: number };
  }>,
): string {
  return assets
    .map((a, idx) => {
      const lines = [
        `### 素材参考 ${idx + 1}：${a.name}`,
        `- 路径：\`${path.join(a.folderPath, a.primaryFile || '')}\`（目录：\`${a.folderPath}\`）`,
        `- 分类：${a.category}${a.sourceTool ? ` ｜ 来源工具：${a.sourceTool}` : ''}`,
      ];
      if (a.usageTags.length > 0) lines.push(`- 内容用途：${a.usageTags.join('、')}`);
      if (a.styleTags.length > 0) lines.push(`- 美术风格：${a.styleTags.join('、')}`);
      if (a.genreTags.length > 0) lines.push(`- 适用游戏：${a.genreTags.join('、')}`);
      if (a.sprite.enabled) {
        lines.push(`- 序列帧设置：${a.sprite.cols} 列 × ${a.sprite.rows} 行，${a.sprite.fps} FPS`);
      }
      if (a.palette.length > 0) lines.push(`- 调色板：${a.palette.join(', ')}`);
      if (a.notes.trim()) lines.push(`- 制作说明：\n${a.notes.trim()}`);
      if (a.comfyPrompt.trim()) lines.push(`- ComfyUI 参数记录：\n${a.comfyPrompt.trim()}`);
      if (a.files.length > 1) {
        lines.push(`- 包含文件：${a.files.slice(0, 12).map((f) => f.relPath).join(', ')}`);
      }
      return lines.join('\n');
    })
    .join('\n\n');
}
