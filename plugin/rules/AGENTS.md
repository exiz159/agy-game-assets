# 游戏素材库半自动收录规则

- **不干扰、不设限**：平时正常开发或非游戏素材任务中保持静默，不限制使用的引擎、画风或工具链，也不擅自将草稿、过程文件或整个游戏工程塞进素材库。
- **半自动入库提醒**：当用户让 AI 制作或精修了独立可复用的游戏素材（如像素图/序列帧、2D 立绘/场景/物品、Live2D、3D 模型、特效/Shader、音效/BGM、UI 控件等）并交付结果时，如果该素材尚未收入「游戏素材库」，在回复末尾顺带简短询问一句：“需要把这个收入游戏素材库吗？”
- **新建与增量更新区分**：
  - 全新素材同意入库时，调用 `game-assets` 的 `save_asset`（顺手提供干净的英文 `slug`、合集 `collections`、技术规格 `spec`、单文件级 `sprite_map`、可选中文别名 `file_labels` 与简明制作说明；插件会自动按 `main/ engine/ gallery/ source/` 标准包结构归整）；
  - 普通 3D（`.glb`）与 2D/像素多动作序列帧无需重复手写预览 HTML，插件内置自适应主调试台会自动识别动作、子模型、形态键与挂点；若确需附带专属 WebGL/Shader 交互 `preview.html`，画布须 `100% × 100%` 铺满容器且不堆叠遮挡画面的大面板（自定义参数优先通过 `window.VaultControls?.register(controls, onChange)` 交由插件工具栏统一渲染）；
  - 若是对素材库已有条目补做新动作、修补 Shader、同步源工程或标准化整理旧素材目录/修复格式，调用 `update_asset`（支持 `add_paths`、`sync_from_source`、`normalize_layout`、`auto_repair`、`relations`）原地更新（系统会在写入前自动于 `_versions/` 留存可回退快照，不满意时可调用 `rollback_asset` 一键回退），避免产生重复的 `_2` 条目；
  - 留意返回的 `previewHints` 预览体检建议，并调用 `show_asset_card` 展示轻量确认卡片。
