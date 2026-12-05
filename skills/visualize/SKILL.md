---
name: agy-visualize
description: 使用 agy-visualize 在 Antigravity 对话内联卡片与侧栏画布中编写、渲染高保真交互式 HTML/SVG Widget。覆盖双 Surface 工具选型、5 大离线核心库（Tailwind/Chart.js/Mermaid/Lucide/KaTeX）、亮暗双套主题变量与 window.agyViz 双向交互 Bridge。
---

# AGY Visualize 编写规范

本技能指导你为 `agy-visualize` 编写可在 Antigravity MCP Apps Viewer 中稳定运行的交互式 HTML/SVG Widget。所有 Widget 均在隔离的同源 `<iframe srcdoc>` 中渲染，每次重绘都会重建干净的文档上下文，无跨次变量污染。

## 1. 工具选型与输入方式

| 场景 | 首选工具 | 关键参数与行为 |
| :--- | :--- | :--- |
| 紧凑图表、流程图、架构图、单目的示意、轻量交互（预估高度 ≤ 800px） | `render_inline_widget` | 必填 `title` +（`html` 或 `filePath` 二选一）；可选 `description`、`widgetId`、`initialState`、`maxHeight`（`150–800`，默认 `800`）。 |
| 复杂看板、多列宽表、多 Tab 原型、高度 >800px 内容、展开已有 `widgetId` | `open_sidepane_canvas` | 全部参数可选；传 `widgetId` 可直接展开已有 Widget 无需重写源码；传 `html` / `filePath` 原地刷新侧栏画布。 |

### `html` 与 `filePath` 选择

- **直接传 `html`**：适用于中小型自包含代码。支持传入 HTML 片段（如 `<div>...</div><script>...</script>`）、独立 `<svg>` 或完整 `<!DOCTYPE html>` 文档，Viewer 会自动规范化并补齐基础样式、错误捕获与高度监测。
- **传本地 `filePath`**：仅接受绝对路径、真实路径为 `.html` / `.htm` / `.svg` 的普通文件且体积 ≤ `5 MiB`。当源码较长或需多轮迭代修改时，优先写入工作区文件再传 `filePath`。

## 2. 核心硬约束

1. **严格零 `eval` / `new Function`**：AGY 宿主 CSP 禁止 `'unsafe-eval'`。不得使用 `eval()`、`new Function()`、字符串参数的 `setTimeout("...")` / `setInterval("...")`，或依赖运行时 JIT 编译的第三方库。
2. **Inline 高度上限 800px**：内联 Surface 自动撑高至内容自然高度，但硬截断于 `800px`（超出后内部滚动并高亮顶栏「内容较高 · 在侧栏打开」）。避免在内联 Widget 中使用 `h-screen` / `min-h-screen`；超过 800px 的内容直接调用 `open_sidepane_canvas`。
3. **禁止原生阻断弹窗**：严禁调用 `window.confirm`、`window.alert`、`window.prompt`，交互确认请使用页面内自绘浮层或轻提示。
4. **亮暗双主题自适应**：Viewer 默认透明背景（`background: transparent`）并自动同步 `data-theme`、`.dark` / `.light` 及双套 CSS 变量；禁止写死纯白背景或高对比硬编码色值导致深色/浅色模式割裂。
5. **离线核心库就绪**：Viewer 在用户脚本执行前已同步注入 5 大离线核心库（Tailwind 运行时、`Chart`、`mermaid`、`lucide`、`katex`）及 `window.agyViz` Bridge，无需任何 `<script src>` 即可离线工作。

## 3. 按需参考模块路由（渐进式披露）

编写具体类型的 Widget 前，**仅按需阅读对应模块**，避免一次性加载无关规范：

| 你的目标场景 | 按需阅读参考文件 | 覆盖内容 |
| :--- | :--- | :--- |
| 数据图表、指标对比、趋势与高阶统计图 | [references/chart.md](references/chart.md) | 离线 `Chart`（Chart.js v4）用法、`--chart-1..6` / `--viz-series-1..6` 亮暗色板、`themechange` 动态重绘、4 个白名单 CDN 按需引入 ECharts / D3 / Plotly |
| 流程图、时序图、架构图、图标与数学公式 | [references/diagram.md](references/diagram.md) | 离线 `mermaid` 自动/手动渲染与主题联动、纯 SVG 架构图排版、Lucide `[data-lucide]` 离线图标、KaTeX 离线公式 |
| UI 原型、仪表盘排版、卡片与亮暗主题配色 | [references/mockup.md](references/mockup.md) | 离线 Tailwind（UnoCSS `preset-wind3`、`dark:`、任意值）、SEP-1865 `--color-*` 与 `generative_ui` 语义变量双套映射表、Inline 外边框留白与 Canvas 切换时机 |
| 双向对话追问、状态持久化、打开外部链接或本地文件 | [references/interactive.md](references/interactive.md) | `window.agyViz` Bridge 完整 API 契约、`capabilities` 能力门控、≤ 256 KiB 状态存取范式与安全边界 |
