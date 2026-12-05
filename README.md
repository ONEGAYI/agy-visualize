<p align="center">
  <img src="assets/logo.svg" alt="AGY Visualize Logo" width="88" height="88" />
</p>

<h1 align="center">AGY Visualize</h1>

<p align="center">
  基于 SEP-1865 MCP Apps 的 Antigravity 原生可视化插件：在对话内联卡片与侧栏全高画布中直接渲染自由编写的交互式 HTML / SVG Widget。
</p>

---

## 核心特性

- **双 Surface 架构与无缝联动**：拆分为内联卡片（`render_inline_widget`，自动撑高上限 `800px`）与右侧全高画布（`open_sidepane_canvas`，支持历史下拉切换与原地刷新）。点击「在侧栏打开」即可在侧栏在线时零模型消耗秒切，离线时经自绘确认浮层受控唤起；侧栏折叠或关闭后内联卡片自动恢复。
- **5 大核心库开箱离线可用**：单文件 Viewer 预打包并隔离注入 **Tailwind 运行时（UnoCSS `preset-wind3`）**、**Chart.js v4**、**Mermaid v11**、**Lucide 图标** 与 **KaTeX 数学公式**，严格零 `eval` / `new Function`，离线环境可直接绘图。
- **亮暗双套主题同步**：自动承接宿主 `light` / `dark` 主题，完整补齐 76 个 SEP-1865 `--color-*` 变量并与 `generative_ui` / shadcn 语义变量（`--background`、`--card`、`--foreground`、`--chart-1..6` / `--viz-series-1..6` 等）双向映射。
- **双向交互 Bridge（`window.agyViz`）**：支持从 Widget 向对话发起追问、静默附加上下文、持久化 ≤ `256 KiB` 交互状态、受控打开 `http(s)` 外部链接与本机文件视图，全部方法内置宿主能力门控与安全降级。
- **大源码分块落盘与本地文件直读**：工具返回值仅携带轻量 Widget Handle（彻底规避 1 MiB trajectory 截断），支持 `filePath` 安全读取 `.html` / `.htm` / `.svg`（≤ `5 MiB`），本地 `${PLUGIN_DATA}` 维护 100 条 / `50 MiB` LRU 淘汰。

## 与内置 `generative_ui` 对比

| 维度 | `agy-visualize`（本插件） | Antigravity 内置 `generative_ui` |
| :--- | :--- | :--- |
| **渲染落位** | 对话内联卡片（≤800px）+ 右侧全高侧栏画布（`aux_pane`）+ 历史切换 | 独立 HTML Artifact / 对话内嵌预览 |
| **离线内置库** | Tailwind（UnoCSS `preset-wind3`）+ Chart.js + Mermaid + Lucide + KaTeX | 仅基础 Tailwind |
| **外部 CDN 扩展** | 支持 4 个白名单 CDN 按需加载 ECharts / D3 / Plotly 等 | 全网 CDN 封锁 |
| **双向交互与状态** | `window.agyViz` 支持发追问、附加上下文、≤256 KiB 持久化状态、开本地文件 | 单向展示，无回调与持久化状态 |
| **源码管理** | 顶栏一键查看源码、复制、导出独立 HTML，支持 `filePath` 迭代大文件 | 以 Artifact 文件为主 |
| **推荐路由** | 启用本插件期间默认首选 | 仅在用户明确要求独立 HTML Artifact 文件时使用 |

## 快速安装与本机部署

环境要求：**Node.js >= 20**、**npm**。

```bash
# 1. 安装依赖（请使用 npm，勿混用 pnpm）
npm install

# 2. 构建服务端 bundle（dist/server.mjs）与单文件 Viewer（dist/viewer.html）
npm run build

# 3. 洁净部署到本机 Antigravity 插件目录（默认 ~/.gemini/config/plugins/agy-visualize）
npm run deploy:local
```

如需部署到指定目录进行隔离测试，可传入 `--target`：

```bash
node scripts/deploy-local.mjs --target /path/to/custom/agy-visualize
```

部署完成后，在 Antigravity 的 **Customizations / Plugins** 页面确认 **AGY Visualize** 已启用即可生效（无需重启，新回合自动加载插件路由规则与 `agy-visualize` Skill）。

## 核心工具与 `window.agyViz` 速览

### 模型可见 MCP 工具

| 工具名 | 适用场景 | 主要参数 |
| :--- | :--- | :--- |
| `render_inline_widget` | 对话流内联卡片（紧凑图表、架构图、单目的示意，上限 `800px`） | `title`（必填），`html` / `filePath`（二选一），`description`、`widgetId`、`initialState`、`maxHeight`（`150–800`） |
| `open_sidepane_canvas` | 侧栏全高画布（复杂看板、宽表、多 Tab 原型、>800px 内容或展开既有 `widgetId`） | 全部可选：`widgetId`、`title`、`html` / `filePath`、`description`、`initialState`；空参可唤醒停靠目标或最近 Widget |

> 其余 `app_*` 私有工具（`app_get_widget`、`app_save_state`、`app_load_state`、`app_list_widgets`、`app_canvas_presence`、`app_get_canvas_state`、`app_dock_to_canvas`）均声明 `visibility: ["app"]`，仅由 Viewer 内部调用，不占用模型上下文。

### `window.agyViz` Bridge 能力

| 成员 / 方法 | 作用与约束 |
| :--- | :--- |
| `widgetId` / `surface` / `initialState` | 当前 Widget ID、落位表面（`'inline' \| 'canvas'`）与已恢复初始状态 |
| `capabilities` | 实时宿主能力门控对象：`{ sendPrompt, attachContext, saveState, loadState, openLink, openFile }` |
| `sendPrompt(text, { target? })` | 由用户点击触发，向当前会话（`'current'`）或新会话（`'new'`）发送追问 |
| `attachContext(text)` | 静默同步上下文给下一轮模型调用（不立即触发回复；传 `""` 清空） |
| `saveState(data)` / `loadState()` | 按 `widgetId` 读写持久化 JSON 状态，单条硬上限 `256 KiB` |
| `openLink(url)` | 受控打开外部链接，仅允许 `http:` / `https:` 协议 |
| `openFile(filePath)` | 在宿主侧栏打开本机绝对路径文件视图，缺失能力时返回 `{ ok: false, unsupported: true }` |
| `getTheme()` / `onThemeChange(cb)` | 获取当前 `'light' \| 'dark'` 主题并订阅切换事件（同步派发 `themechange`） |

## 离线内置 5 大库与 CDN 白名单

### 离线内置（零网络依赖，同步预注入）

1. **Tailwind 运行时**：`@unocss/core` + `@unocss/preset-wind3`（`dark: 'class'`，自动扫描动态类名）
2. **Chart.js**：`chart.js/auto`（全局 `window.Chart`，配套 `--chart-1..6` / `--viz-series-1..6`）
3. **Mermaid**：v11（全局 `window.mermaid`，支持 `.mermaid` 自动渲染与亮暗主题联动重绘）
4. **Lucide**：全量图标集（全局 `window.lucide`，支持 `<i data-lucide="...">` 自动替换）
5. **KaTeX**：含离线内联 CSS 与 woff2 字体（全局 `window.katex`，支持 `[data-katex]` / `.katex-expr` 自动渲染）

### CSP 白名单 CDN（按需扩展 ECharts / D3 / Plotly 等）

- `https://cdn.jsdelivr.net`
- `https://unpkg.com`
- `https://cdnjs.cloudflare.com`
- `https://esm.sh`

## 开发调试与测试

### Viewer 热加载调试

开发期间可通过环境变量 `AGY_VISUALIZE_VIEWER_HTML` 将 MCP Server 指向任意本地构建或调试中的 Viewer HTML，修改并重新执行 `npm run build:viewer` 后刷新视图即可生效，无需反复重新部署插件：

```bash
AGY_VISUALIZE_VIEWER_HTML=/abs/path/to/dist/viewer.html node dist/server.mjs --data-dir=./.dev-data
```

### 常用命令

```bash
npm run build       # 构建服务端与单文件 Viewer
npm run typecheck   # TypeScript 静态类型检查
npm test            # 运行全部 Vitest 契约与单元测试（T1–T6）
npm run deploy:local # 洁净部署至本机 ~/.gemini/config/plugins/agy-visualize
```

### 仓库结构

```text
agy-visualize/
├── plugin.json                 # Antigravity 插件清单
├── mcp_config.json             # MCP Server 启动配置
├── assets/logo.svg             # 128×128 透明背景插件图标
├── rules/AGENTS.md             # 插件级路由规则（纯 Markdown，无 frontmatter）
├── skills/visualize/           # 模块化编写规范 Skill（SKILL.md + 4 个 references/*.md）
├── src/
│   ├── server/                 # MCP Server、双 Surface 工具、安全文件读取与 LRU 存储
│   └── viewer/                 # 单文件 Viewer 外壳、srcdoc 隔离、主题同步、离线库与 Bridge
├── scripts/deploy-local.mjs    # 本机洁净部署脚本
└── tests/                      # Vitest 契约测试（T1–T6）
```
