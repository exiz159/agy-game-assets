import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { getCategoryLabel } from '../shared/taxonomy.js';
import type { AppPayload, AssetCategory, CustomTaxonomy } from '../shared/types.js';
import { formatAssetReferenceMarkdown, LocalPreviewServer, PREVIEW_PORT } from './previewHttp.js';
import { SettingsStore } from './store.js';
import { AssetVault } from './vault.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const VAULT_URI = 'ui://game-assets/app.html';
const CARD_URI = 'ui://game-assets/card.html';

const APP_ONLY_META = {
  ui: { visibility: ['app'] as Array<'app' | 'model'> },
};

const CATEGORY_ENUM = z.enum(['pixel', 'image2d', 'live2d', 'model3d', 'vfx', 'audio', 'ui', 'other']);
const FILE_ROLE_ENUM = z.enum(['showcase', 'engine', 'source']);

const SPRITE_PATCH_SCHEMA = z.object({
  enabled: z.boolean().optional(),
  cols: z.number().optional(),
  rows: z.number().optional(),
  frameCount: z.number().optional(),
  fps: z.number().optional(),
  scale: z.number().optional(),
  pixelated: z.boolean().optional(),
  frameFiles: z.array(z.string()).optional(),
});

const SPEC_SCHEMA = z.object({
  baseSize: z.string().optional(),
  perspective: z.string().optional(),
  facing: z.string().optional(),
  outline: z.string().optional(),
  anchors: z.string().optional(),
  engineTarget: z.string().optional(),
});

function parseDataDirArg(): string | undefined {
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--data_dir=')) {
      const val = arg.slice('--data_dir='.length).trim();
      if (val) return val;
    }
  }
  return process.env.GAME_ASSETS_DATA_DIR || undefined;
}

function readAppHtml(): string {
  const candidates = [
    process.env.GAME_ASSETS_HTML,
    path.resolve(__dirname, 'app.html'),
    path.resolve(__dirname, '..', 'dist', 'app.html'),
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
    } catch {
      // try next
    }
  }
  return `<!doctype html><html><body style="font-family:system-ui;padding:24px;"><h3>游戏素材库 UI 文件缺失</h3><p>未找到 dist/app.html。</p></body></html>`;
}

function buildResourceCsp() {
  const origins = [`http://127.0.0.1:${PREVIEW_PORT}`, `http://localhost:${PREVIEW_PORT}`];
  return {
    resourceDomains: origins,
    frameDomains: origins,
    connectDomains: origins,
  };
}

function makeResult(data: unknown, summaryText: string) {
  return {
    content: [{ type: 'text' as const, text: summaryText }],
    structuredContent: data as Record<string, unknown>,
  };
}

const store = new SettingsStore(parseDataDirArg());
const vault = new AssetVault(store);
const previewHttp = new LocalPreviewServer(vault);

const server = new McpServer({
  name: 'game-assets',
  version: '1.2.0',
});

// --- UI Resources ---

registerAppResource(
  server,
  '游戏素材库工作台',
  VAULT_URI,
  {
    description:
      '本地游戏素材库主界面（支持合集/多维组合筛选、单文件级像素序列帧、文件角色分组、3D旋转预览、一键导出到游戏工程与设为AI参考）。',
    _meta: {
      ui: {
        prefersBorder: false,
        csp: buildResourceCsp(),
      },
    },
  },
  async () => ({
    contents: [
      {
        uri: VAULT_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: readAppHtml(),
        _meta: {
          ui: {
            prefersBorder: false,
            csp: buildResourceCsp(),
          },
        },
      },
    ],
  }),
);

registerAppResource(
  server,
  '游戏素材库内嵌卡片',
  CARD_URI,
  {
    description: '在聊天框中直观展示刚保存或检索到的游戏素材卡片。',
    _meta: {
      ui: {
        prefersBorder: false,
        csp: buildResourceCsp(),
      },
      'com.google.antigravity/ui': {
        scrollable: false,
      },
    },
  },
  async () => ({
    contents: [
      {
        uri: CARD_URI,
        mimeType: RESOURCE_MIME_TYPE,
        text: readAppHtml(),
        _meta: {
          ui: {
            prefersBorder: false,
            csp: buildResourceCsp(),
          },
          'com.google.antigravity/ui': {
            scrollable: false,
          },
        },
      },
    ],
  }),
);

// --- Model-Visible Tools ---

registerAppTool(
  server,
  'open_vault',
  {
    title: '游戏素材库',
    description:
      '打开本地游戏素材库界面（右侧边栏或左侧全屏）。支持合集与多维标签筛选、单文件级像素序列帧播放、2D/3D/特效/音频预览、一键导出到游戏工程与设为 AI 参考。',
    inputSchema: {
      query: z.string().optional().describe('可选：打开时预填的搜索关键词。'),
      category: z
        .enum(['all', 'pixel', 'image2d', 'live2d', 'model3d', 'vfx', 'audio', 'ui', 'other'])
        .optional()
        .describe('可选：打开时定位到的素材大类。'),
      collection: z.string().optional().describe('可选：打开时定位到的合集/项目包名称。'),
      asset_id: z.string().optional().describe('可选：打开时直接选中的素材 ID。'),
    },
    _meta: {
      ui: {
        resourceUri: VAULT_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '游戏素材库', hideFloatingComposer: true },
          { type: 'global', title: '游戏素材库' },
        ],
      },
    },
  },
  async (args) => {
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
    const payload: AppPayload = {
      viewMode: 'vault',
      initialQuery: args?.query,
      initialCategory: (args?.category as AssetCategory | 'all' | undefined) || 'all',
      initialCollection: args?.collection,
      selectedAssetId: args?.asset_id,
      bootstrap,
    };
    return makeResult(
      payload,
      `已打开游戏素材库（目录：${bootstrap.settings.vaultDir}，当前共 ${bootstrap.assets.length} 项素材）。`,
    );
  },
);

registerAppTool(
  server,
  'show_asset_card',
  {
    title: '展示素材卡片',
    description: '在聊天框中展示一张简约预览卡片，用于确认刚保存进素材库或刚检索到的素材。',
    inputSchema: {
      asset_ids: z.array(z.string()).min(1).max(6).describe('要展示的素材 ID 列表。'),
      title: z.string().optional().describe('卡片标题。'),
      subtitle: z.string().optional().describe('卡片副标题说明。'),
    },
    _meta: {
      ui: {
        resourceUri: CARD_URI,
      },
    },
  },
  async (args) => {
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
    const map = new Map(bootstrap.assets.map((a) => [a.id, a]));
    const matched = args.asset_ids.map((id) => map.get(id)).filter((a): a is NonNullable<typeof a> => Boolean(a));
    const payload: AppPayload = {
      viewMode: 'card',
      cardTitle: args.title || (matched.length === 1 ? matched[0].name : `素材库结果（${matched.length} 项）`),
      cardSubtitle: args.subtitle || `本地目录：${bootstrap.settings.vaultDir}`,
      cardAssets: matched,
      bootstrap,
    };
    return makeResult(
      payload,
      matched.length > 0
        ? `已展示素材卡片：${matched.map((m) => `${m.name} (${getCategoryLabel(m.category)})`).join('、')}`
        : '未在素材库中找到指定 ID 的素材。',
    );
  },
);

server.registerTool(
  'search_assets',
  {
    title: '搜索素材库',
    description:
      '按关键词、合集、素材大类、内容用途、美术风格、适用游戏类型或来源工具搜索本地游戏素材库，返回简洁摘要与本地路径。',
    inputSchema: {
      query: z.string().optional().describe('关键词（匹配名称、合集、标签、制作说明、技术规格、文件名）。'),
      category: z
        .enum(['all', 'pixel', 'image2d', 'live2d', 'model3d', 'vfx', 'audio', 'ui', 'other'])
        .optional()
        .describe('素材大类。'),
      collection: z.string().optional().describe('所属合集/项目包名称。'),
      usage_tag: z.string().optional().describe('内容用途标签，如 角色立绘、场景/背景、物品/道具。'),
      style_tag: z.string().optional().describe('美术风格标签，如 像素风、HD-2D、二次元/日系、国风/水墨。'),
      genre_tag: z.string().optional().describe('适用游戏类型标签，如 横版动作、RPG / Galgame。'),
      source_tool: z.string().optional().describe('来源工具，如 ComfyUI、Blender、Aseprite。'),
      favorite_only: z.boolean().optional().describe('是否仅查看收藏。'),
    },
  },
  async (args) => {
    const results = vault.search({
      query: args?.query,
      category: args?.category,
      collection: args?.collection,
      usageTag: args?.usage_tag,
      styleTag: args?.style_tag,
      genreTag: args?.genre_tag,
      sourceTool: args?.source_tool,
      favoriteOnly: args?.favorite_only,
    });
    const compact = results.map((a) => ({
      id: a.id,
      name: a.name,
      category: a.category,
      categoryLabel: getCategoryLabel(a.category),
      collections: a.collections,
      usageTags: a.usageTags,
      styleTags: a.styleTags,
      genreTags: a.genreTags,
      sourceTool: a.sourceTool,
      spec: a.spec,
      favorite: a.favorite,
      folderPath: a.folderPath,
      primaryFile: a.primaryFile,
      notesPreview: a.notes.slice(0, 140),
    }));
    return makeResult(
      { vaultDir: vault.getVaultDir(), count: compact.length, items: compact },
      compact.length === 0
        ? `素材库（${vault.getVaultDir()}）中没有找到匹配的素材。`
        : `找到 ${compact.length} 项素材：\n` +
            compact
              .map(
                (i) =>
                  `- [${i.id}] ${i.name}（${i.categoryLabel}${i.collections.length ? ' · 合集:' + i.collections.join('/') : ''}${i.styleTags.length ? ' · ' + i.styleTags.join('/') : ''}）→ ${i.folderPath}`,
              )
              .join('\n'),
    );
  },
);

server.registerTool(
  'get_asset_detail',
  {
    title: '读取素材详情与制作说明',
    description:
      '获取某个素材的完整文件路径列表（按成品/引擎组件/源码分组含尺寸）、技术规格、单文件序列帧配置、制作说明、ComfyUI 提示词与色板，便于参考复刻同风格素材或直接接入项目。',
    inputSchema: {
      asset_id: z.string().describe('素材 ID。'),
    },
  },
  async (args) => {
    const item = vault.getById(args.asset_id);
    if (!item) {
      return makeResult({ error: 'not_found' }, `未找到素材 ID：${args.asset_id}`);
    }
    const markdown = formatAssetReferenceMarkdown([item]);
    return makeResult({ asset: item }, markdown);
  },
);

server.registerTool(
  'save_asset',
  {
    title: '保存素材到素材库',
    description:
      '将本地文件或文件夹复制到用户的游戏素材库中，并写入合集、标签、技术规格、单文件序列帧配置与制作说明（ComfyUI PNG 会自动提取提示词）。所有字段均可选。',
    inputSchema: {
      paths: z.array(z.string()).min(1).describe('要收入素材库的本地文件或文件夹绝对路径列表。'),
      name: z.string().optional().describe('素材显示名称（默认取文件名或文件夹名）。'),
      category: CATEGORY_ENUM.optional().describe('素材大类（可省略，会自动识别）。'),
      collections: z.array(z.string()).optional().describe('可选：所属合集/项目包名称列表，如 ["星界女武神"]。'),
      usage_tags: z.array(z.string()).optional().describe('内容用途标签，如 ["角色立绘"]、["场景/背景"]。'),
      style_tags: z.array(z.string()).optional().describe('美术风格标签，如 ["像素风", "HD-2D"]。'),
      genre_tags: z.array(z.string()).optional().describe('适用游戏类型标签。'),
      source_tool: z.string().optional().describe('来源工具，如 ComfyUI、Blender、Aseprite、AI 生成。'),
      notes: z.string().optional().describe('制作说明（用了什么方法、提示词、参数、色板、以后怎么复用等）。'),
      palette: z.array(z.string()).optional().describe('可选：关键色板 Hex 列表。'),
      spec: SPEC_SCHEMA.optional().describe('可选：结构化美术/引擎技术规格（baseSize/perspective/facing/outline/anchors/engineTarget）。'),
      source_project_path: z.string().optional().describe('可选：关联的源开发工程目录路径。'),
      sprite_map: z.record(z.string(), SPRITE_PATCH_SCHEMA).optional().describe('可选：单文件级序列帧配置映射（文件名 -> {enabled, cols, rows, fps}）。'),
      sprite_cols: z.number().int().min(1).max(64).optional().describe('可选：兼容单张精灵表的列数。'),
      sprite_rows: z.number().int().min(1).max(64).optional().describe('可选：兼容单张精灵表的行数。'),
      sprite_fps: z.number().int().min(1).max(60).optional().describe('可选：兼容单张精灵表的播放帧率。'),
    },
  },
  async (args) => {
    const spritePatch =
      !args.sprite_map && (args.sprite_cols || args.sprite_rows || args.sprite_fps)
        ? {
            enabled: true,
            cols: args.sprite_cols || 4,
            rows: args.sprite_rows || 1,
            fps: args.sprite_fps || 8,
            pixelated: true,
          }
        : undefined;

    const created = vault.importLocalPaths({
      paths: args.paths,
      name: args.name,
      meta: {
        category: args.category,
        collections: args.collections,
        usageTags: args.usage_tags,
        styleTags: args.style_tags,
        genreTags: args.genre_tags,
        sourceTool: args.source_tool,
        notes: args.notes,
        palette: args.palette,
        spec: args.spec,
        sourceProjectPath: args.source_project_path,
        spriteMap: args.sprite_map,
        sprite: spritePatch,
      },
    });
    const previewHints = vault.diagnosePreviewHealth(created);
    const hintSuffix =
      previewHints.length > 0 ? `\n\n预览体检建议：\n${previewHints.map((h) => `- ${h}`).join('\n')}` : '';
    return makeResult(
      { asset: created, previewHints },
      `已收入素材库：[${created.id}] ${created.name}（${getCategoryLabel(created.category)}），保存在 ${created.folderPath}。${hintSuffix}`,
    );
  },
);

server.registerTool(
  'manage_collection',
  {
    title: '管理素材合集',
    description:
      '创建、重命名、删除合集（删除合集仅移除标签，不删素材文件），或将素材加入、移出、移动到指定合集。',
    inputSchema: {
      action: z
        .enum(['create', 'rename', 'delete', 'add_assets', 'remove_assets', 'move_assets'])
        .describe('操作类型：create/rename/delete 管理合集本身；add_assets/remove_assets/move_assets 整理素材归属。'),
      name: z.string().describe('目标合集名称（rename 时为原合集名，move_assets 时为目标合集名）。'),
      new_name: z.string().optional().describe('rename 时的合集新名称。'),
      from_collection: z
        .string()
        .optional()
        .describe('move_assets 时的原合集名（省略或 "*" 表示替换该素材全部原有合集为 name）。'),
      asset_ids: z.array(z.string()).optional().describe('要操作的素材 ID 列表。'),
    },
  },
  async (args) => {
    if (args.action === 'create') {
      const res = vault.createCollection(args.name);
      return makeResult(res, `已创建合集「${res.name}」。`);
    }
    if (args.action === 'rename') {
      if (!args.new_name?.trim()) throw new Error('请提供 new_name 作为新合集名称');
      const res = vault.renameCollection(args.name, args.new_name);
      return makeResult(
        res,
        res.merged
          ? `已将合集「${res.oldName}」合并重命名为「${res.newName}」（同步更新 ${res.updatedAssets} 项素材）。`
          : `已将合集「${res.oldName}」重命名为「${res.newName}」（同步更新 ${res.updatedAssets} 项素材）。`,
      );
    }
    if (args.action === 'delete') {
      const res = vault.deleteCollection(args.name);
      return makeResult(
        res,
        `已删除合集「${res.deletedName}」（已从 ${res.updatedAssets} 项素材移除该合集标签，未删除任何素材文件）。`,
      );
    }
    const ids = args.asset_ids || [];
    if (ids.length === 0) throw new Error('请提供至少一个 asset_ids');
    if (args.action === 'add_assets') {
      const updatedCount = vault.batchUpdateAssets(ids, { addCollection: args.name });
      return makeResult({ updatedCount }, `已将 ${updatedCount} 项素材加入合集「${args.name}」。`);
    }
    if (args.action === 'remove_assets') {
      const updatedCount = vault.batchUpdateAssets(ids, { removeCollection: args.name });
      return makeResult({ updatedCount }, `已将 ${updatedCount} 项素材从合集「${args.name}」移出。`);
    }
    const updatedCount = vault.batchUpdateAssets(ids, {
      moveFromCollection: args.from_collection || '*',
      moveToCollection: args.name,
    });
    return makeResult({ updatedCount }, `已将 ${updatedCount} 项素材移动到合集「${args.name}」。`);
  },
);

server.registerTool(
  'export_to_project',
  {
    title: '一键导出素材到游戏工程',
    description:
      '将素材库中的指定素材导出到目标游戏工程目录（自动过滤预览 HTML 与源码文件，仅拷贝引擎可用成品与贴图/Shader；若目标为 Godot 工程会自动落入 assets/<slug>/）。',
    inputSchema: {
      asset_id: z.string().describe('要导出的素材 ID。'),
      target_dir: z.string().describe('目标游戏工程目录路径（例如 D:\\Projects\\my-godot-game）。'),
      include_preview: z.boolean().optional().describe('是否一并复制预览 HTML/封面图（默认 false）。'),
      subfolder_name: z.string().optional().describe('可选：自定义导出子目录名。'),
    },
  },
  async (args) => {
    const res = vault.exportToProject({
      assetId: args.asset_id,
      targetDir: args.target_dir,
      includePreview: Boolean(args.include_preview),
      subfolderName: args.subfolder_name,
    });
    return makeResult(
      res,
      `已导出 ${res.copiedFiles.length} 个引擎文件到 ${res.exportedDir}${res.isGodotProject ? '（已识别为 Godot 工程）' : ''}。`,
    );
  },
);

server.registerTool(
  'scan_vault',
  {
    title: '扫描刷新素材库',
    description: '重新扫描本地游戏素材库文件夹，发现用户手动放入的新文件或文件夹。',
  },
  async () => {
    const assets = vault.scan();
    return makeResult(
      { vaultDir: vault.getVaultDir(), count: assets.length },
      `扫描完成：${vault.getVaultDir()} 当前共有 ${assets.length} 项素材。`,
    );
  },
);

// --- App-Only Tools (UI <-> Server Bridge) ---

server.registerTool(
  'app_get_bootstrap',
  {
    title: 'Get Vault Bootstrap',
    description: 'App-only: load settings, taxonomy, live facet counts, and indexed assets.',
    _meta: APP_ONLY_META,
  },
  async () => {
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
    return makeResult(bootstrap, 'ok');
  },
);

server.registerTool(
  'app_scan_vault',
  {
    title: 'Rescan Vault Folder',
    description: 'App-only: rescan vault directory on disk.',
    _meta: APP_ONLY_META,
  },
  async () => {
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
    return makeResult(bootstrap, 'ok');
  },
);

server.registerTool(
  'app_update_asset',
  {
    title: 'Update Asset Metadata',
    description: 'App-only: update name, collections, tags, spec, notes, favorite, palette, or sprite settings.',
    inputSchema: {
      id: z.string(),
      name: z.string().optional(),
      category: CATEGORY_ENUM.optional(),
      collections: z.array(z.string()).optional(),
      usageTags: z.array(z.string()).optional(),
      styleTags: z.array(z.string()).optional(),
      genreTags: z.array(z.string()).optional(),
      sourceTool: z.string().optional(),
      notes: z.string().optional(),
      palette: z.array(z.string()).optional(),
      favorite: z.boolean().optional(),
      primaryFile: z.string().optional(),
      previewFile: z.string().optional(),
      preview3dFile: z.string().optional(),
      sprite: SPRITE_PATCH_SCHEMA.optional(),
      spriteMap: z.record(z.string(), SPRITE_PATCH_SCHEMA).optional(),
      fileRoles: z.record(z.string(), FILE_ROLE_ENUM).optional(),
      spec: SPEC_SCHEMA.optional(),
      sourceProjectPath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const { id, ...patch } = args;
    const asset = vault.updateAsset(id, patch as Partial<import('../shared/types.js').AssetMetaDisk>);
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
    return makeResult({ asset, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_update_file_sprite',
  {
    title: 'Update Per-File Sprite Playback Config',
    description: 'App-only: persist sprite sheet slicing config strictly for a single image file without affecting sibling images.',
    inputSchema: {
      id: z.string(),
      relPath: z.string(),
      sprite: SPRITE_PATCH_SCHEMA,
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const asset = vault.updateFileSprite(args.id, args.relPath, args.sprite);
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
    return makeResult({ asset, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_manage_collection',
  {
    title: 'Manage Vault Collections',
    description: 'App-only: create, rename (with merge), or safely delete a collection across all assets.',
    inputSchema: {
      action: z.enum(['create', 'rename', 'delete']),
      name: z.string(),
      newName: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    let detail: Record<string, unknown>;
    if (args.action === 'create') {
      detail = vault.createCollection(args.name);
    } else if (args.action === 'rename') {
      if (!args.newName?.trim()) throw new Error('请输入新合集名称');
      detail = vault.renameCollection(args.name, args.newName);
    } else {
      detail = vault.deleteCollection(args.name);
    }
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
    return makeResult({ ...detail, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_batch_update_assets',
  {
    title: 'Batch Organize Selected Assets',
    description: 'App-only: batch assign, move, or remove collections, category, or tags for multiple assets at once.',
    inputSchema: {
      ids: z.array(z.string()).min(1),
      addCollection: z.string().optional(),
      removeCollection: z.string().optional(),
      moveFromCollection: z.string().optional(),
      moveToCollection: z.string().optional(),
      clearCollections: z.boolean().optional(),
      category: CATEGORY_ENUM.optional(),
      addUsageTag: z.string().optional(),
      addStyleTag: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const updatedCount = vault.batchUpdateAssets(args.ids, {
      addCollection: args.addCollection,
      removeCollection: args.removeCollection,
      moveFromCollection: args.moveFromCollection,
      moveToCollection: args.moveToCollection,
      clearCollections: args.clearCollections,
      category: args.category,
      addUsageTag: args.addUsageTag,
      addStyleTag: args.addStyleTag,
    });
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
    return makeResult({ updatedCount, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_export_to_project',
  {
    title: 'Export Asset To Game Project',
    description: 'App-only: open a native folder picker (or use supplied targetDir) and copy engine-ready files into a game project.',
    inputSchema: {
      assetId: z.string(),
      targetDir: z.string().optional(),
      includePreview: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    let targetDir = (args.targetDir || '').trim();
    if (!targetDir) {
      const picked = await vault.pickNativeDialog('folder', '选择要导出到的游戏工程目录（支持 Godot 工程根目录）');
      if (picked.length === 0) {
        return makeResult({ cancelled: true }, 'cancelled');
      }
      targetDir = picked[0];
    }
    const res = vault.exportToProject({
      assetId: args.assetId,
      targetDir,
      includePreview: Boolean(args.includePreview),
    });
    return makeResult({ cancelled: false, ...res }, 'exported');
  },
);

server.registerTool(
  'app_delete_asset',
  {
    title: 'Move Asset To Trash',
    description: 'App-only: move asset safely into _trash inside vault folder.',
    inputSchema: {
      id: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const res = vault.deleteAsset(args.id);
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
    return makeResult({ ...res, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_upload_files',
  {
    title: 'Upload Files Into Vault',
    description: 'App-only: save dragged or picked browser files into a new asset folder.',
    inputSchema: {
      name: z.string().optional(),
      category: CATEGORY_ENUM.optional(),
      collections: z.array(z.string()).optional(),
      sourceTool: z.string().optional(),
      notes: z.string().optional(),
      files: z.array(
        z.object({
          relPath: z.string(),
          base64: z.string(),
        }),
      ),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const asset = vault.uploadFiles({
      name: args.name,
      files: args.files,
      meta: {
        category: args.category,
        collections: args.collections,
        sourceTool: args.sourceTool,
        notes: args.notes,
      },
    });
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
    return makeResult({ asset, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_import_paths',
  {
    title: 'Import Local Paths Into Vault',
    description: 'App-only: copy local files or folders into the vault.',
    inputSchema: {
      paths: z.array(z.string()).min(1),
      name: z.string().optional(),
      category: CATEGORY_ENUM.optional(),
      collections: z.array(z.string()).optional(),
      sourceTool: z.string().optional(),
      notes: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const asset = vault.importLocalPaths({
      paths: args.paths,
      name: args.name,
      meta: {
        category: args.category,
        collections: args.collections,
        sourceTool: args.sourceTool,
        notes: args.notes,
      },
    });
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
    return makeResult({ asset, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_pick_native_dialog',
  {
    title: 'Pick Local Files Or Folder',
    description: 'App-only: open native Windows file or folder chooser dialog and import directly.',
    inputSchema: {
      kind: z.enum(['files', 'folder']),
      autoImport: z.boolean().optional(),
      title: z.string().optional(),
      name: z.string().optional(),
      category: CATEGORY_ENUM.optional(),
      collections: z.array(z.string()).optional(),
      sourceTool: z.string().optional(),
      notes: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const picked = await vault.pickNativeDialog(args.kind, args.title);
    if (picked.length === 0) {
      return makeResult({ cancelled: true, paths: [] }, 'cancelled');
    }
    if (args.autoImport !== false) {
      const asset = vault.importLocalPaths({
        paths: picked,
        name: args.name,
        meta: {
          category: args.category,
          collections: args.collections,
          sourceTool: args.sourceTool,
          notes: args.notes,
        },
      });
      const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
      return makeResult({ cancelled: false, paths: picked, asset, bootstrap }, 'imported');
    }
    return makeResult({ cancelled: false, paths: picked }, 'picked');
  },
);

server.registerTool(
  'app_read_file_data',
  {
    title: 'Read Asset File Data',
    description: 'App-only: read a file inside an asset folder as base64 or UTF-8 text.',
    inputSchema: {
      assetId: z.string(),
      relPath: z.string(),
      asText: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const data = vault.readFileData(args.assetId, args.relPath, Boolean(args.asText));
    return makeResult(data, 'ok');
  },
);

server.registerTool(
  'app_generate_blend_preview',
  {
    title: 'Generate 3D GLB Preview From Blend',
    description: 'App-only: run local Blender headless to export a preview .glb alongside a .blend file.',
    inputSchema: {
      assetId: z.string(),
      blendRelPath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const res = await vault.generateBlendPreview(args.assetId, args.blendRelPath);
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
    return makeResult({ ...res, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_open_local',
  {
    title: 'Open Local File Or App',
    description: 'App-only: open asset file/folder/source project in Windows Explorer, default app, Blender, or Godot.',
    inputSchema: {
      assetId: z.string().optional(),
      relPath: z.string().optional(),
      mode: z.enum(['folder', 'default', 'blender', 'godot', 'vault', 'source_project']),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const res = vault.openLocal(args);
    return makeResult(res, 'ok');
  },
);

server.registerTool(
  'app_save_settings',
  {
    title: 'Save Vault Settings',
    description: 'App-only: update vault directory, Blender/Godot paths, or theme preference.',
    inputSchema: {
      vaultDir: z.string().optional(),
      blenderPath: z.string().optional(),
      godotPath: z.string().optional(),
      themeMode: z.enum(['auto', 'dark', 'light']).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    store.saveSettings(args || {});
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
    return makeResult({ bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_manage_taxonomy',
  {
    title: 'Manage Custom Tags & Collections',
    description: 'App-only: add or remove custom collections/usage/style/genre/sourceTool tags.',
    inputSchema: {
      action: z.enum(['add', 'remove']),
      group: z.enum(['collections', 'usageTags', 'styleTags', 'genreTags', 'sourceTools']),
      tag: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const grp = args.group as keyof CustomTaxonomy;
    if (args.action === 'add') store.addCustomTag(grp, args.tag);
    else store.removeCustomTag(grp, args.tag);
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl());
    return makeResult({ bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_copy_clipboard',
  {
    title: 'Copy UTF-8 Text To System Clipboard',
    description: 'App-only: reliably copy UTF-8 text into the Windows system clipboard.',
    inputSchema: {
      text: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const b64 = Buffer.from(args.text, 'utf8').toString('base64');
    const ps = `$txt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}')); Set-Clipboard -Value $txt`;
    await new Promise<void>((resolve, reject) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', ps], {
        windowsHide: true,
      });
      let err = '';
      child.stderr.on('data', (d) => {
        err += String(d);
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(err.trim() || `Set-Clipboard exited with code ${code}`));
      });
    });
    return makeResult({ ok: true }, 'copied');
  },
);

// --- Startup ---

await previewHttp.start();

const transport = new StdioServerTransport();
await server.connect(transport);

const shutdown = () => {
  previewHttp.dispose();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.stdin.on('end', shutdown);
