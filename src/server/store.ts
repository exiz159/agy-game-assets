import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CustomTaxonomy, VaultSettings } from '../shared/types.js';

function detectDefaultVaultDir(): string {
  const preferred = 'D:\\Projects\\_game_assets';
  try {
    if (process.platform === 'win32' && (fs.existsSync(preferred) || fs.existsSync('D:\\Projects'))) {
      return preferred;
    }
  } catch {
    // ignore
  }
  return path.join(os.homedir(), 'GameAssets');
}

const DEFAULT_VAULT_DIR = detectDefaultVaultDir();

function detectDefaultBlender(): string {
  const candidates = [
    'D:\\Blender\\blender.exe',
    'D:\\blender\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.3\\blender.exe',
    'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // ignore
    }
  }
  return 'D:\\Blender\\blender.exe';
}

function detectDefaultGodot(): string {
  const candidates = [
    'D:\\Godot_v4.8-stable_win64.exe\\Godot_v4.8-stable_win64.exe',
    'D:\\Godot\\Godot.exe',
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // ignore
    }
  }
  return 'D:\\Godot_v4.8-stable_win64.exe\\Godot_v4.8-stable_win64.exe';
}

function emptyCustomTaxonomy(): CustomTaxonomy {
  return {
    collections: [],
    usageTags: [],
    styleTags: [],
    genreTags: [],
    sourceTools: [],
  };
}

export class SettingsStore {
  private readonly dataDir: string;
  private readonly settingsFile: string;
  private settings: VaultSettings;

  constructor(dataDir?: string) {
    this.dataDir = dataDir || path.join(os.homedir(), '.gemini', 'config', 'plugin-data', 'game-assets');
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.settingsFile = path.join(this.dataDir, 'settings.json');
    this.settings = this.load();
    this.ensureVaultDir();
  }

  private load(): VaultSettings {
    const defaults: VaultSettings = {
      vaultDir: process.env.GAME_ASSETS_VAULT_DIR || DEFAULT_VAULT_DIR,
      blenderPath: detectDefaultBlender(),
      godotPath: detectDefaultGodot(),
      themeMode: 'auto',
      customTaxonomy: emptyCustomTaxonomy(),
    };
    try {
      if (fs.existsSync(this.settingsFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8')) as Partial<VaultSettings>;
        return {
          ...defaults,
          ...parsed,
          customTaxonomy: {
            ...emptyCustomTaxonomy(),
            ...(parsed.customTaxonomy || {}),
          },
        };
      }
    } catch {
      // fall back to defaults
    }
    return defaults;
  }

  private persist(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.settingsFile, JSON.stringify(this.settings, null, 2) + '\n', 'utf8');
  }

  ensureVaultDir(): string {
    const dir = this.settings.vaultDir || DEFAULT_VAULT_DIR;
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      // ignore permission errors if user set an unavailable drive
    }
    return dir;
  }

  getDataDir(): string {
    return this.dataDir;
  }

  getSettings(): VaultSettings {
    return {
      ...this.settings,
      customTaxonomy: {
        collections: [...this.settings.customTaxonomy.collections],
        usageTags: [...this.settings.customTaxonomy.usageTags],
        styleTags: [...this.settings.customTaxonomy.styleTags],
        genreTags: [...this.settings.customTaxonomy.genreTags],
        sourceTools: [...this.settings.customTaxonomy.sourceTools],
      },
    };
  }

  saveSettings(patch: Partial<VaultSettings>): VaultSettings {
    if (typeof patch.vaultDir === 'string' && patch.vaultDir.trim()) {
      this.settings.vaultDir = patch.vaultDir.trim();
      this.ensureVaultDir();
    }
    if (typeof patch.blenderPath === 'string') {
      this.settings.blenderPath = patch.blenderPath.trim();
    }
    if (typeof patch.godotPath === 'string') {
      this.settings.godotPath = patch.godotPath.trim();
    }
    if (patch.themeMode === 'auto' || patch.themeMode === 'dark' || patch.themeMode === 'light') {
      this.settings.themeMode = patch.themeMode;
    }
    if (patch.customTaxonomy) {
      this.settings.customTaxonomy = {
        collections: Array.from(new Set(patch.customTaxonomy.collections || this.settings.customTaxonomy.collections)),
        usageTags: Array.from(new Set(patch.customTaxonomy.usageTags || this.settings.customTaxonomy.usageTags)),
        styleTags: Array.from(new Set(patch.customTaxonomy.styleTags || this.settings.customTaxonomy.styleTags)),
        genreTags: Array.from(new Set(patch.customTaxonomy.genreTags || this.settings.customTaxonomy.genreTags)),
        sourceTools: Array.from(new Set(patch.customTaxonomy.sourceTools || this.settings.customTaxonomy.sourceTools)),
      };
    }
    this.persist();
    return this.getSettings();
  }

  addCustomTag(group: keyof CustomTaxonomy, tag: string): VaultSettings {
    const clean = tag.trim();
    if (!clean) return this.getSettings();
    const list = this.settings.customTaxonomy[group];
    if (!list.includes(clean)) {
      list.push(clean);
      this.persist();
    }
    return this.getSettings();
  }

  renameCustomTag(group: keyof CustomTaxonomy, oldTag: string, newTag: string): VaultSettings {
    const oldClean = oldTag.trim();
    const newClean = newTag.trim();
    if (!oldClean || !newClean || oldClean === newClean) return this.getSettings();
    const list = this.settings.customTaxonomy[group];
    const replaced: string[] = [];
    let found = false;
    for (const item of list) {
      const target = item === oldClean ? ((found = true), newClean) : item;
      if (!replaced.includes(target)) replaced.push(target);
    }
    if (!found && !replaced.includes(newClean)) {
      replaced.push(newClean);
    }
    this.settings.customTaxonomy[group] = replaced;
    this.persist();
    return this.getSettings();
  }

  removeCustomTag(group: keyof CustomTaxonomy, tag: string): VaultSettings {
    const clean = tag.trim();
    this.settings.customTaxonomy[group] = this.settings.customTaxonomy[group].filter((t) => t !== clean);
    this.persist();
    return this.getSettings();
  }
}
