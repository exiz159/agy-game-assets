export type AssetCategory =
  | 'pixel'
  | 'image2d'
  | 'live2d'
  | 'model3d'
  | 'vfx'
  | 'audio'
  | 'ui'
  | 'other';

export type FileKind =
  | 'image'
  | 'video'
  | 'model3d'
  | 'blend'
  | 'audio'
  | 'html'
  | 'code'
  | 'live2d'
  | 'other';

/**
 * 4-tier file role system (v1.3+):
 * - deliverable: Primary game-ready outputs (.glb, sprite sheets, cutouts, audio, .tscn/.tres) -> Exported
 * - engine: Engine runtime dependencies (.gdshader, masks/PBR maps, Live2D rig.json/parts/runtime) -> Exported
 * - preview: Human/AI inspection previews (.html viewers, cover/hero/showcase posters, demo .gif) -> Skipped on export by default
 * - source: Authoring source & build scripts (.blend, .aseprite, .py/.ts build scripts, docs) -> Skipped on export
 */
export type FileRole = 'deliverable' | 'engine' | 'preview' | 'source';
export type DiskFileRole = FileRole | 'showcase';

export interface AssetFileInfo {
  name: string;
  relPath: string;
  ext: string;
  size: number;
  kind: FileKind;
  role: FileRole;
  width?: number;
  height?: number;
}

export interface SpriteConfig {
  enabled: boolean;
  cols: number;
  rows: number;
  frameCount: number;
  fps: number;
  scale: number;
  pixelated: boolean;
  frameFiles?: string[];
}

export interface AssetSpec {
  baseSize?: string;
  perspective?: string;
  facing?: string;
  outline?: string;
  anchors?: string;
  engineTarget?: string;
}

export type AssetRelationRole =
  | 'ammo_projectile'
  | 'muzzle_or_hit_vfx'
  | 'sfx_audio'
  | 'snap_module'
  | 'variant_2d_3d'
  | 'custom';

export interface AssetRelation {
  targetId: string;
  role: AssetRelationRole;
  note?: string;
}

export interface AssetSnapshotInfo {
  id: string;
  createdAt: string;
  reason: string;
  fileCount: number;
  totalSize: number;
  files: string[];
  skippedLargeFiles?: string[];
}

export interface AssetMetaDisk {
  name?: string;
  slug?: string;
  category?: AssetCategory;
  collections?: string[];
  usageTags?: string[];
  styleTags?: string[];
  genreTags?: string[];
  sourceTool?: string;
  notes?: string;
  palette?: string[];
  favorite?: boolean;
  primaryFile?: string;
  previewFile?: string;
  preview3dFile?: string;
  sprite?: Partial<SpriteConfig>;
  spriteMap?: Record<string, Partial<SpriteConfig>>;
  fileRoles?: Record<string, DiskFileRole>;
  fileLabels?: Record<string, string>;
  spec?: AssetSpec;
  relations?: AssetRelation[];
  sourceProjectPath?: string;
  comfyPrompt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AssetItem {
  id: string;
  slug: string;
  name: string;
  category: AssetCategory;
  collections: string[];
  usageTags: string[];
  styleTags: string[];
  genreTags: string[];
  sourceTool: string;
  notes: string;
  palette: string[];
  favorite: boolean;
  primaryFile: string;
  previewFile: string;
  preview3dFile: string;
  files: AssetFileInfo[];
  filesTruncated?: boolean;
  sprite: SpriteConfig;
  spriteMap: Record<string, SpriteConfig>;
  fileRolesOverride?: Record<string, FileRole>;
  fileLabels?: Record<string, string>;
  spec: AssetSpec;
  relations: AssetRelation[];
  sourceProjectPath: string;
  comfyPrompt: string;
  folderPath: string;
  isLooseFile: boolean;
  hasMetaFile: boolean;
  createdAt: string;
  updatedAt: string;
  totalSize: number;
}

export type FormatIssueCode =
  | 'loose_single_file'
  | 'flat_unorganized_layout'
  | 'non_ascii_folder_name'
  | 'quoted_or_stale_meta_keys'
  | 'misconfigured_preview_sprite'
  | 'misconfigured_static_base_sprite'
  | 'unconfigured_pixel_strip'
  | 'suboptimal_showcase_default'
  | 'category_mismatch';

export interface AssetFormatIssue {
  code: FormatIssueCode;
  severity: 'warning' | 'info';
  title: string;
  detail: string;
  autoFixable: boolean;
  targetRelPath?: string;
  suggestedSprite?: {
    cols: number;
    rows: number;
    fps: number;
  };
}

export interface FileMovePlanItem {
  fromRel: string;
  toRel: string;
  role: FileRole;
  bucket: 'main' | 'engine' | 'gallery' | 'source' | 'root';
}

export interface AssetHealthReport {
  assetId: string;
  isStandardLayout: boolean;
  hasNonAsciiFolder: boolean;
  suggestedSlug: string;
  issues: AssetFormatIssue[];
  movePlan: FileMovePlanItem[];
  protectedFiles: string[];
}

export interface VaultHealthAssetSummary {
  assetId: string;
  name: string;
  slug: string;
  category: AssetCategory;
  isStandardLayout: boolean;
  hasNonAsciiFolder: boolean;
  moveCount: number;
  issues: AssetFormatIssue[];
}

export interface VaultHealthSummary {
  totalAssets: number;
  healthyAssets: number;
  assetsWithIssues: number;
  totalIssues: number;
  totalMovesPlanned: number;
  nonAsciiFolders: number;
  items: VaultHealthAssetSummary[];
}

export interface VaultCustomControl {
  id: string;
  label: string;
  type: 'slider' | 'select' | 'toggle' | 'color' | 'button';
  value?: number | string | boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ label: string; value: string }>;
}

export interface CustomTaxonomy {
  collections: string[];
  usageTags: string[];
  styleTags: string[];
  genreTags: string[];
  sourceTools: string[];
}

export interface VaultSettings {
  vaultDir: string;
  blenderPath: string;
  themeMode: 'auto' | 'dark' | 'light';
  customTaxonomy: CustomTaxonomy;
}

export interface VaultBootstrap {
  settings: VaultSettings;
  previewBaseUrl: string;
  assets: AssetItem[];
  allCollections: string[];
  allUsageTags: string[];
  allStyleTags: string[];
  allGenreTags: string[];
  allSourceTools: string[];
  categoryCounts: Record<string, number>;
  collectionCounts: Record<string, number>;
  usageCounts: Record<string, number>;
  styleCounts: Record<string, number>;
  genreCounts: Record<string, number>;
  sourceCounts: Record<string, number>;
}

export interface AppPayload {
  viewMode: 'vault' | 'card';
  initialQuery?: string;
  initialCategory?: AssetCategory | 'all';
  initialCollection?: string;
  selectedAssetId?: string;
  previewBaseUrl?: string;
  vaultDir?: string;
  themeMode?: 'auto' | 'dark' | 'light';
  cardTitle?: string;
  cardSubtitle?: string;
  cardAssets?: AssetItem[];
  bootstrap?: VaultBootstrap;
}
