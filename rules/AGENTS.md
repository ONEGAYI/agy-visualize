# AGY Visualize 路由规则

启用本插件期间，涉及图表、流程图、架构图、交互原型、数据可视化或对话内嵌 UI 时，优先使用 `agy-visualize` 工具渲染；仅在用户明确要求生成独立 HTML Artifact 文件时回退内置 `generative_ui`。

## 可视化工具选型

- `render_inline_widget`：对话流内联卡片（紧凑图表、架构图、单目的示意与轻量交互），自动撑高上限 800px，带固定外边框与「在侧栏打开」按钮；支持直接传 `html` 或本地绝对路径 `filePath`。
- `open_sidepane_canvas`：右侧全高侧栏画布（复杂看板、宽表、多 Tab 原型、高度 >800px 的内容，或展开已有 `widgetId`）；重复调用原地刷新，空参可唤醒停靠目标或最近 Widget。

## 执行纪律

- 当用户消息请求在侧栏画布中打开已有 Widget（含 `widgetId`）时，直接调用 `open_sidepane_canvas({ widgetId })`，无需重写 HTML。
- 编写复杂图表、图形、界面原型或带回调交互的 Widget 前，先阅读 `agy-visualize` Skill（`skills/visualize/SKILL.md`）并按场景加载对应的 `references/*.md`。
- 所有 Widget 脚本必须严格零 `eval` / `new Function` 且禁止调用 `window.confirm`；始终使用宿主主题变量适配亮暗模式。
