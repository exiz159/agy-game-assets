# 游戏素材库 · Game Asset Vault (`agy-game-assets`)

一款简约透明渐变磨砂质感的 **Antigravity（反重力）** 本地游戏素材库与参考工作台插件（MCP App），同时支持**左侧导航栏全屏逛库**、**右侧边栏随时翻找并一键设为 AI 参考**以及**聊天内嵌确认卡片**。

不绑定特定引擎、不强迫固定开发流程——不管是用 **ComfyUI、Blender、Aseprite、Live2D、Godot、AI 代码生成** 还是外部下载的素材，丢进本地文件夹即可统一预览、整理和喂给 AI 复刻扩展。

---

## 核心特性

- **简约透明磨砂界面**：自动适配 Antigravity 深色 / 浅色主题（支持手动切换深色磨砂 / 浅色磨砂），宽屏三栏与窄侧边栏自适应布局，内置 **92% 全屏放大预览弹窗**（双击卡片或点击「放大看」）。
- **主流游戏素材全覆盖**：
  - **像素 / 序列帧**：无模糊像素锐利放大、透明棋盘格/黑底/白底/雾底切换、单图序列帧播放（可调列数、行数、FPS 并自动记忆）与多图连播。
  - **2D 图片（立绘 / 场景 / 物品 / 图标 / ComfyUI 精选图）**：高清缩放与透明底检查；导入 ComfyUI PNG 时**自动提取内嵌提示词、模型与采样参数**。
  - **Live2D / 骨骼**：支持封面图、GIF/MP4/WebM 动作视频循环预览，一键打开目录或本地预览。
  - **3D 模型（Built-in Three.js）**：`.glb` / `.gltf` / `.obj` / `.stl` 直接在插件内 **360° 拖拽旋转、缩放、平移**，支持切换线框、网格、三套打光与播放内置骨骼动画；`.blend` 原文件支持一键后台调用本机 Blender 导出 `.glb` 预览。
  - **特效 / Shader**：支持序列帧播放、GIF/视频循环、独立 HTML/Canvas/WebGL 实时特效交互预览，以及 Shader/脚本代码查看与复制。
  - **音效 / 音乐 / UI / 其他任意文件**：音频直接试听与循环播放，任意格式文件均不受限收录。
- **不设限的分类体系**：内置主流素材大类、内容用途（角色立绘/场景/物品/刀光等）、美术风格（像素风 / HD-2D / 二次元 / 国风 / 低多边形等）与适用游戏类型，**全部支持自由多选与自定义增删，入库零必填项**。
- **一键设为 AI 参考**：在右侧边栏单选或多选素材，一键挂载进当前对话（全屏页支持系统剪贴板一键复制完整中文参考说明），直接让 AI 参照同风格扩产素材或接入游戏。
- **纯本地文件夹存储**：所有素材与 `asset.json` 说明文件直接保存在普通本地目录（Windows 存在 `D:\Projects` 时默认 `D:\Projects\_game_assets`，否则默认 `~/GameAssets`，可在右上角设置随时更改），删除仅安全移入 `_trash`。

---

## 安装方式

### 方式一：直接下载 Release 安装包（推荐）

1. 前往本仓库 [Releases](https://github.com/exiz159/agy-game-assets/releases) 下载最新的 `game-assets-v*.zip`；
2. 解压得到 `game-assets/` 文件夹，放入 Antigravity 插件目录：
   - **Windows**：`%USERPROFILE%\.gemini\config\plugins\game-assets\`
   - **macOS / Linux**：`~/.gemini/config/plugins/game-assets/`
3. 在 Antigravity 右侧边栏点击 `+` → **游戏素材库**，或在左侧导航栏直接打开即可使用（如未立即显示新入口，刷新界面或重启一次 Antigravity）。

### 方式二：从源码构建并安装

环境要求：Node.js 22+、`pnpm`

```bash
git clone https://github.com/exiz159/agy-game-assets.git
cd agy-game-assets
pnpm install
pnpm run typecheck
pnpm run build
pnpm run install:plugin
```

打包 Release 压缩包：

```bash
pnpm run pack:release
```

---

## 本地素材库目录结构示例

```text
_game_assets/
├── my_pixel_hero/
│   ├── asset.json        # 自动或手动维护的名称、标签、色板与制作说明（可选）
│   ├── preview.png       # 封面图（可选）
│   └── hero_sheet.png    # 任意原文件（图片 / HTML / GLB / BLEND / 音频 / 代码等）
└── _trash/               # 在插件内移除素材时的安全回收站
```

## License

[MIT](./LICENSE)
