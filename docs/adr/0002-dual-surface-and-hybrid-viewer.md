---
status: accepted
---

# 双 Surface 拆工具、句柄回传与混合离线 Viewer 架构

本插件将模型可见的渲染入口拆分为两个独立工具——纯内联工具（不声明 `aux_pane` 入口）与侧栏画布工具（声明 `aux_pane` 入口且全参数可选），二者共享同一个 `ui://` 单文件 Viewer；渲染工具结果仅返回轻量 Widget Handle，完整源码由 MCP Server 落盘于 `${PLUGIN_DATA}` 并经 `visibility: ["app"]` 私有工具按需或分块拉取；Viewer 采用 Shadow DOM 隔离自身工具栏、将干净文档流留给 Widget 并顺序执行内联脚本，同时离线内置高频核心库（Tailwind 运行时、Chart.js、Mermaid、Lucide、KaTeX）并经 `_meta.ui.csp.resourceDomains` 白名单放行精选 CDN 裸 origin。

## Considered Options

- **单一工具同时承担内联与侧栏入口**：AGY 宿主对带 `aux_pane` 入口的工具可能自动在侧栏打开而非内联展示，单工具无法稳定保证「默认内联、按需侧栏」；且工具名在 AGY 中为懒加载，拆分后可直接通过工具名传达落位语义。
- **工具返回值直接携带完整 HTML**：AGY 对写入 trajectory 的 `CallToolResult` 有 1 MiB 硬上限，超限后 Viewer 将收不到 `ontoolresult`；仅回传 Widget Handle 并经 app-only 工具分块拉取可彻底规避截断。
- **在 Viewer 内再嵌套 `<iframe srcdoc>` 隔离 Widget**：AGY MCP App 默认 `default-src 'none'` 拦截嵌套 frames，且 `frameDomains` 会静默丢弃非 `http(s)` 关键字；在已被 AGY 隔离的独立 origin iframe 内用 Shadow DOM 隔离工具栏并直接挂载 Widget 文档流兼容性更稳妥（具体运行时边界仍通过开工前最小探针复核）。
- **纯 CDN 或纯离线**：纯 CDN 在离线/内网环境下完全不可用；纯离线无法覆盖 D3/ECharts/Three.js 等长尾重库；AGY 的 10 MiB 单文件资源上限正好支持「核心离线 + 长尾 CDN 白名单」混合折中。

## Consequences

- 模型层需通过工具名与插件 `rules/AGENTS.md` 明确区分内联渲染与侧栏画布调用时机。
- 离线打包需严控总包体积（目标 ≤ 5 MiB，留足 10 MiB 上限余量），并维护 `${PLUGIN_DATA}` 的 LRU 容量淘汰策略（默认 100 条 / 50 MiB）。
- Viewer 需在挂载前自动解包完整 HTML 文档并做脚本作用域隔离与运行时错误横幅兜底。
