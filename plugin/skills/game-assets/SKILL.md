---
name: game-assets
description: >-
  本地游戏素材库助手。当用户主动提到“游戏素材库”、想浏览/搜索/整理/收纳/更新/导出游戏素材（像素、序列帧、2D立绘/场景/物品、Live2D、3D模型、特效、音效、UI等），或者在对话中挂载了素材库参考并希望 AI 参考同风格继续制作或接入游戏时触发。不要在其他无关任务中强行启用或限制用户的开发方式。
---

# 游戏素材库协作说明 (v2.1)

本插件用于帮助用户在本地文件夹（默认 `D:\Projects\_game_assets\`）中按标准资产包结构积累、自适应调试预览、库内无损换色微调、配套关联管理、版本快照保护、无污染导出和复用自己的游戏素材。

## 核心原则（不限制创作自由，入库自动规整）

1. **按需调用，不强迫**：只在用户主动要求打开/搜索/收录/更新/导出素材，或在对话中附带了素材参考时使用本插件工具；平时不要强制要求用户的开发必须经过素材库。
2. **中英文分离 + 标准分层目录（`main / engine / gallery / source`）**：
   - 使用 `save_asset` 新建素材时，推荐同时传入中文 `name`、干净英文 `slug`（如 `"crimson_heart_sniper_3d"`）与可选 `file_labels`（单文件中文名映射）。
   - `save_asset` 默认开启 `auto_normalize: true`，自动将散落文件按四角色归整至 `main/`（成品）、`engine/`（贴图/Shader/骨骼依赖）、`gallery/`（渲染三视图/质检帧条/总览模型）、`source/`（`.blend`/`.py`/`.aseprite`），同时自动原地保护 `.html` / `rig.json` 相对路径引用；`export_to_project` 导出到 Godot `res://assets/<slug>/` 时会自动解包 `main/` 与 `engine/` 并跳过 `gallery/` 与 `source/`。
3. **新增用 `save_asset`，补全/追加/同步/旧目录整理修复用 `update_asset`**：
   - 给**已有素材**补写 `spec`、修正 `file_roles`、新增动作序列帧（`add_paths`）、从源工程同步（`sync_from_source: true`），或对旧素材一键标准化整理目录（`normalize_layout: true`、`rename_folder_to_slug: true`）及自动修复格式问题（`auto_repair: true`）时，**务必使用 `update_asset`**。
4. **内置四区自适应调试台与自定义 HTML 规范**：
   - 3D `.glb`（支持多子模型切换、形态键变形滑条、动作剪辑帧级时间轴、`Anchor_*` 挂点与真实 `(0,0,0)` 原点叠显、材质槽改色导出）与 2D/像素多动作序列帧（支持同包多序列帧切换、锚点十字准星标定、色板重映射与局部色相换色另存变体）**直接由内置主调试台渲染，无需每次重复搓 HTML 网页**。
   - 若制作纯 WebGL2 / 自定义 Shader / Live2D 等内置查看器无法覆盖的动态素材并附带 `preview.html`：画布须 `100% × 100%` 响应容器尺寸（`ResizeObserver`），不在画面内堆砌遮挡主体的大面板；如需暴露自定义调节参数，调用 `window.VaultControls?.register([{ id, label, type: 'slider'|'select'|'toggle'|'color'|'button', value, min, max, step, options }], (id, val) => ...)` 即可由插件标准磨砂栏统一渲染。

## 常用工具

- `open_vault`：打开游戏素材库主工作台（右侧边栏或左侧全屏），支持按 `asset_id` / `category` / `collection` / `query` 定位。
- `search_assets`：支持**空格分词多关键词 AND 匹配**及标签子串模糊匹配（如 `query: "俯视角 炮台"`、`style_tag: "科幻"`）。
- `get_asset_detail`：查看某项素材按四角色分组的完整文件清单（含 PNG 尺寸）、`slug`、技术规格 `spec`、单文件 `spriteMap`、制作说明、ComfyUI 参数与色板。
- `save_asset`：新建素材条目并自动按标准包目录归整与做预览体检，支持同时写入 `relations` 配套关联（弹药/特效/音效/拼接件/2D↔3D同源版）；收录完成后可调用 `show_asset_card` 在聊天中展示轻量确认卡片。
- `update_asset`：对已有素材增量修补元数据/规格/文件角色/中文别名/配套关联、追加新文件、同步源工程，或一键标准化整理旧目录与自动修复格式异常（修改文件前自动向 `_versions/` 拍快照，最多留存最近 8 版）。
- `rollback_asset`：查看素材 `_versions/` 历史快照列表，或在迭代更新不满意时一键安全回退到任意历史版本（回退前亦会自动留存当前状态的保护副本）。
- `manage_collection`：创建、重命名（同名自动合并）、安全删除合集，以及批量整理素材归属。
- `export_to_project`：按英文 `slug` 将成品与引擎组件干净解包导出到目标游戏工程；支持 `generate_godot_tres: true` 自动生成 Godot 4 `SpriteFrames (.tres)`，以及 `include_related: true` 一并连带导出绑定的弹药/特效/音效等配套素材。
- `scan_vault`：强制全盘刷新扫描本地素材文件夹（支持 `batch_repair_all: true` 一键全库标准化修复）。

## 参考复刻工作方式

当用户点选「设为 AI 参考」或指名某个素材要求“按这个风格继续做新素材 / 接入当前游戏”时：
1. 先读取该素材的制作说明、技术规格 `spec`（基准尺寸、视角、朝向、描边、锚点）、色板、单文件序列帧配置与原图（必要时用 `read_file` 看原图确认视觉细节）；
2. 严格保持相同的视角、色板倾向、像素精度/笔触质感与锚点规范进行扩展或接入。
