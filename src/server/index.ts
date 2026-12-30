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
import type {
  AppPayload,
  AssetCategory,
  AssetMetaDisk,
  AssetRelation,
  CustomTaxonomy,
  FileRole,
  FormatIssueCode,
} from '../shared/types.js';
import { copyUtf8ToWindowsClipboard } from './osBridge.js';
import { formatAssetReferenceMarkdown, LocalPreviewServer, PREVIEW_PORTS } from './previewHttp.js';
import { SettingsStore } from './store.js';
import { AssetVault } from './vault.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const VAULT_URI = 'ui://game-assets/app.html';
const CARD_URI = 'ui://game-assets/card.html';

// Keep CallToolResult well under Antigravity's 1 MiB trajectory cap
const MAX_INLINE_BOOTSTRAP_BYTES = 750 * 1024;

const APP_ONLY_META = {
  ui: { visibility: ['app'] as Array<'app' | 'model'> },
};

const CATEGORY_ENUM = z.enum(['pixel', 'image2d', 'live2d', 'model3d', 'vfx', 'audio', 'ui', 'other']);
const FILE_ROLE_ENUM = z.enum(['deliverable', 'engine', 'preview', 'source']);
const DISK_FILE_ROLE_ENUM = z.enum(['deliverable', 'engine', 'preview', 'source', 'showcase']);
const ISSUE_CODE_ENUM = z.enum([
  'loose_single_file',
  'flat_unorganized_layout',
  'non_ascii_folder_name',
  'quoted_or_stale_meta_keys',
  'misconfigured_preview_sprite',
  'misconfigured_static_base_sprite',
  'unconfigured_pixel_strip',
  'suboptimal_showcase_default',
  'category_mismatch',
]);

const RELATION_ROLE_ENUM = z.enum([
  'ammo_projectile',
  'muzzle_or_hit_vfx',
  'sfx_audio',
  'snap_module',
  'variant_2d_3d',
  'custom',
]);

const RELATION_SCHEMA = z.object({
  targetId: z.string(),
  role: RELATION_ROLE_ENUM,
  note: z.string().optional(),
});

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

function readUiHtml(filename: 'app.html' | 'card.html'): string {
  const envOverride = filename === 'app.html' ? process.env.GAME_ASSETS_HTML : process.env.GAME_ASSETS_CARD_HTML;
  const candidates = [
    envOverride,
    path.resolve(__dirname, filename),
    path.resolve(__dirname, '..', 'dist', filename),
    // Fallback to app.html if card.html hasn't been built separately
    ...(filename === 'card.html'
      ? [path.resolve(__dirname, 'app.html'), path.resolve(__dirname, '..', 'dist', 'app.html')]
      : []),
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
    } catch {
      // try next
    }
  }
  return `<!doctype html><html><body style="font-family:system-ui;padding:24px;"><h3>游戏素材库 UI 文件缺失</h3><p>未找到 dist/${filename}。</p></body></html>`;
}

function buildResourceCsp() {
  const origins: string[] = [];
  for (const port of PREVIEW_PORTS) {
    origins.push(`http://127.0.0.1:${port}`, `http://localhost:${port}`);
  }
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
  version: '2.1.0',
});

// --- UI Resources ---

registerAppResource(
  server,
  '游戏素材库工作台',
  VAULT_URI,
  {
    description:
      '本地游戏素材库主界面（支持合集/多维组合筛选、四角色文件分栏、单文件级像素序列帧、3D旋转预览、源工程同步与一键导出到游戏工程）。',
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
        text: readUiHtml('app.html'),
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
    description: '在聊天框中直观展示刚保存或检索到的游戏素材轻量预览卡片。',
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
        text: readUiHtml('card.html'),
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
      asset_id: z.string().optional().describe('可选：打开时直接选中的素材 ID 或 slug。'),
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
    const resolvedSelected = args?.asset_id ? vault.getById(args.asset_id)?.id || args.asset_id : undefined;
    const inlineSize = Buffer.byteLength(JSON.stringify(bootstrap), 'utf8');
    const payload: AppPayload = {
      viewMode: 'vault',
      initialQuery: args?.query,
      initialCategory: (args?.category as AssetCategory | 'all' | undefined) || 'all',
      initialCollection: args?.collection,
      selectedAssetId: resolvedSelected,
      previewBaseUrl: bootstrap.previewBaseUrl,
      vaultDir: bootstrap.settings.vaultDir,
      themeMode: bootstrap.settings.themeMode,
      // Omit inline bootstrap if vault grows large (>750KB) so CallToolResult never hits the 1 MiB trajectory cap;
      // VaultApp fetches app_get_bootstrap automatically upon connect.
      ...(inlineSize <= MAX_INLINE_BOOTSTRAP_BYTES ? { bootstrap } : {}),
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
      asset_ids: z.array(z.string()).min(1).max(6).describe('要展示的素材 ID 或 slug 列表。'),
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
    const settings = store.getSettings();
    const matched = args.asset_ids
      .map((id) => vault.getById(id))
      .filter((a): a is NonNullable<typeof a> => Boolean(a));
    const payload: AppPayload = {
      viewMode: 'card',
      cardTitle: args.title || (matched.length === 1 ? matched[0].name : `素材库结果（${matched.length} 项）`),
      cardSubtitle: args.subtitle || `本地目录：${settings.vaultDir}`,
      cardAssets: matched,
      previewBaseUrl: previewHttp.getBaseUrl(),
      vaultDir: settings.vaultDir,
      themeMode: settings.themeMode,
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
      '按多关键词（空格分词 AND 匹配）、合集、素材大类、内容用途、美术风格、适用游戏类型或来源工具（均支持子串模糊匹配）搜索本地游戏素材库。',
    inputSchema: {
      query: z.string().optional().describe('关键词（支持空格分隔多词组合，匹配名称、slug、合集、标签、制作说明、技术规格、文件名）。'),
      category: z
        .enum(['all', 'pixel', 'image2d', 'live2d', 'model3d', 'vfx', 'audio', 'ui', 'other'])
        .optional()
        .describe('素材大类。'),
      collection: z.string().optional().describe('所属合集/项目包名称（支持子串匹配）。'),
      usage_tag: z.string().optional().describe('内容用途标签（支持子串匹配，如 立绘、场景、武器）。'),
      style_tag: z.string().optional().describe('美术风格标签（支持子串匹配，如 像素、HD-2D、二次元、科幻）。'),
      genre_tag: z.string().optional().describe('适用游戏类型标签（支持子串匹配，如 横版、RPG、肉鸽）。'),
      source_tool: z.string().optional().describe('来源工具（如 ComfyUI、Blender、Aseprite）。'),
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
      slug: a.slug,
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
      '获取某个素材的完整文件路径列表（按成品/引擎组件/预览/源码四角色分组含尺寸）、技术规格、单文件序列帧配置、制作说明、ComfyUI 提示词与色板。',
    inputSchema: {
      asset_id: z.string().describe('素材 ID 或 slug。'),
    },
  },
  async (args) => {
    const item = vault.getById(args.asset_id);
    if (!item) {
      return makeResult({ error: 'not_found' }, `未找到素材 ID：${args.asset_id}`);
    }
    const lookup = new Map(
      vault.list().map((a) => [a.id, { id: a.id, name: a.name, slug: a.slug, folderPath: a.folderPath }]),
    );
    const markdown = formatAssetReferenceMarkdown([item], lookup);
    return makeResult({ asset: item }, markdown);
  },
);

server.registerTool(
  'save_asset',
  {
    title: '保存新素材到素材库',
    description:
      '将本地文件或文件夹复制到用户的游戏素材库中新建条目，并写入英文 slug、合集、标签、技术规格、单文件序列帧配置、文件角色覆盖与制作说明（若需更新已有素材请改用 update_asset）。',
    inputSchema: {
      paths: z.array(z.string()).min(1).describe('要收入素材库的本地文件或文件夹绝对路径列表。'),
      name: z.string().optional().describe('素材中文/可读显示名称（默认取文件名或文件夹名）。'),
      slug: z
        .string()
        .optional()
        .describe('可选：干净的英文 snake_case 标识符（如 silver_blue_pulse_rifle），用于落盘目录名与导出到游戏工程的子目录名。'),
      category: CATEGORY_ENUM.optional().describe('素材大类（可省略，会自动识别）。'),
      collections: z.array(z.string()).optional().describe('可选：所属合集/项目包名称列表，如 ["星界女武神"]。'),
      usage_tags: z.array(z.string()).optional().describe('内容用途标签，如 ["角色立绘"]、["场景/背景"]。'),
      style_tags: z.array(z.string()).optional().describe('美术风格标签，如 ["像素风", "HD-2D"]。'),
      genre_tags: z.array(z.string()).optional().describe('适用游戏类型标签。'),
      source_tool: z.string().optional().describe('来源工具，如 ComfyUI、Blender、Aseprite、AI 生成。'),
      notes: z.string().optional().describe('制作说明（用了什么方法、提示词、参数、色板、以后怎么复用等）。'),
      palette: z.array(z.string()).optional().describe('可选：关键色板 Hex 列表。'),
      spec: SPEC_SCHEMA.optional().describe('可选：结构化美术/引擎技术规格（baseSize/perspective/facing/outline/anchors/engineTarget）。'),
      relations: z
        .array(RELATION_SCHEMA)
        .optional()
        .describe('可选：配套关联素材列表（如枪械关联弹药/特效/音效/2D↔3D同源版：{ targetId, role, note? }）。'),
      source_project_path: z.string().optional().describe('可选：关联的源开发工程目录路径。'),
      sprite_map: z.record(z.string(), SPRITE_PATCH_SCHEMA).optional().describe('可选：单文件级序列帧配置映射（文件名 -> {enabled, cols, rows, fps}）。'),
      file_roles: z
        .record(z.string(), FILE_ROLE_ENUM)
        .optional()
        .describe('可选：单文件角色覆盖（relPath -> deliverable | engine | preview | source），精确控制哪些文件导出到游戏工程。'),
      file_labels: z
        .record(z.string(), z.string())
        .optional()
        .describe('可选：单文件中文语义名称映射（文件名或相对路径 -> 中文显示名，如 {"anim_reload_strip.png": "换弹质检帧条"}）。'),
      auto_normalize: z
        .boolean()
        .optional()
        .describe('可选：是否自动按 main/ engine/ gallery/ source/ 标准目录模板整理（默认 true，且自动保护 HTML/Live2D 相对路径引用）。'),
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
      slug: args.slug,
      autoNormalize: args.auto_normalize !== false,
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
        relations: args.relations as AssetRelation[] | undefined,
        sourceProjectPath: args.source_project_path,
        spriteMap: args.sprite_map,
        fileRoles: args.file_roles,
        fileLabels: args.file_labels,
        sprite: spritePatch,
      },
    });
    const previewHints = vault.diagnosePreviewHealth(created);
    const hintSuffix =
      previewHints.length > 0 ? `\n\n预览体检建议：\n${previewHints.map((h) => `- ${h}`).join('\n')}` : '';
    return makeResult(
      { asset: created, previewHints },
      `已收入素材库：[${created.id}] ${created.name}（slug: ${created.slug} · ${getCategoryLabel(created.category)}），保存在 ${created.folderPath}。${hintSuffix}`,
    );
  },
);

server.registerTool(
  'update_asset',
  {
    title: '增量更新既有素材与同步源工程',
    description:
      '对素材库中已有的素材补全或修改名称、英文 slug、技术规格 spec、合集、标签、序列帧配置 sprite_map、文件角色 file_roles，或向既有素材追加新动作/贴图文件（add_paths）、从关联源工程同步最新修改（sync_from_source），避免产生重复 _2 条目。',
    inputSchema: {
      asset_id: z.string().describe('要更新的素材 ID 或 slug。'),
      name: z.string().optional().describe('更新显示名称。'),
      slug: z.string().optional().describe('更新导出用英文 snake_case slug。'),
      category: CATEGORY_ENUM.optional().describe('更新素材大类。'),
      collections: z.array(z.string()).optional().describe('替换为指定合集列表。'),
      usage_tags: z.array(z.string()).optional().describe('更新内容用途标签列表。'),
      style_tags: z.array(z.string()).optional().describe('更新美术风格标签列表。'),
      genre_tags: z.array(z.string()).optional().describe('更新适用游戏类型标签列表。'),
      source_tool: z.string().optional().describe('更新来源工具。'),
      notes: z.string().optional().describe('覆盖完整制作说明。'),
      append_notes: z.string().optional().describe('在原有制作说明末尾追加补充记录。'),
      palette: z.array(z.string()).optional().describe('更新调色板 Hex 列表。'),
      favorite: z.boolean().optional().describe('设置或取消收藏。'),
      spec: SPEC_SCHEMA.optional().describe('增量合并更新技术规格字段。'),
      relations: z
        .array(RELATION_SCHEMA)
        .optional()
        .describe('可选：更新该素材的配套关联素材列表（{ targetId, role, note? }）。'),
      source_project_path: z.string().optional().describe('更新关联源开发工程目录路径。'),
      sprite_map: z.record(z.string(), SPRITE_PATCH_SCHEMA).optional().describe('增量合并更新单文件级序列帧配置。'),
      file_roles: z
        .record(z.string(), FILE_ROLE_ENUM)
        .optional()
        .describe('增量覆盖单文件角色（deliverable | engine | preview | source）。'),
      file_labels: z
        .record(z.string(), z.string())
        .optional()
        .describe('可选：增量更新单文件中文语义显示名映射。'),
      add_paths: z
        .array(z.string())
        .optional()
        .describe('可选：将新的本地文件或子文件夹追加/覆盖拷入该素材目录（如新增一条动画序列帧或修补后的 Shader）。'),
      sync_from_source: z
        .boolean()
        .optional()
        .describe('可选：设为 true 时自动从关联的 source_project_path 同步同名已更新文件。'),
      normalize_layout: z
        .boolean()
        .optional()
        .describe('可选：设为 true 时将旧素材目录一键整理为 main/ engine/ gallery/ source/ 标准分层结构并自动更新元数据引用。'),
      rename_folder_to_slug: z
        .boolean()
        .optional()
        .describe('可选：设为 true 时将中文/旧版物理文件夹名重命名为干净英文 slug。'),
      auto_repair: z
        .boolean()
        .optional()
        .describe('可选：设为 true 时自动检测并修复素材格式异常（如误开序列帧的 3D 质检图、未切片的宽幅序列帧、同台总览默认指向等）。'),
    },
  },
  async (args) => {
    const patch: Partial<AssetMetaDisk> = {};
    if (args.name !== undefined) patch.name = args.name;
    if (args.slug !== undefined) patch.slug = args.slug;
    if (args.category !== undefined) patch.category = args.category;
    if (args.collections !== undefined) patch.collections = args.collections;
    if (args.usage_tags !== undefined) patch.usageTags = args.usage_tags;
    if (args.style_tags !== undefined) patch.styleTags = args.style_tags;
    if (args.genre_tags !== undefined) patch.genreTags = args.genre_tags;
    if (args.source_tool !== undefined) patch.sourceTool = args.source_tool;
    if (args.notes !== undefined) patch.notes = args.notes;
    if (args.palette !== undefined) patch.palette = args.palette;
    if (args.favorite !== undefined) patch.favorite = args.favorite;
    if (args.spec !== undefined) patch.spec = args.spec;
    if (args.relations !== undefined) patch.relations = args.relations as AssetRelation[];
    if (args.source_project_path !== undefined) patch.sourceProjectPath = args.source_project_path;
    if (args.sprite_map !== undefined) patch.spriteMap = args.sprite_map;
    if (args.file_roles !== undefined) patch.fileRoles = args.file_roles;
    if (args.file_labels !== undefined) patch.fileLabels = args.file_labels;

    const res = vault.modifyExistingAsset({
      id: args.asset_id,
      addPaths: args.add_paths,
      syncFromSource: args.sync_from_source,
      normalizeLayout: args.normalize_layout,
      renameFolderToSlug: args.rename_folder_to_slug,
      autoRepair: args.auto_repair,
      patch,
      appendNotes: args.append_notes,
    });
    const previewHints = vault.diagnosePreviewHealth(res.asset);
    const extras: string[] = [];
    if (res.addedFiles.length > 0) extras.push(`追加文件 ${res.addedFiles.length} 项 (${res.addedFiles.join(', ')})`);
    if (res.syncedFiles.length > 0) extras.push(`从源工程同步 ${res.syncedFiles.length} 项 (${res.syncedFiles.join(', ')})`);
    if (res.movedFiles.length > 0) extras.push(`标准化归整 ${res.movedFiles.length} 个文件`);
    if (res.repairedCodes.length > 0) extras.push(`修复项: ${res.repairedCodes.join(', ')}`);
    const hintSuffix =
      previewHints.length > 0 ? `\n\n预览体检建议：\n${previewHints.map((h) => `- ${h}`).join('\n')}` : '';

    return makeResult(
      { ...res, previewHints },
      `已更新素材：[${res.asset.id}] ${res.asset.name}（slug: ${res.asset.slug}）${extras.length ? ' · ' + extras.join('；') : ''}。${hintSuffix}`,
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
      '将素材库中的指定素材导出到目标游戏工程目录（基于四角色自动跳过预览 HTML、渲染海报、.blend 源文件与构建脚本，仅拷贝 deliverable 成品与 engine 组件；Godot 工程自动按干净英文 slug 落入 assets/<slug>/，并可选自动生成 SpriteFrames .tres 动画资源）。',
    inputSchema: {
      asset_id: z.string().describe('要导出的素材 ID 或 slug。'),
      target_dir: z.string().describe('目标游戏工程目录路径（例如 D:\\Projects\\my-godot-game）。'),
      include_preview: z.boolean().optional().describe('是否一并复制预览 HTML/渲染封面图（默认 false）。'),
      subfolder_name: z.string().optional().describe('可选：自定义导出子目录名（默认取素材的英文 slug）。'),
      generate_godot_tres: z
        .boolean()
        .optional()
        .describe('可选：当目标为 Godot 4 工程且素材配有序列帧 spriteMap 时，是否自动生成可直接挂载 AnimatedSprite2D 的 <slug>_frames.tres 资源（默认 false）。'),
      include_related: z
        .boolean()
        .optional()
        .describe('可选：设为 true 时连带导出该素材在 relations 中绑定的配套资产（如枪械配套弹药、特效与音效，默认 false）。'),
    },
  },
  async (args) => {
    const res = vault.exportToProject({
      assetId: args.asset_id,
      targetDir: args.target_dir,
      includePreview: Boolean(args.include_preview),
      subfolderName: args.subfolder_name,
      generateGodotTres: Boolean(args.generate_godot_tres),
      includeRelated: Boolean(args.include_related),
    });
    const genMsg = res.generatedFiles.length > 0 ? `，并自动生成 ${res.generatedFiles.join(', ')}` : '';
    const relMsg =
      res.exportedRelated && res.exportedRelated.length > 0
        ? `；连带导出 ${res.exportedRelated.length} 项配套资产（${res.exportedRelated.map((r) => `${r.name} -> ${r.slug}`).join('、')}）`
        : '';
    const warnMsg = res.warnings.length > 0 ? `\n注意：\n${res.warnings.map((w) => `- ${w}`).join('\n')}` : '';
    return makeResult(
      res,
      `已导出 ${res.copiedFiles.length} 个引擎文件到 ${res.exportedDir}${res.isGodotProject ? '（已识别为 Godot 工程）' : ''}${genMsg}${relMsg}。${warnMsg}`,
    );
  },
);

server.registerTool(
  'rollback_asset',
  {
    title: '查看或一键回退素材历史快照',
    description:
      '查看某个素材在写入/覆盖/源工程同步/目录整理前自动留存的历史快照（_versions/，最多保留最近 8 版），或将素材一键安全回退到指定历史版本（回退前也会自动为当前版本拍保护快照）。',
    inputSchema: {
      action: z.enum(['list', 'restore']).describe('list 查看快照列表；restore 回退至指定 version_id。'),
      asset_id: z.string().describe('素材 ID 或 slug。'),
      version_id: z.string().optional().describe('当 action 为 restore 时必填：要回退的目标快照 ID。'),
    },
  },
  async (args) => {
    if (args.action === 'list') {
      const versions = vault.listAssetVersions(args.asset_id);
      return makeResult(
        { assetId: args.asset_id, count: versions.length, versions },
        versions.length === 0
          ? `素材「${args.asset_id}」暂无历史快照（后续覆盖、追加、同步或修复前会自动留存快照）。`
          : `素材「${args.asset_id}」共有 ${versions.length} 个可回退历史快照：\n` +
              versions
                .map((v) => `- [${v.id}] ${v.createdAt} · ${v.reason}（${v.fileCount} 文件）`)
                .join('\n'),
      );
    }
    if (!args.version_id?.trim()) {
      throw new Error('执行 restore 时必须提供 version_id');
    }
    const res = vault.rollbackAssetVersion(args.asset_id, args.version_id);
    return makeResult(
      res,
      `已将素材「${res.asset.name}」安全回退到快照 ${res.restored.id}（${res.restored.reason}），回退前状态已自动备份至 ${res.safetyBackup?.id || '本地快照'}。`,
    );
  },
);

server.registerTool(
  'scan_vault',
  {
    title: '扫描刷新素材库（支持全库一键标准化与格式修复）',
    description:
      '重新扫描本地游戏素材库文件夹；可选传入 batch_repair_all: true 一键对全库所有旧素材批量执行标准目录归整（main/engine/gallery/source）与格式异常自动修复，无需逐个点击。',
    inputSchema: {
      batch_repair_all: z
        .boolean()
        .optional()
        .describe('可选：设为 true 时一键扫描并修复全库所有素材的散乱目录与格式配置问题。'),
      rename_folders_to_slug: z
        .boolean()
        .optional()
        .describe('可选：配合 batch_repair_all 使用，设为 true 时一并将旧版中文/符号目录名重命名为干净英文 slug。'),
    },
  },
  async (args) => {
    vault.scan(true);
    if (args?.batch_repair_all) {
      const batch = vault.batchRepairAllAssets({
        normalizeLayout: true,
        renameFolderToSlug: Boolean(args.rename_folders_to_slug),
        fixFormatIssues: true,
      });
      return makeResult(
        { vaultDir: vault.getVaultDir(), count: batch.summary.totalAssets, batch },
        `已完成全库一键标准化与格式修复：共处理 ${batch.processedAssets} 项素材（归整 ${batch.totalMovedFiles} 个文件，重命名目录 ${batch.totalRenamedFolders} 个，修复格式项 ${batch.totalRepairedIssues} 处；当前健康素材 ${batch.summary.healthyAssets}/${batch.summary.totalAssets}）。`,
      );
    }
    const summary = vault.diagnoseAllAssets();
    return makeResult(
      { vaultDir: vault.getVaultDir(), count: summary.totalAssets, health: summary },
      `扫描完成：${vault.getVaultDir()} 当前共有 ${summary.totalAssets} 项素材（其中 ${summary.assetsWithIssues} 项可标准化归整或修复格式）。`,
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
    description: 'App-only: force rescan vault directory on disk.',
    _meta: APP_ONLY_META,
  },
  async () => {
    vault.scan(true);
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
    return makeResult(bootstrap, 'ok');
  },
);

server.registerTool(
  'app_update_asset',
  {
    title: 'Update Asset Metadata',
    description: 'App-only: update name, slug, collections, tags, spec, notes, favorite, palette, fileRoles, or sprite settings.',
    inputSchema: {
      id: z.string(),
      name: z.string().optional(),
      slug: z.string().optional(),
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
      fileRoles: z.record(z.string(), DISK_FILE_ROLE_ENUM).optional(),
      fileLabels: z.record(z.string(), z.string()).optional(),
      spec: SPEC_SCHEMA.optional(),
      relations: z.array(RELATION_SCHEMA).optional(),
      sourceProjectPath: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const { id, ...patch } = args;
    const asset = vault.updateAsset(id, patch as Partial<AssetMetaDisk>);
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
    return makeResult({ asset, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_diagnose_all_assets',
  {
    title: 'Diagnose Entire Vault Health',
    description: 'App-only: scan all assets in the vault and return a summary of layout & format issues.',
    _meta: APP_ONLY_META,
  },
  async () => {
    const summary = vault.diagnoseAllAssets();
    return makeResult({ summary }, 'ok');
  },
);

server.registerTool(
  'app_batch_repair_assets',
  {
    title: 'One-Click Batch Normalize & Repair Vault Assets',
    description: 'App-only: batch normalize layouts and fix format issues across all or selected assets in one click.',
    inputSchema: {
      assetIds: z.array(z.string()).optional(),
      normalizeLayout: z.boolean().optional(),
      renameFolderToSlug: z.boolean().optional(),
      fixFormatIssues: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const res = vault.batchRepairAllAssets({
      assetIds: args.assetIds,
      normalizeLayout: args.normalizeLayout,
      renameFolderToSlug: args.renameFolderToSlug,
      fixFormatIssues: args.fixFormatIssues,
    });
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
    return makeResult({ ...res, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_diagnose_asset',
  {
    title: 'Diagnose Asset Package Layout & Format Health',
    description: 'App-only: inspect an asset for unorganized flat layout, legacy folder names, or sprite/preview format issues.',
    inputSchema: {
      id: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const report = vault.diagnoseAsset(args.id);
    return makeResult({ report }, 'ok');
  },
);

server.registerTool(
  'app_repair_asset',
  {
    title: 'Normalize Package Layout & Repair Asset Format Issues',
    description: 'App-only: standardize directory layout into main/engine/gallery/source and/or fix detected format issues.',
    inputSchema: {
      id: z.string(),
      normalizeLayout: z.boolean().optional(),
      renameFolderToSlug: z.boolean().optional(),
      issueCodes: z.array(ISSUE_CODE_ENUM).optional(),
      customSpriteOverrides: z
        .record(
          z.string(),
          z.object({
            cols: z.number(),
            rows: z.number(),
            fps: z.number(),
          }),
        )
        .optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const res = vault.repairAndNormalizeAsset({
      id: args.id,
      normalizeLayout: args.normalizeLayout,
      renameFolderToSlug: args.renameFolderToSlug,
      issueCodes: args.issueCodes as FormatIssueCode[] | undefined,
      customSpriteOverrides: args.customSpriteOverrides,
    });
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
    return makeResult({ ...res, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_write_asset_files',
  {
    title: 'Write Or Overwrite Modified Files In Existing Asset',
    description: 'App-only: save recolored spritesheets, tuned .glb, or captured cover.png directly into an existing asset.',
    inputSchema: {
      id: z.string(),
      files: z.array(
        z.object({
          relPath: z.string(),
          base64: z.string(),
        }),
      ),
      setPreviewFile: z.string().optional(),
      palette: z.array(z.string()).optional(),
      notesAppend: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const asset = vault.writeAssetFiles(args);
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
    return makeResult({ asset, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_save_variant_asset',
  {
    title: 'Save Recolored Or Tuned Asset As New Variant',
    description: 'App-only: clone source asset metadata/spec/animations and write recolored PNGs or tuned GLB into a new variant asset.',
    inputSchema: {
      sourceAssetId: z.string(),
      name: z.string(),
      slug: z.string().optional(),
      files: z.array(
        z.object({
          relPath: z.string(),
          base64: z.string(),
        }),
      ),
      palette: z.array(z.string()).optional(),
      notesAppend: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const asset = vault.saveVariantAsset(args);
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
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
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
    return makeResult({ asset, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_update_file_role',
  {
    title: 'Update Single File Export Role',
    description: 'App-only: override file role (deliverable | engine | preview | source) for clean export filtering.',
    inputSchema: {
      id: z.string(),
      relPath: z.string(),
      role: FILE_ROLE_ENUM,
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const asset = vault.updateFileRole(args.id, args.relPath, args.role as FileRole);
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
    return makeResult({ asset, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_sync_from_source',
  {
    title: 'Sync Updated Files From Source Project',
    description: 'App-only: refresh matching modified files inside an asset folder from its linked sourceProjectPath.',
    inputSchema: {
      id: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const res = vault.syncAssetFromSource(args.id);
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
    return makeResult({ ...res, bootstrap }, 'ok');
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
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
    return makeResult({ ...detail, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_list_versions',
  {
    title: 'List Asset Rollback Snapshots',
    description: 'App-only: list automatic pre-write rollback snapshots stored in _versions/ for an asset.',
    inputSchema: {
      id: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const versions = vault.listAssetVersions(args.id);
    return makeResult({ versions }, 'ok');
  },
);

server.registerTool(
  'app_rollback_version',
  {
    title: 'Rollback Asset To Historical Snapshot',
    description: 'App-only: restore an asset folder to a selected _versions/ snapshot with safety backup.',
    inputSchema: {
      id: z.string(),
      versionId: z.string(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    const res = vault.rollbackAssetVersion(args.id, args.versionId);
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
    return makeResult({ ...res, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_batch_update_assets',
  {
    title: 'Batch Organize Selected Assets',
    description: 'App-only: batch assign, move, or remove collections, category, tags, or companion relations for multiple assets at once.',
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
      addRelation: RELATION_SCHEMA.optional(),
      removeRelationTargetId: z.string().optional(),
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
      addRelation: args.addRelation as AssetRelation | undefined,
      removeRelationTargetId: args.removeRelationTargetId,
    });
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
    return makeResult({ updatedCount, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_export_to_project',
  {
    title: 'Export Asset To Game Project',
    description: 'App-only: open a native folder picker (or use supplied targetDir) and copy engine-ready files (optionally with linked companion assets) into a game project.',
    inputSchema: {
      assetId: z.string(),
      targetDir: z.string().optional(),
      includePreview: z.boolean().optional(),
      generateGodotTres: z.boolean().optional(),
      includeRelated: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async (args) => {
    let targetDir = (args.targetDir || '').trim();
    if (!targetDir) {
      const picked = await vault.pickNativeDialog(
        'folder',
        '选择要导出到的游戏工程目录（支持 Godot 工程根目录）',
        path.dirname(vault.getVaultDir()),
      );
      if (picked.length === 0) {
        return makeResult({ cancelled: true }, 'cancelled');
      }
      targetDir = picked[0];
    }
    const res = vault.exportToProject({
      assetId: args.assetId,
      targetDir,
      includePreview: Boolean(args.includePreview),
      generateGodotTres: Boolean(args.generateGodotTres),
      includeRelated: Boolean(args.includeRelated),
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
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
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
      slug: z.string().optional(),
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
      slug: args.slug,
      files: args.files,
      meta: {
        category: args.category,
        collections: args.collections,
        sourceTool: args.sourceTool,
        notes: args.notes,
      },
    });
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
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
      slug: z.string().optional(),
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
      slug: args.slug,
      meta: {
        category: args.category,
        collections: args.collections,
        sourceTool: args.sourceTool,
        notes: args.notes,
      },
    });
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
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
      slug: z.string().optional(),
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
        slug: args.slug,
        meta: {
          category: args.category,
          collections: args.collections,
          sourceTool: args.sourceTool,
          notes: args.notes,
        },
      });
      const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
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
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
    return makeResult({ ...res, bootstrap }, 'ok');
  },
);

server.registerTool(
  'app_open_local',
  {
    title: 'Open Local File Or App',
    description: 'App-only: open asset file/folder/source project in Windows Explorer, default app, or Blender.',
    inputSchema: {
      assetId: z.string().optional(),
      relPath: z.string().optional(),
      mode: z.enum(['folder', 'default', 'blender', 'vault', 'source_project']),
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
    description: 'App-only: update vault directory, Blender path, or theme preference.',
    inputSchema: {
      vaultDir: z.string().optional(),
      blenderPath: z.string().optional(),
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
    const bootstrap = vault.buildBootstrap(previewHttp.getBaseUrl(), { rescan: false });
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
    await copyUtf8ToWindowsClipboard(args.text);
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
