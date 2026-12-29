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

export type FileRole = 'showcase' | 'engine' | 'source';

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

export interface AssetMetaDisk {
  name?: string;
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
  fileRoles?: Record<string, FileRole>;
  spec?: AssetSpec;
  sourceProjectPath?: string;
  comfyPrompt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AssetItem {
  id: string;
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
  sprite: SpriteConfig;
  spriteMap: Record<string, SpriteConfig>;
  spec: AssetSpec;
  sourceProjectPath: string;
  comfyPrompt: string;
  folderPath: string;
  isLooseFile: boolean;
  hasMetaFile: boolean;
  createdAt: string;
  updatedAt: string;
  totalSize: number;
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
  godotPath: string;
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
  cardTitle?: string;
  cardSubtitle?: string;
  cardAssets?: AssetItem[];
  bootstrap?: VaultBootstrap;
}
