import type { AssetCategory, AssetItem, AssetRelationRole, FileRole } from './types.js';

export interface CategoryDef {
  id: AssetCategory;
  label: string;
  shortLabel: string;
  hint: string;
}

export const CATEGORIES: CategoryDef[] = [
  { id: 'pixel', label: '像素 / 序列帧', shortLabel: '像素', hint: '像素角色、像素物品、瓦片、序列帧动画' },
  { id: 'image2d', label: '2D 图片', shortLabel: '2D图', hint: '角色立绘、场景背景、物品道具、图标、ComfyUI精选图' },
  { id: 'live2d', label: 'Live2D / 骨骼', shortLabel: '骨骼', hint: 'Live2D 模型、Spine 与 2D 骨骼角色' },
  { id: 'model3d', label: '3D 模型', shortLabel: '3D', hint: 'Blender 建模、GLB / GLTF / OBJ / STL 资产' },
  { id: 'vfx', label: '特效 / Shader', shortLabel: '特效', hint: '刀光、粒子、火焰、法术、Shader 与网页动效' },
  { id: 'audio', label: '音效 / 音乐', shortLabel: '音效', hint: '打击音效、环境雨风声、BGM 背景音乐' },
  { id: 'ui', label: 'UI / 界面', shortLabel: 'UI', hint: '按钮、对话框、血条、图标框、字体与界面样式' },
  { id: 'other', label: '玩法 / 代码 / 其他', shortLabel: '其他', hint: 'Godot 场景、网页小玩法、手感脚本、色板或任意资源' },
];

export interface UsageGroupDef {
  id: string;
  label: string;
  tags: string[];
}

export const USAGE_GROUPS: UsageGroupDef[] = [
  { id: 'actor', label: '角色与生物', tags: ['角色立绘', '角色', '动态待机', '敌人/Boss', '序列帧'] },
  { id: 'item', label: '武器与道具', tags: ['武器/装备', '物品/道具', '图标'] },
  { id: 'world', label: '场景与建筑', tags: ['场景/背景', '建筑/地形', '瓦片集'] },
  { id: 'fx', label: '特效与氛围', tags: ['攻击/刀光', '特效/弹幕', '法术/元素', '环境氛围'] },
  { id: 'ref', label: '界面与参考', tags: ['色板/参考'] },
];

export const DEFAULT_USAGE_TAGS: string[] = [
  '角色立绘',
  '角色',
  '动态待机',
  '序列帧',
  '场景/背景',
  '物品/道具',
  '武器/装备',
  '建筑/地形',
  '瓦片集',
  '敌人/Boss',
  '图标',
  '攻击/刀光',
  '特效/弹幕',
  '法术/元素',
  '环境氛围',
  '色板/参考',
];

export const DEFAULT_STYLE_TAGS: string[] = [
  '像素风',
  'HD-2D',
  '二次元/日系',
  '国风/水墨',
  '低多边形/体素',
  '3D硬表面',
  '卡通/手绘',
  '厚涂/插画',
  '写实',
  '科幻/赛博',
  '奇幻/中世纪',
  '奇幻/星界',
  '极简几何',
  '暗黑/哥特',
  '治愈/清新',
];

export const DEFAULT_GENRE_TAGS: string[] = [
  '横版动作',
  '俯视角/地牢',
  'RPG / Galgame',
  '肉鸽/弹幕',
  '射击/Roguelike',
  '模拟经营/建造',
  '3D 动作/探索',
  '射击/战车',
  '卡牌/策略',
  '互动网页/桌面工具',
];

export const DEFAULT_SOURCE_TOOLS: string[] = [
  'ComfyUI',
  'Blender',
  'Aseprite',
  'AI 生成',
  'Live2D',
  'Godot',
  'WebGL2 / Godot Shader',
  '程序代码',
  '手绘',
  '外部资源',
];

export const DEFAULT_PERSPECTIVES: string[] = [
  '横版侧面',
  '45°俯视角',
  '顶视角',
  '3/4侧视图',
  '正视图',
  '自由3D',
];

export const DEFAULT_FACINGS: string[] = [
  '朝右',
  '朝左',
  '正面',
  '多朝向',
  '对称/无朝向',
];

export const FILE_ROLES_ORDER: FileRole[] = ['deliverable', 'engine', 'preview', 'source'];

export const FILE_ROLE_LABELS: Record<FileRole, string> = {
  deliverable: '游戏成品 (导出)',
  engine: '引擎组件 / 依赖 (导出)',
  preview: '预览展示 (跳过导出)',
  source: '源工程 / 脚本 (跳过导出)',
};

export const FILE_ROLE_SHORT_LABELS: Record<FileRole, string> = {
  deliverable: '成品',
  engine: '组件',
  preview: '预览',
  source: '源码',
};

export function isPrimaryStageRole(role: FileRole): boolean {
  return role === 'deliverable' || role === 'preview';
}

export function isEngineExportRole(role: FileRole): boolean {
  return role === 'deliverable' || role === 'engine';
}

export const RELATION_ROLES_ORDER: AssetRelationRole[] = [
  'ammo_projectile',
  'muzzle_or_hit_vfx',
  'sfx_audio',
  'snap_module',
  'variant_2d_3d',
  'custom',
];

export const RELATION_ROLE_LABELS: Record<AssetRelationRole, string> = {
  ammo_projectile: '配套弹药 / 投射物',
  muzzle_or_hit_vfx: '开火 / 命中特效',
  sfx_audio: '配套音效',
  snap_module: '可拼接模块 / 建筑部件',
  variant_2d_3d: '2D ↔ 3D 同源版本',
  custom: '自定义配套关联',
};

export const RELATION_ROLE_SHORT_LABELS: Record<AssetRelationRole, string> = {
  ammo_projectile: '弹药',
  muzzle_or_hit_vfx: '特效',
  sfx_audio: '音效',
  snap_module: '拼接件',
  variant_2d_3d: '2D/3D同源',
  custom: '配套',
};

/**
 * Cross-dimensional pixel-art check: matches both 2D `pixel` category AND 3D pixel/voxel models
 * so users can browse all pixel-art styled assets in one unified view without breaking technical categories.
 */
export function isPixelArtStyleAsset(asset: Pick<AssetItem, 'category' | 'styleTags' | 'name' | 'slug'>): boolean {
  if (asset.category === 'pixel') return true;
  if (asset.styleTags.some((t) => /像素|体素|pixel|voxel/i.test(t))) return true;
  if (/像素|体素|pixel|voxel/i.test(`${asset.name} ${asset.slug}`)) return true;
  return false;
}

export function getCategoryLabel(cat: AssetCategory): string {
  return CATEGORIES.find((c) => c.id === cat)?.label ?? '其他';
}

export function getCategoryShortLabel(cat: AssetCategory): string {
  return CATEGORIES.find((c) => c.id === cat)?.shortLabel ?? '其他';
}
