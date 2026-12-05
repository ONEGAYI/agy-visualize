---
status: accepted
---

# 双 Surface 拆工具、句柄回传、同源 `srcdoc` 隔离与混合离线 Viewer 架构

本插件将模型可见的渲染入口拆分为两个独立工具——纯内联工具 `render_inline_widget`（不声明 `aux_pane` 入口）与侧栏画布工具 `open_sidepane_canvas`（声明 `aux_pane` 入口、全参数可选、`readOnlyHint: true` 与 `visibility: ["model", "app"]`），二者共享同一个 `ui://agy-visualize/viewer.html` 单文件 Viewer；工具返回值仅携带轻量 Widget Handle，完整源码落盘于 `${PLUGIN_DATA}` 并经 `visibility: ["app"]` 私有工具按需或分块拉取。

经 T1 真实 AGY 运行时探针验证，AGY 宿主允许嵌套 `<iframe srcdoc>`（4ms）但禁止 `eval`/`new Function`（`script-src 'unsafe-inline'` + 4 个 CDN 白名单）、不派发 `ontoolinputpartial`、允许 `Blob` URL，且折叠侧栏时会暂停 `requestAnimationFrame`。因此 Viewer 采用：
- **外层固定边框与顶栏 + 同源 `<iframe srcdoc>` 渲染区**：每次切换或重绘重建干净的同源 `srcdoc` iframe，100% 隔离 Widget 的 CSS/JS 全局域与定时器，同时直接共享父级预加载的离线核心库（Tailwind 运行时、Chart.js、Mermaid、Lucide、KaTeX，均须零 `unsafe-eval`）与 `window.agyViz` Bridge。
- **双路径侧栏联动、强制确认弹窗与 rAF 门控心跳**：Inline 顶栏提供「在侧栏打开」，侧栏已可见时零 AI 轮次直接切换；侧栏未开/折叠时**严禁静默调用 `app.sendMessage`**，须先在卡片内弹出自绘确认浮层明确告知将消耗一次模型调用（提供「确认发送并打开侧栏」「仅预设目标，手动从插件菜单打开（零消耗）」「取消」三项），用户确认后才发消息触发 AI 调用 `open_sidepane_canvas(widgetId)` 自动弹开侧栏，Inline 随即将内容收起为单行「已在侧栏打开」提示；侧栏以 1Hz `rAF` 门控心跳向服务端上报可见态，一旦折叠、关闭或切换至其他 Widget，对应 Inline 自动恢复完整显示。

## Considered Options

- **单一工具同时承担内联与侧栏入口**：AGY 宿主对带 `aux_pane` 入口的工具会自动弹出侧栏，单工具无法稳定区分内联与侧栏；且 AGY 工具懒加载仅预暴露工具名，拆分为 `render_inline_widget` 与 `open_sidepane_canvas` 语义自明。
- **同 iframe 直接 DOM 挂载（不用 `srcdoc`）**：在 Canvas 切换多个 Widget 时容易发生 `const`/`let` 重复声明、定时器泄漏及全局样式互相污染；T1 探针证实 `<iframe srcdoc>` 在 AGY CSP 下完全放行且为同源（4ms），隔离收益显著高于同文档挂载。
- **通过 `visibilitychange` / `innerWidth` 检测侧栏折叠**：T1 实测证明 AGY 折叠侧栏时保持 `visibilityState: "visible"` 与原 `innerWidth`，但会立即冻结 `requestAnimationFrame`；因此采用 1Hz `rAF` 门控心跳统一覆盖折叠与关闭两种不可见状态。
- **工具返回值直接携带完整 HTML**：AGY 对 trajectory 中 `CallToolResult` 有 1 MiB 硬上限，回传 Handle + app-only 分块拉取可彻底规避截断。

## Consequences

- 所有内置离线库与 Viewer 自身脚本必须严格零 `eval` / `new Function`。
- 服务端需额外提供轻量内存态侧栏同步工具（如 `app_canvas_presence`、`app_get_canvas_state`、`app_dock_to_canvas`），仅在 Inline 处于「已在侧栏打开」收起态时按需轮询，常态零轮询开销。
- 构建需严控单文件 Viewer 总体积（< 10 MiB 上限，目标 ≤ 5 MiB），并在 `${PLUGIN_DATA}` 维护 LRU 淘汰（100 条 / 50 MiB）。
