import type { AssetFileInfo } from './types.js';

/**
 * Cleans accidentally double-quoted JSON keys (e.g. "\"02_hero_front_3q.png\"" -> "02_hero_front_3q.png")
 * and normalizes path slashes.
 */
export function cleanRelKey(rawKey: string): string {
  return rawKey
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '');
}

const CLIP_EXACT_MAP: Record<string, string> = {
  idle: '待机',
  heartbeat: '心跳待机',
  breath: '呼吸待机',
  walk: '行走',
  run: '奔跑',
  sprint: '冲刺',
  jump: '跳跃',
  fall: '下落',
  land: '落地',
  crouch: '蹲伏',
  dash: '闪避冲刺',
  attack: '攻击',
  slash: '挥砍',
  combo: '连击',
  fire: '开火',
  shoot: '射击',
  recoil: '后坐力',
  reload: '换弹',
  charge: '蓄力',
  aim: '瞄准',
  ads: '机瞄',
  inspect: '检视',
  inspectspin: '检视旋转',
  spin: '旋转',
  tumble: '翻滚抛壳',
  flight: '飞行循环',
  burst: '命中爆裂',
  impact: '命中冲击',
  explode: '爆炸',
  explosion: '爆炸',
  morph: '变形切换',
  transform: '形态转换',
  deploy: '展开',
  fold: '收起',
  open: '开启',
  close: '关闭',
  hit: '受击',
  hurt: '受伤',
  die: '死亡',
  death: '死亡',
  cast: '施法',
  skill: '技能',
  ult: '终极技',
};

/**
 * Translates raw glTF AnimationClip names or action stems into concise Chinese labels.
 */
export function translateClipName(rawName: string): string {
  const clean = rawName.trim();
  if (!clean) return '默认动作';
  if (/[\u4e00-\u9fa5]/.test(clean)) return clean;

  const lower = clean.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (CLIP_EXACT_MAP[lower]) {
    return `${CLIP_EXACT_MAP[lower]} (${clean})`;
  }

  const tokens = clean
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  for (const tok of tokens) {
    if (CLIP_EXACT_MAP[tok]) {
      return `${CLIP_EXACT_MAP[tok]} (${clean})`;
    }
  }
  return clean;
}

const ANCHOR_TOKEN_MAP: Array<[RegExp, string]> = [
  [/grip|handle|hand/i, '握把'],
  [/muzzle|barrel_tip|fire_point/i, '枪口'],
  [/eject|shell|casing/i, '抛壳窗'],
  [/optic|scope|sight|rail/i, '瞄具导轨'],
  [/heart|core/i, '核心/心脏'],
  [/mag|magazine|clip/i, '弹匣位'],
  [/stock/i, '枪托'],
  [/laser|underbarrel|attach/i, '下挂导轨'],
  [/head/i, '头部挂点'],
  [/chest|torso|spine/i, '胸口挂点'],
  [/foot|ground|base|bottom/i, '底部基准'],
  [/wheel|tire/i, '车轮挂点'],
  [/door|entrance/i, '入口锚点'],
  [/light|lamp|emit/i, '光源挂点'],
  [/hit|tip|impact/i, '命中前端'],
  [/root|origin|pivot/i, '原点枢轴'],
];

/**
 * Translates 3D empty/socket node names (e.g. Anchor_Grip, Socket_Muzzle) into readable Chinese tags.
 */
export function translateAnchorNodeName(rawNodeName: string): string {
  const stripped = rawNodeName
    .replace(/^(anchor|socket|point|marker|mount|locator|attach)[_.-]*/i, '')
    .trim();
  for (const [re, zh] of ANCHOR_TOKEN_MAP) {
    if (re.test(rawNodeName)) {
      return stripped ? `${zh} (${stripped})` : zh;
    }
  }
  return stripped || rawNodeName;
}

/**
 * Translates ShapeKey / MorphTarget names into Chinese display labels.
 */
export function translateMorphName(rawMorphName: string): string {
  if (/[\u4e00-\u9fa5]/.test(rawMorphName)) return rawMorphName;
  const map: Array<[RegExp, string]> = [
    [/morph|transform|mode|phase2|awaken/i, '变形形态'],
    [/open|expand|deploy|unfold/i, '展开度'],
    [/charge|overheat|glow|pulse|swell/i, '充能膨胀'],
    [/recoil|kick/i, '后坐形变'],
    [/damage|broken|wear/i, '战损程度'],
    [/blink|eye_close/i, '眨眼'],
    [/smile|happy/i, '微笑'],
    [/angry|glare/i, '怒视'],
    [/mouth_open|aa/i, '张口'],
  ];
  for (const [re, zh] of map) {
    if (re.test(rawMorphName)) return `${zh} (${rawMorphName})`;
  }
  return rawMorphName;
}

const TOKEN_ZH_RULES: Array<[RegExp, string]> = [
  [/(showcase_3d|ammo_showcase|vfx_showcase|diorama_showcase)/i, '同台总览模型'],
  [/(diorama_hero|diorama)/i, '沙盘总览图'],
  [/(godot_realtime|realtime_showcase)/i, '引擎实机图'],
  [/(concept_vs_3d|pixel_vs_3d|compare)/i, '对比验收图'],
  [/(showcase_sheet|contact_sheet)/i, '总览质检板'],
  [/(anim_heartbeat_strip|heartbeat_strip)/i, '心跳动作帧条'],
  [/(anim_fire_strip|fire_strip)/i, '开火动作帧条'],
  [/(anim_reload_strip|reload_strip)/i, '换弹动作帧条'],
  [/(anim_recoil_strip|recoil_strip)/i, '后坐力动作帧条'],
  [/(hero_front_3q|hero_3q|^01_hero|^02_hero)/i, '主视角渲染'],
  [/(closeup|^03_|^04_|^05_)/i, '细节特写图'],
  [/(flying_bullet|pulse_bolt|projectile|bolt_3d)/i, '飞行弹体'],
  [/(sniper_round|energy_cartridge|cartridge|round_3d|ammo_round)/i, '实弹/弹药'],
  [/(spent_casing|casing_3d|shell_3d|ejected_shell)/i, '抛壳弹壳'],
  [/(impact_burst|plasma_impact|hit_burst|impact_vfx)/i, '命中爆裂特效'],
  [/(_albedo|_basecolor|_diffuse)/i, '基础色贴图'],
  [/(_normal|_nrm)/i, '法线贴图'],
  [/(_roughness)/i, '粗糙度贴图'],
  [/(_metallic|_metalness)/i, '金属度贴图'],
  [/(_orm)/i, 'ORM复合贴图'],
  [/(_emission|_emissive|_glow)/i, '自发光贴图'],
  [/(_ao|ambient_occlusion)/i, '环境光遮蔽图'],
  [/(_mask|mask_)/i, '遮罩贴图'],
  [/(^|[_-])idle([_.-]|$)/i, '待机'],
  [/(^|[_-])walk([_.-]|$)/i, '行走'],
  [/(^|[_-])run([_.-]|$)/i, '奔跑'],
  [/(^|[_-])attack([_.-]|$)/i, '攻击'],
  [/(^|[_-])slash([_.-]|$)/i, '刀光斩击'],
  [/(^|[_-])fire([_.-]|$)/i, '开火'],
  [/(^|[_-])recoil([_.-]|$)/i, '后坐力'],
  [/(^|[_-])reload([_.-]|$)/i, '换弹'],
  [/(^|[_-])charge([_.-]|$)/i, '蓄力'],
  [/(^|[_-])spin([_.-]|$)/i, '旋转'],
  [/(^|[_-])(cover|thumb|thumbnail|poster)([_.-]|$)/i, '封面图'],
  [/(^|[_-])(preview)([_.-]|$)/i, '预览图'],
  [/(^|[_-])(avatar)([_.-]|$)/i, '头像预览'],
  [/(^|[_-])(cutout)([_.-]|$)/i, '透明抠图'],
];

/**
 * Generates a natural, concise Chinese label for any file inside an asset package.
 * Honors user/AI explicit `fileLabels` first, then applies domain-aware game asset heuristics.
 */
export function getSemanticFileLabel(
  file: Pick<AssetFileInfo, 'name' | 'relPath' | 'ext' | 'kind' | 'role' | 'width' | 'height'>,
  assetSlug?: string,
  customLabels?: Record<string, string>,
): string {
  if (customLabels) {
    const byRel = customLabels[file.relPath] || customLabels[cleanRelKey(file.relPath)];
    if (byRel?.trim()) return byRel.trim();
    const byBase = customLabels[file.name];
    if (byBase?.trim()) return byBase.trim();
  }

  const baseNoExt = file.name.slice(0, Math.max(0, file.name.length - file.ext.length));
  if (/[\u4e00-\u9fa5]/.test(baseNoExt)) {
    return baseNoExt;
  }

  if (file.kind === 'html') return '交互预览页';
  if (file.kind === 'blend') return 'Blender 源工程';
  if (file.name.toLowerCase() === 'rig.json') return '骨骼绑定配置';
  if (file.name.toLowerCase() === 'spec.json') return '程序化规格表';
  if (file.ext === '.gdshader' || file.ext === '.shader' || file.ext === '.glsl') {
    const shortStem = baseNoExt
      .replace(/^(cthulhu|godot|vfx|fx)_+/i, '')
      .replace(/_/g, ' ');
    if (/vein|pulse/i.test(baseNoExt)) return '血管脉动 Shader';
    if (/heart|flesh/i.test(baseNoExt)) return '血肉质感 Shader';
    if (/glow|bloom|plasma/i.test(baseNoExt)) return '发光能量 Shader';
    return `着色器 (${shortStem || baseNoExt})`;
  }
  if (file.ext === '.py') {
    if (/texture/i.test(baseNoExt)) return '贴图生成脚本';
    if (/build|make|gen/i.test(baseNoExt)) return '模型构建脚本';
    return `Python 脚本 (${baseNoExt})`;
  }
  if (file.ext === '.tres') return 'Godot 资源 (.tres)';
  if (file.ext === '.tscn') return 'Godot 场景 (.tscn)';

  // Strip asset slug prefix for cleaner differentiation among sibling files
  let stripped = baseNoExt;
  if (assetSlug) {
    const cleanSlug = assetSlug.replace(/_3d$/i, '');
    if (cleanSlug.length >= 4) {
      const esc = cleanSlug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      stripped = stripped.replace(new RegExp(`^${esc}_?(3d_?)?`, 'i'), '');
    }
  }

  // Texture channel prefix qualifier (e.g. heart_flesh_albedo -> 血肉基础色贴图, vein_arterial_normal -> 血管法线贴图)
  if (file.role === 'engine' && file.kind === 'image') {
    const prefixSubject =
      /heart|flesh/i.test(baseNoExt)
        ? '血肉'
        : /vein|arterial/i.test(baseNoExt)
          ? '血管'
          : /metal|body|hull/i.test(baseNoExt)
            ? '金属主体'
            : '';
    for (const [re, zh] of TOKEN_ZH_RULES) {
      if (re.test(baseNoExt) && zh.endsWith('贴图')) {
        return prefixSubject ? `${prefixSubject}${zh}` : zh;
      }
    }
    if (file.relPath.toLowerCase().startsWith('parts/')) {
      return `部件图层 (${baseNoExt})`;
    }
  }

  for (const [re, zh] of TOKEN_ZH_RULES) {
    if (re.test(stripped) || re.test(baseNoExt)) {
      if (file.kind === 'model3d' && !zh.endsWith('模型')) {
        return `${zh}模型`;
      }
      if (file.role === 'deliverable' && file.kind === 'image' && /(sheet|strip|\d+x\d+|\d+f)/i.test(baseNoExt)) {
        if (!zh.includes('序列') && !zh.includes('图')) return `${zh}序列帧`;
      }
      return zh;
    }
  }

  // Check if it's a 10x upscaled poster vs base static sprite
  if (file.kind === 'image' && /^\d+x\d+$/i.test(stripped)) {
    return file.role === 'preview' ? `高清放大封面 (${stripped})` : `静态原图 (${stripped})`;
  }

  if (file.kind === 'model3d') {
    if (!stripped || /^3d$/i.test(stripped)) return '主 3D 模型';
    return `3D 模型 (${stripped})`;
  }
  if (file.kind === 'audio') {
    return stripped ? `音效 (${stripped})` : '主音效';
  }
  if (file.kind === 'image' && file.role === 'deliverable') {
    if (!stripped) return '主贴图/静态图';
    return stripped;
  }

  return stripped || baseNoExt || file.name;
}

export interface ParsedAnchor2D {
  name: string;
  x: number;
  y: number;
}

/**
 * Parses `spec.anchors` strings such as "握把[18,19], 枪口[61,12]" or "Grip(18, 19) Muzzle(61, 12)"
 * into structured 2D pixel coordinates. Returns empty array for 3D-style `(0,0,0)` triples.
 */
export function parse2DAnchors(raw?: string): ParsedAnchor2D[] {
  if (!raw?.trim()) return [];
  const out: ParsedAnchor2D[] = [];
  // Match Label[x,y] or Label(x,y) or Label: x,y (strictly 2 coordinates, not 3D (0,0,0))
  const re = /([^\s,，;；[\]()：:]+)\s*[:：]?\s*[[(]\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*[\])]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const name = m[1].trim();
    const x = Number(m[2]);
    const y = Number(m[3]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      out.push({ name, x, y });
    }
  }
  return out;
}

export function format2DAnchors(anchors: ParsedAnchor2D[]): string {
  return anchors.map((a) => `${a.name}[${Math.round(a.x)},${Math.round(a.y)}]`).join(', ');
}
