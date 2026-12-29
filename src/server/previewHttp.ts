import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AssetFileInfo, AssetSpec, SpriteConfig } from '../shared/types.js';
import { AssetVault, getMimeType } from './vault.js';

export const PREVIEW_PORT = 47892;

const IFRAME_WHEEL_BRIDGE_SCRIPT = `<script data-vault-wheel-bridge="1">
(function(){
  if (window.__vaultWheelBridge) return;
  window.__vaultWheelBridge = true;
  window.addEventListener('wheel', function(e){
    var el = e.target;
    while (el && el !== document.body && el !== document.documentElement) {
      if (el instanceof Element) {
        var cs = window.getComputedStyle(el);
        var oy = cs.overflowY;
        if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 4 && !e.ctrlKey) {
          return;
        }
      }
      el = el.parentElement;
    }
    e.preventDefault();
    try {
      window.parent.postMessage({ type: 'vault:iframe-wheel', deltaY: e.deltaY, ctrlKey: !!e.ctrlKey }, '*');
    } catch (_) {}
  }, { passive: false, capture: true });
})();
</script>`;

export function injectIframeWheelBridge(html: string): string {
  if (html.includes('data-vault-wheel-bridge="1"')) return html;
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${IFRAME_WHEEL_BRIDGE_SCRIPT}\n</body>`);
  }
  if (/<\/html>/i.test(html)) {
    return html.replace(/<\/html>/i, `${IFRAME_WHEEL_BRIDGE_SCRIPT}\n</html>`);
  }
  return `${html}\n${IFRAME_WHEEL_BRIDGE_SCRIPT}`;
}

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
          res.end(JSON.stringify({ ok: true, vaultDir: this.vault.getVaultDir() }));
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
        const ext = path.extname(fullPath).toLowerCase();

        // Inject non-intrusive wheel-zoom bridge when requested by the vault preview iframe
        if ((ext === '.html' || ext === '.htm') && reqUrl.searchParams.get('vault_preview') === '1') {
          const rawHtml = fs.readFileSync(fullPath, 'utf8');
          const bridged = Buffer.from(injectIframeWheelBridge(rawHtml), 'utf8');
          res.writeHead(200, {
            'Content-Type': mime,
            'Content-Length': bridged.length,
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-cache',
            'Cross-Origin-Resource-Policy': 'cross-origin',
          });
          res.end(bridged);
          return;
        }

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
        const probe = http.get(`http://127.0.0.1:${PREVIEW_PORT}/health`, (r) => {
          let body = '';
          r.setEncoding('utf8');
          r.on('data', (chunk) => {
            body += chunk;
          });
          r.on('end', () => {
            if (r.statusCode === 200) {
              try {
                const parsed = JSON.parse(body) as { ok?: boolean; vaultDir?: string };
                const sameVault =
                  !parsed.vaultDir ||
                  path.resolve(parsed.vaultDir).toLowerCase() === path.resolve(this.vault.getVaultDir()).toLowerCase();
                this.boundUrl = sameVault ? `http://127.0.0.1:${PREVIEW_PORT}` : '';
              } catch {
                this.boundUrl = '';
              }
            } else {
              this.boundUrl = '';
            }
            resolve();
          });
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
    collections: string[];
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
    files: AssetFileInfo[];
    sprite: SpriteConfig;
    spriteMap: Record<string, SpriteConfig>;
    spec: AssetSpec;
    sourceProjectPath: string;
  }>,
): string {
  return assets
    .map((a, idx) => {
      const lines = [
        `### 素材参考 ${idx + 1}：${a.name}`,
        `- 路径：\`${path.join(a.folderPath, a.primaryFile || '')}\`（目录：\`${a.folderPath}\`）`,
        `- 分类：${a.category}${a.sourceTool ? ` ｜ 来源工具：${a.sourceTool}` : ''}`,
      ];
      if (a.collections.length > 0) lines.push(`- 所属合集：${a.collections.join('、')}`);
      if (a.sourceProjectPath) lines.push(`- 关联源工程：\`${a.sourceProjectPath}\``);
      if (a.usageTags.length > 0) lines.push(`- 内容用途：${a.usageTags.join('、')}`);
      if (a.styleTags.length > 0) lines.push(`- 美术风格：${a.styleTags.join('、')}`);
      if (a.genreTags.length > 0) lines.push(`- 适用游戏：${a.genreTags.join('、')}`);

      const specParts: string[] = [];
      if (a.spec.baseSize) specParts.push(`基准尺寸 ${a.spec.baseSize}`);
      if (a.spec.perspective) specParts.push(`视角 ${a.spec.perspective}`);
      if (a.spec.facing) specParts.push(`朝向 ${a.spec.facing}`);
      if (a.spec.outline) specParts.push(`描边 ${a.spec.outline}`);
      if (a.spec.anchors) specParts.push(`锚点 ${a.spec.anchors}`);
      if (a.spec.engineTarget) specParts.push(`目标引擎 ${a.spec.engineTarget}`);
      if (specParts.length > 0) lines.push(`- 技术规格：${specParts.join(' ｜ ')}`);

      const activeSheets = Object.entries(a.spriteMap || {})
        .filter(([, cfg]) => cfg.enabled)
        .map(([rel, cfg]) => `${rel} (${cfg.cols}×${cfg.rows} @ ${cfg.fps} FPS)`);
      if (activeSheets.length > 0) {
        lines.push(`- 序列帧配置：${activeSheets.join('；')}`);
      } else if (a.sprite.enabled) {
        lines.push(`- 序列帧设置：${a.sprite.cols} 列 × ${a.sprite.rows} 行，${a.sprite.fps} FPS`);
      }

      if (a.palette.length > 0) lines.push(`- 调色板：${a.palette.join(', ')}`);
      if (a.notes.trim()) lines.push(`- 制作说明：\n${a.notes.trim()}`);
      if (a.comfyPrompt.trim()) lines.push(`- ComfyUI 参数记录：\n${a.comfyPrompt.trim()}`);

      if (a.files.length > 0) {
        const fmt = (f: AssetFileInfo) =>
          f.width && f.height ? `${f.relPath} (${f.width}×${f.height})` : f.relPath;
        const showcase = a.files.filter((f) => f.role === 'showcase');
        const engine = a.files.filter((f) => f.role === 'engine');
        const source = a.files.filter((f) => f.role === 'source');
        if (showcase.length > 0) lines.push(`- 成品与预览文件：${showcase.map(fmt).join(', ')}`);
        if (engine.length > 0) lines.push(`- 引擎组件/贴图：${engine.map(fmt).join(', ')}`);
        if (source.length > 0) lines.push(`- 源码/配置：${source.map(fmt).join(', ')}`);
      }
      return lines.join('\n');
    })
    .join('\n\n');
}
