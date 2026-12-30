import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import type { AssetFileInfo, AssetItem } from '../shared/types.js';
import { getCategoryLabel, RELATION_ROLE_LABELS } from '../shared/taxonomy.js';

export interface HostCaps {
  canUpdateContext: boolean;
  canSendMessage: boolean;
  canOpenLink: boolean;
  canCallTools: boolean;
}

export function createVaultApp() {
  return new App({ name: '游戏素材库', version: '2.1.0' }, {});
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

export function buildAssetReferenceBlock(asset: AssetItem, allAssets?: AssetItem[]): string {
  const mainFull = asset.primaryFile
    ? `${asset.folderPath}${asset.folderPath.endsWith('\\') ? '' : '\\'}${asset.primaryFile.replace(/\//g, '\\')}`
    : asset.folderPath;

  const lines: string[] = [
    `【游戏素材参考】${asset.name}${asset.slug ? ` (${asset.slug})` : ''}`,
    `- 素材ID：${asset.id}`,
    `- 分类：${getCategoryLabel(asset.category)}${asset.sourceTool ? ` ｜ 来源工具：${asset.sourceTool}` : ''}`,
    `- 主文件路径：${mainFull}`,
    `- 所在目录：${asset.folderPath}`,
  ];
  if (asset.collections?.length > 0) lines.push(`- 所属合集：${asset.collections.join('、')}`);
  if (asset.sourceProjectPath) lines.push(`- 关联源工程：${asset.sourceProjectPath}`);
  if (asset.usageTags.length > 0) lines.push(`- 内容用途：${asset.usageTags.join('、')}`);
  if (asset.styleTags.length > 0) lines.push(`- 美术风格：${asset.styleTags.join('、')}`);
  if (asset.genreTags.length > 0) lines.push(`- 适用游戏：${asset.genreTags.join('、')}`);

  const specParts: string[] = [];
  if (asset.spec?.baseSize) specParts.push(`基准尺寸 ${asset.spec.baseSize}`);
  if (asset.spec?.perspective) specParts.push(`视角 ${asset.spec.perspective}`);
  if (asset.spec?.facing) specParts.push(`朝向 ${asset.spec.facing}`);
  if (asset.spec?.outline) specParts.push(`描边 ${asset.spec.outline}`);
  if (asset.spec?.anchors) specParts.push(`锚点 ${asset.spec.anchors}`);
  if (asset.spec?.engineTarget) specParts.push(`目标引擎 ${asset.spec.engineTarget}`);
  if (specParts.length > 0) lines.push(`- 技术规格：${specParts.join(' ｜ ')}`);

  const activeSheets = Object.entries(asset.spriteMap || {})
    .filter(([, cfg]) => cfg.enabled)
    .map(([rel, cfg]) => `${rel} (${cfg.cols}×${cfg.rows} @ ${cfg.fps} FPS)`);
  if (activeSheets.length > 0) {
    lines.push(`- 序列帧配置：${activeSheets.join('；')}`);
  } else if (asset.sprite.enabled) {
    lines.push(
      `- 序列帧配置：${asset.sprite.cols} 列 × ${asset.sprite.rows} 行，${asset.sprite.fps} FPS（像素清晰=${asset.sprite.pixelated ? '是' : '否'}）`,
    );
  }
  if (asset.palette.length > 0) lines.push(`- 色板：${asset.palette.join(', ')}`);
  if (asset.relations && asset.relations.length > 0) {
    const byId = new Map((allAssets || []).map((x) => [x.id, x]));
    const relStrs = asset.relations.map((r) => {
      const target = byId.get(r.targetId);
      const roleLabel = RELATION_ROLE_LABELS[r.role] || r.role;
      const targetLabel = target
        ? `${target.name} (${target.slug || target.id}) → ${target.folderPath}`
        : r.targetId;
      return `[${roleLabel}] ${targetLabel}${r.note ? `（${r.note}）` : ''}`;
    });
    lines.push(`- 配套关联素材：\n  ${relStrs.join('\n  ')}`);
  }
  if (asset.notes.trim()) lines.push(`- 制作说明：\n${asset.notes.trim()}`);
  if (asset.comfyPrompt.trim()) lines.push(`- ComfyUI 参数：\n${asset.comfyPrompt.trim()}`);
  if (asset.files.length > 0) {
    const fmt = (f: AssetFileInfo) =>
      f.width && f.height ? `${f.relPath} (${f.width}×${f.height})` : f.relPath;
    const deliverables = asset.files.filter((f) => f.role === 'deliverable');
    const engine = asset.files.filter((f) => f.role === 'engine');
    const previews = asset.files.filter((f) => f.role === 'preview');
    const source = asset.files.filter((f) => f.role === 'source');
    if (deliverables.length > 0) lines.push(`- 游戏成品 (导出)：${deliverables.map(fmt).join(', ')}`);
    if (engine.length > 0) lines.push(`- 引擎组件 (导出)：${engine.map(fmt).join(', ')}`);
    if (previews.length > 0) lines.push(`- 预览与展示：${previews.map(fmt).join(', ')}`);
    if (source.length > 0) lines.push(`- 源码/工程：${source.map(fmt).join(', ')}`);
  }
  return lines.join('\n');
}

export function buildPreviewHttpUrl(
  baseUrl: string,
  assetId: string,
  relPath: string,
  cacheBuster?: string,
): string {
  if (!baseUrl || !relPath) return '';
  const encRel = relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const base = `${baseUrl}/files/${encodeURIComponent(assetId)}/${encRel}`;
  if (!cacheBuster) return base;
  return `${base}?v=${encodeURIComponent(cacheBuster)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function copyTextReliably(app: App | null, text: string): Promise<boolean> {
  if (app) {
    try {
      await callAppTool(app, 'app_copy_clipboard', { text });
      return true;
    } catch {
      // fall through to browser methods
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // fall through to execCommand
  }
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
