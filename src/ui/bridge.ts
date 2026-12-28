import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import type { AssetItem } from '../shared/types.js';
import { getCategoryLabel } from '../shared/taxonomy.js';

export interface HostCaps {
  canUpdateContext: boolean;
  canSendMessage: boolean;
  canOpenLink: boolean;
  canCallTools: boolean;
}

export function createVaultApp() {
  return new App({ name: '游戏素材库', version: '1.0.0' }, {});
}

export function syncHostTheme(app: App, override: 'auto' | 'dark' | 'light' = 'auto') {
  const ctx = app.getHostContext();
  if (ctx?.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
  const resolved = override === 'auto' ? (ctx?.theme === 'light' ? 'light' : 'dark') : override;
  applyDocumentTheme(resolved);
  document.documentElement.setAttribute('data-theme', resolved);
}

export function readHostCaps(app: App): HostCaps {
  const caps = app.getHostCapabilities();
  return {
    canUpdateContext: Boolean(caps?.updateModelContext),
    canSendMessage: Boolean(caps?.message),
    canOpenLink: Boolean(caps?.openLinks),
    canCallTools: Boolean(caps?.serverTools),
  };
}

export async function callAppTool<T = Record<string, unknown>>(
  app: App,
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const res = await app.callServerTool({ name, arguments: args });
  if (res.isError) {
    const firstText = res.content?.find((c) => c.type === 'text');
    throw new Error(firstText && 'text' in firstText ? firstText.text : `工具调用失败: ${name}`);
  }
  if (res.structuredContent) {
    return res.structuredContent as T;
  }
  const firstText = res.content?.find((c) => c.type === 'text');
  if (firstText && 'text' in firstText) {
    try {
      return JSON.parse(firstText.text) as T;
    } catch {
      return { text: firstText.text } as T;
    }
  }
  return {} as T;
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const bin = atob(base64);
  const len = bin.length;
  const buf = new ArrayBuffer(len);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return buf;
}

export function buildAssetReferenceBlock(asset: AssetItem): string {
  const mainFull = asset.primaryFile
    ? `${asset.folderPath}${asset.folderPath.endsWith('\\') ? '' : '\\'}${asset.primaryFile.replace(/\//g, '\\')}`
    : asset.folderPath;

  const lines: string[] = [
    `【游戏素材参考】${asset.name}`,
    `- 分类：${getCategoryLabel(asset.category)}${asset.sourceTool ? ` ｜ 来源工具：${asset.sourceTool}` : ''}`,
    `- 主文件路径：${mainFull}`,
    `- 所在目录：${asset.folderPath}`,
  ];
  if (asset.usageTags.length > 0) lines.push(`- 内容用途：${asset.usageTags.join('、')}`);
  if (asset.styleTags.length > 0) lines.push(`- 美术风格：${asset.styleTags.join('、')}`);
  if (asset.genreTags.length > 0) lines.push(`- 适用游戏：${asset.genreTags.join('、')}`);
  if (asset.sprite.enabled) {
    lines.push(
      `- 序列帧配置：${asset.sprite.cols} 列 × ${asset.sprite.rows} 行，${asset.sprite.fps} FPS（像素清晰=${asset.sprite.pixelated ? '是' : '否'}）`,
    );
  }
  if (asset.palette.length > 0) lines.push(`- 色板：${asset.palette.join(', ')}`);
  if (asset.notes.trim()) lines.push(`- 制作说明：\n${asset.notes.trim()}`);
  if (asset.comfyPrompt.trim()) lines.push(`- ComfyUI 参数：\n${asset.comfyPrompt.trim()}`);
  if (asset.files.length > 1) {
    lines.push(`- 目录文件：${asset.files.slice(0, 12).map((f) => f.relPath).join(', ')}`);
  }
  return lines.join('\n');
}

export function buildPreviewHttpUrl(baseUrl: string, assetId: string, relPath: string): string {
  if (!baseUrl || !relPath) return '';
  const encRel = relPath
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  return `${baseUrl}/files/${encodeURIComponent(assetId)}/${encRel}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function copyTextReliably(app: App | null, text: string): Promise<boolean> {
  // 1. Prefer native OS clipboard via MCP server (immune to iframe permissions policy)
  if (app) {
    try {
      await callAppTool(app, 'app_copy_clipboard', { text });
      return true;
    } catch {
      // fall through to browser methods
    }
  }
  // 2. Fallback to browser Clipboard API
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // fall through to execCommand
  }
  // 3. Fallback to hidden textarea copy
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
