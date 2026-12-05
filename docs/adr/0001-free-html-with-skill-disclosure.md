---
status: accepted
---

# 采用自由 HTML/SVG 渲染与插件 Skill 渐进披露（基于 SEP-1865 MCP Apps）

本插件基于 Antigravity 原生 SEP-1865 MCP Apps（TypeScript / Node.js + Vite 单文件 Viewer）构建，允许 AI 直接提交自由编写的 HTML/SVG/CSS/JS 作为 Widget 渲染，并通过插件自带的模块化 Skill（`SKILL.md` + `references/`）按需披露设计规范与库用法，而不限制为固定 JSON 组件目录，也不额外增设强制性的 `read_me` MCP 工具门禁。

## Considered Options

- **JSON Schema 组件目录（如 `json-render` / `prefab`）**：可控性高但表达力受限于预定义组件，无法自由绘制自定义示意、算法动画、高保真 UI 原型与任意 SVG 图解。
- **两段式 MCP 工具门禁（对齐 Claude `read_me` + `show_widget`）**：虽然能压缩常驻提示词，但每次绘图前会强制多消耗一轮 MCP 往返；Antigravity 原生 Skill 体系本身已支持按需读取与模块化引用，可在不增加 MCP 轮次的前提下达到同等渐进披露效果。
- **仅复用内置 `generative_ui`（`<agent-embed>`）**：零安装成本，但受限于全网 CDN 封锁（仅 Tailwind）且无双向对话回调与状态持久化，无法满足复杂图表库与交互回传需求。

## Consequences

- 核心渲染工具必须同时兼容直接传入代码字符串与传入本地文件路径，且 Viewer 必须自带健壮的脚本执行、错误兜底与主题兼容层。
- 视觉质量高度依赖插件内置 Skill 与模块化 `references/` 的设计规范质量，需与 Viewer 内置运行时库保持同步维护。
