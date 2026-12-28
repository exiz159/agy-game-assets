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

export interface AssetFileInfo {
  name: string;
  relPath: string;
  ext: string;
  size: number;
  kind: FileKind;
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

export interface AssetMetaDisk {
  name?: string;
  category?: AssetCategory;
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
  comfyPrompt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AssetItem {
  id: string;
  name: string;
  category: AssetCategory;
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
  comfyPrompt: string;
  folderPath: string;
  isLooseFile: boolean;
  hasMetaFile: boolean;
  createdAt: string;
  updatedAt: string;
  totalSize: number;
}

export interface CustomTaxonomy {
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
  allUsageTags: string[];
  allStyleTags: string[];
  allGenreTags: string[];
  allSourceTools: string[];
  categoryCounts: Record<string, number>;
}

export interface AppPayload {
  viewMode: 'vault' | 'card';
  initialQuery?: string;
  initialCategory?: AssetCategory | 'all';
  selectedAssetId?: string;
  cardTitle?: string;
  cardSubtitle?: string;
  cardAssets?: AssetItem[];
  bootstrap?: VaultBootstrap;
}
