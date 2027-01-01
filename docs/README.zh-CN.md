<div align="center">
  <img src="assets/logo.svg" width="68" height="68" alt="X Kit logo" />
  <h1>X Kit</h1>
  <p>纯本地、零悬浮的 X（<code>x.com</code> / <code>twitter.com</code>）一体化油猴脚本</p>
  <p>
    <a href="https://github.com/yJie05up/x-kit/releases/tag/v1.2.1"><img src="https://img.shields.io/badge/version-1.2.1-0f1419?style=flat-square" alt="Version 1.2.1" /></a>
    <a href="https://github.com/yJie05up/x-kit/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/yJie05up/x-kit/ci.yml?branch=main&style=flat-square&label=CI" alt="CI status" /></a>
    <a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-0f1419?style=flat-square" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/JavaScript%20%26%20CSS-0f1419?style=flat-square" alt="JavaScript & CSS" />
    <img src="https://img.shields.io/badge/dependencies-0-0f1419?style=flat-square" alt="Zero dependencies" />
    <img src="https://img.shields.io/badge/Tampermonkey%20%7C%20ScriptCat-1d9bf0?style=flat-square" alt="Tampermonkey | ScriptCat" />
  </p>
  <p>
    <a href="https://raw.githubusercontent.com/yJie05up/x-kit/main/dist/x-kit.user.js"><img src="https://img.shields.io/badge/Install%20X%20Kit-One%20Click-0f1419?style=for-the-badge" alt="一键安装 X Kit" /></a>
  </p>
  <p>
    <a href="../README.md">English</a> · <strong>简体中文</strong> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
  </p>
</div>

X Kit（v1.2.1）是一个只在本地运行的 X（`x.com` / `twitter.com`）油猴脚本，适用于 Tampermonkey（篡改猴）和 ScriptCat（脚本猫）。它把主页与书签排行、首页回溯、原图原视频下载、Markdown 导出、阅读与播放控制以及可选的页面净化收进同一个 Shadow DOM 右侧抽屉（`#xkit-ui`），不在页面角落放置悬浮按钮。

所有模块共用一个网络钩子（`fetch` + `XHR`）和一个 SPA 路由监听，不包含任何外部 `@require` 依赖。

![浅色模式下的热门与书签面板](assets/preview-top-light.png)

## 功能说明

### 热门推文与书签

- 通过 X 的 GraphQL 响应（`api.x.com` / `x.com`）采集推文，并在接口数据不可用时回退到双布局 DOM 提取。
- 内置自动扫描器，遇到 HTTP 429 频率限制会自动暂停。
- 支持用户主页和 `/i/bookmarks` 多作者书签页（含书签文件夹独立缓存），可按热度（`点赞×1 + 转推×3 + 引用×3.5 + 收藏×2.5 + 回复×2 + 浏览×0.01`）、点赞、浏览、转推、收藏、回复、互动率或最新排序。
- 支持按时间范围、媒体类型、过滤转推/回复、最低点赞数和关键词筛选，并提供跳转到 X 高级搜索检索更早推文的入口。
- 可导出 CSV（书签模式下附带作者列）、JSON、Markdown，并支持**批量下载**（提供 5、10、20 条预设，单次上限 30 条推文）。

### 首页回溯

- 浏览 `/home` 时自动记录滚过的推文，存入站点隔离的 IndexedDB（`xkit-rewind-v1`，最多保留 3,000 条，回退键 `xkit-rewind-items`）。
- 支持忽略中日韩文本空格差异的检索，以及图片、视频、引用、转推筛选。
- 按浏览会话显示吸顶分隔条，每条卡片都带媒体下载与 Markdown 导出按钮。

![深色模式下的首页回溯面板](assets/preview-rewind-dark.png)

### 原图与视频下载

- 图片默认请求原图（`name=orig`）；视频与 GIF 支持选择最高画质 MP4 或最小体积 MP4。
- 多媒体推文可打包为 ZIP，使用内置的 PKWARE STORE 模式编码器（零外部库，单包上限 128 MB）。
- 支持两种保存方式：浏览器默认“下载”目录下的相对子文件夹（`GM_download`），或通过 File System Access API 授权后直接写入本地文件夹（`xmd-save-handles-v1`）。
- 文件名模板支持 `{user-name}`、`{user-id}`、`{date-time}`、`{status-id}`、`{file-type}`、`{index}`，开启去重后自动跳过已保存文件。

### 下载面板

- 提供**全部**、**进行中**、**历史**、**失败**筛选标签，并可按文件名、作者、推文 ID 和保存路径实时搜索。
- 单条任务支持**取消**、**重试**、**移除**、**重新下载**（仅当次跳过 `skipSaved` 去重）。
- **清空记录**采用两步确认，不会中断正在进行的下载。
- 点击**定位文件**或**本地预览**打开详情弹窗：
  - 已授权本地文件夹（`xmd-save-handles-v1`）：只读检查文件状态（本地存在 / 本地未找到 / 需授权读取），通过 `URL.createObjectURL` 预览图片与视频（关闭弹窗后立即释放），提供完整路径复制与 `explorer /select,"..."` 命令复制（路径含特殊字符时不生成命令）。
  - 浏览器默认下载子目录：提供相对路径复制与 `Ctrl+J` 提示。
- 下载记录可导出为 Markdown、CSV 或 JSON。

### 串推与长文转 Markdown

- 支持提取 DraftJS 格式的 X 长文和连续自回复串推（优先读取 `TweetDetail` GraphQL，失败时回退到双布局 DOM），输出适合笔记软件或大模型上下文的 Markdown。
- 热门卡片、回溯卡片和推文操作栏均提供 `Copy MD` 入口：单击复制，按住 `Shift` 点击直接下载 `.md` 文件。

### 阅读与播放

四个模块共用原有网络钩子和增量监听，不使用定时轮询。

| 模块 | 默认状态 | 说明 |
| --- | --- | --- |
| M1 精确本地日期时间 | 开启 | 将相对时间替换为本地时间，支持 4 种格式（`26/12/28(Mo) 21:16`、`2026-12-28 21:16`、`2026-12-28 21:16:05`、`2026/12/28(Mo) 21:16`），悬停提示保留 `YYYY-MM-DD HH:MM:SS`。 |
| M2 HLS 最高码率 | 开启 | 过滤 `.m3u8` 主播放列表，仅保留 `BANDWIDTH` 最高的流（同码率取更高分辨率），保留音轨与字幕轨道，列表异常时原样放行。 |
| M3 时间线图片不裁剪 | 关闭 | 通过 CSS `contain` 显示完整图片比例。 |
| M4 视频播放控制 | 关闭 | 两个独立开关：关闭视频自动循环（同时拦截脚本触发的即时重播）和播放时自动取消静音（保留用户的手动静音操作）。 |

### 专注净化（按需开启）

以下选项默认全部关闭，开启后立即生效，不改动账号本身设置：

- 隐藏推广广告推文。
- 隐藏趋势、Grok（含内联 `grokImgGen` 与 Grok 操作按钮）和 Premium 推广元素。
- 隐藏右下角私信（DM）浮窗。
- 浅色模式暖色护眼背景（`#fdfdf5`，仅在浅色模式下生效）。
- 视口宽度 `>=1280px` 时将桌面时间线主栏放宽到 `680px`（弹窗内主栏维持 `600px`）。
- 访问 `/home` 时默认切到“正在关注”标签（每次访问仅执行一次）。

![浅色模式下的设置面板](assets/preview-settings-light.png)

## 原生入口与界面

- **左侧导航按钮（`#xkit-nav-btn`）**：插在 X 的“更多”按钮上方，随导航栏宽度自动切换文字模式与仅图标模式，有下载任务时显示黑白角标。
- **主页头部胶囊（`#xkit-profile-top-btn`）**：仅在用户主页显示，位于头部操作按钮旁，有缓存时显示已采集条数。
- **无悬浮控件**：不在页面右下角或左下角挂载浮窗。
- **主题同步**：自动跟随 X 当前的浅色（`light`）、暗蓝（`dim`）、深黑（`dark`）主题。
- **语言切换**：默认英文，在**设置**标签中可实时切换 `English / 简体中文`。

![X Kit 架构示意](assets/architecture.png)

## 快捷键

| 快捷键 | 操作 |
| --- | --- |
| `Alt+T` | 打开**热门** / **书签**标签 |
| `Alt+R` | 打开**回溯**标签 |
| `Alt+D` | 打开**下载**标签 |
| `Alt+X` | 切换抽屉并打开当前上下文默认标签 |
| `Esc` | 关闭当前弹窗或抽屉 |

焦点位于输入框或发推编辑器内时不触发快捷键；`#xkit-ui` 内部按键不会冒泡给 X 的全局快捷键。

## 安装步骤

推荐使用 Tampermonkey（篡改猴），也兼容 ScriptCat（脚本猫）。

1. 在 **Microsoft Edge**（`edge://extensions/`）或 **Google Chrome / Chromium**（`chrome://extensions/`）打开扩展管理页，开启**开发者模式**，并进入 Tampermonkey（或 ScriptCat）详情页开启**允许运行用户脚本**。
2. 点击**[一键安装 X Kit](https://raw.githubusercontent.com/yJie05up/x-kit/main/dist/x-kit.user.js)**，或在 Tampermonkey **实用工具 → 从文件导入**中选择 `dist/x-kit.user.js`（也可拖入浏览器窗口），确认安装。
3. 若使用浏览器默认下载目录的子文件夹（而非已授权的本地绝对路径），请在 Tampermonkey 的**设置 → 配置模式：高级 → 下载 BETA → 下载模式**中选择 **Browser API**，确保文件名按模板生成。
4. 按提示允许 `@connect` 域名（`api.x.com`、`api.twitter.com`、`cdn.syndication.twimg.com`、`pbs.twimg.com`、`video.twimg.com`），刷新 `x.com`。

### 在 ScriptCat 与 Tampermonkey 之间迁移

1. 在旧管理器中打开 **X Kit → 设置 → 迁移与备份 → 导出备份**，保存 `x-kit-backup.json`（含 `xkit-prefs`、`xmd-plus-settings`、`xmd-plus-history`）。
2. 在新管理器安装 `dist/x-kit.user.js`，随后停用或卸载旧脚本，避免重复注入钩子。
3. 刷新 `x.com` 后在设置里点击**导入备份**。已授权本地目录（`xmd-save-handles-v1`）、首页回溯（`xkit-rewind-v1`）与热门/书签缓存（`xkit-top-v1`）保存在 `x.com` 的 IndexedDB 中，卸载旧管理器后仍会保留。

## 本地存储键说明

| 键名 / 存储库 | 用途 |
| --- | --- |
| `xkit-prefs` | 界面语言、模块开关、阅读与播放设置、日期格式、专注净化开关、上次标签页、热门排行偏好 |
| `xmd-plus-settings` | 文件名模板、并发数、视频画质、保存目录、ZIP 与去重选项 |
| `xmd-plus-history` | 已完成的媒体下载记录（保留最近 2,000 条） |
| `xmd-plus-query` | 缓存的 GraphQL `TweetResultByRestId` / `TweetDetail` 查询模板 |
| `xmd-save-handles-v1`（IndexedDB） | 已授权的本地文件夹句柄（File System Access API） |
| `xkit-rewind-v1`（IndexedDB） | 首页回溯记录（最多 3,000 条，回退键 `xkit-rewind-items`） |
| `xkit-top-v1`（IndexedDB） | 主页、`__bookmarks__` 与各书签文件夹 `__bookmarks__:<folderId>` 缓存（每个键最多 5,000 条，精简回退为 `sessionStorage` 中的 200 条 `xtp_cache_v1:*`） |

## 开发与测试

需要 **Node.js >= 20**（无需 `npm install`）。

```bash
npm run verify   # 一键运行 build + test + bench

# 分步执行
npm run build    # 或: node tools/build.mjs
npm test         # 或: node --test tests/*.test.cjs
npm run bench    # 或: node tests/perf-bench.mjs
```

`node tools/build.mjs` 会生成单文件产物 `dist/x-kit.user.js` 并使用 `vm.Script` 校验语法。

相关文档：[更新日志](../CHANGELOG.md) · [贡献指南](../CONTRIBUTING.md) · [安全说明](../SECURITY.md)

## 免责声明

X Kit 是独立的本地浏览器工具，与 X Corp. 无隶属或背书关系。所有数据存储、解析、ZIP 打包与导出均在浏览器本地完成，脚本不会向任何外部服务器发送数据。使用时请遵守创作者版权及平台访问频率限制。

## 许可证

MIT License，Copyright (c) 2026 yJie05up。详见 [LICENSE](../LICENSE)。
