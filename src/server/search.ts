import type { AssetItem } from '../shared/types.js';
import {
  DEFAULT_GENRE_TAGS,
  DEFAULT_STYLE_TAGS,
  DEFAULT_USAGE_TAGS,
} from '../shared/taxonomy.js';

export interface AssetSearchParams {
  query?: string;
  category?: string;
  collection?: string;
  usageTag?: string;
  styleTag?: string;
  genreTag?: string;
  sourceTool?: string;
  favoriteOnly?: boolean;
}

function matchesTagFlexible(tags: string[], filter?: string): boolean {
  const clean = (filter || '').trim().toLowerCase();
  if (!clean) return true;
  if (tags.length === 0) return false;
  // Support space or comma separated multiple tag tokens (AND semantics) with substring matching
  const needles = clean
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const lowerTags = tags.map((t) => t.toLowerCase());
  return needles.every((needle) => lowerTags.some((t) => t === needle || t.includes(needle)));
}

/**
 * Multi-token AND full-text search + flexible substring tag matching so queries like
 * "俯视角 炮台" or style_tag="科幻" reliably hit "电弧防御炮台（45° 俯视角）" & "科幻/赛博".
 */
export function filterAssets(items: AssetItem[], params: AssetSearchParams): AssetItem[] {
  const rawQuery = (params.query || '').trim().toLowerCase();
  const queryTokens = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : [];
  const colNeedle = (params.collection || '').trim().toLowerCase();
  const toolNeedle = (params.sourceTool || '').trim().toLowerCase();

  return items.filter((item) => {
    if (params.favoriteOnly && !item.favorite) return false;
    if (params.category && params.category !== 'all' && item.category !== params.category) return false;

    if (colNeedle) {
      const hitCol = item.collections.some((c) => {
        const lc = c.toLowerCase();
        return lc === colNeedle || lc.includes(colNeedle);
      });
      if (!hitCol) return false;
    }

    if (!matchesTagFlexible(item.usageTags, params.usageTag)) return false;
    if (!matchesTagFlexible(item.styleTags, params.styleTag)) return false;
    if (!matchesTagFlexible(item.genreTags, params.genreTag)) return false;

    if (toolNeedle) {
      const lt = (item.sourceTool || '').toLowerCase();
      if (lt !== toolNeedle && !lt.includes(toolNeedle)) return false;
    }

    if (queryTokens.length > 0) {
      const hay = [
        item.name,
        item.id,
        item.slug,
        item.notes,
        item.sourceTool,
        item.comfyPrompt,
        item.sourceProjectPath,
        item.spec.baseSize || '',
        item.spec.perspective || '',
        item.spec.facing || '',
        item.spec.outline || '',
        item.spec.anchors || '',
        item.spec.engineTarget || '',
        ...item.collections,
        ...item.usageTags,
        ...item.styleTags,
        ...item.genreTags,
        ...item.files.map((f) => f.relPath),
      ]
        .join(' ')
        .toLowerCase();

      if (!queryTokens.every((tok) => hay.includes(tok))) return false;
    }

    return true;
  });
}

const SYNONYM_MAP: Record<string, string> = {
  像素: '像素风',
  二次元: '二次元/日系',
  日系: '二次元/日系',
  赛博朋克: '科幻/赛博',
  科幻: '科幻/赛博',
  水墨: '国风/水墨',
  国风: '国风/水墨',
  硬表面: '3D硬表面',
  立绘: '角色立绘',
  背景: '场景/背景',
  场景: '场景/背景',
  道具: '物品/道具',
  武器: '武器/装备',
  装备: '武器/装备',
  特效: '特效/弹幕',
  '特效/vfx': '特效/弹幕',
  弹药: '特效/弹幕',
  '弹药/投射物': '特效/弹幕',
  刀光: '攻击/刀光',
  建筑: '建筑/地形',
  地形: '建筑/地形',
  roguelike: '射击/Roguelike',
  肉鸽: '肉鸽/弹幕',
  '动作/fps': '3D 动作/探索',
  fps: '3D 动作/探索',
  galgame: 'RPG / Galgame',
  rpg: 'RPG / Galgame',
};

const CANONICAL_POOLS: Record<'usage' | 'style' | 'genre', string[]> = {
  usage: DEFAULT_USAGE_TAGS,
  style: DEFAULT_STYLE_TAGS,
  genre: DEFAULT_GENRE_TAGS,
};

/**
 * Gently normalizes obvious tag synonyms to canonical taxonomy tags to prevent facet fragmentation
 * while preserving genuinely distinct custom tags.
 */
export function normalizeTaxonomyTags(tags: string[] | undefined, kind: 'usage' | 'style' | 'genre'): string[] | undefined {
  if (!tags) return undefined;
  const pool = CANONICAL_POOLS[kind];
  const lowerToCanonical = new Map(pool.map((t) => [t.toLowerCase(), t]));
  const out: string[] = [];

  for (const raw of tags) {
    const clean = raw.trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    const mapped =
      lowerToCanonical.get(lower) ||
      (SYNONYM_MAP[lower] && pool.includes(SYNONYM_MAP[lower]) ? SYNONYM_MAP[lower] : clean);
    if (!out.includes(mapped)) out.push(mapped);
  }
  return out;
}
