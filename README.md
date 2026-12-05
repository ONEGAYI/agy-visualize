# AGY Visualize

![AGY Visualize 首屏横幅](https://raw.githubusercontent.com/ONEGAYI/agy-visualize/main/docs/images/hero-banner.png)

**告别对着代码干瞪眼和反复切窗预览——让 Antigravity 把数据图表、系统流程图和交互原型直接画进你的对话和右侧大画布**。

平时让 AI 帮你做数据分析、理清架构或者画个界面草图，它往往只能吐出一大段代码和文字，你还得自己复制、存文件、切去浏览器才能看到长什么样；要是遇到公司内网或断网，外链一失效更是直接白屏。装上 `AGY Visualize` 后，你在聊天框里直接提需求就行——**简单图表在对话里原地看，复杂看板一键搬去右侧大画布，不用离开 Antigravity 半步**。

[装上前后对比](#以前有多烦装上后怎么解决) · [对话与侧栏联动](#小图对话里直接看大图一键搬侧栏) · [换肤交互与分享](#深浅主题自动贴合看完还能接着问一键分享) · [开箱体验](#装好就能用一句话直接唤醒) · [一句话安装](#一句话安装与启用) · [开发者参考](#给开发者的技术说明与本地调试)

---

## 以前有多烦，装上后怎么解决

![装上前后真实体验对比](https://raw.githubusercontent.com/ONEGAYI/agy-visualize/main/docs/images/before-after-chat.png)

启用本插件后，你只需像平时一样在聊天框里提需求，AI 会自动优先把可视化内容直接画出来；只有当你明确要求生成独立 HTML Artifact 文件时，才会回退到 Antigravity 内置的 `generative_ui`：

| 以前有多烦 | 装上 AGY Visualize 之后 | 你在聊天窗口只需说 |
| :--- | :--- | :--- |
| **满屏代码看不出趋势**：让 AI 画柱状图、折线图或对比表，结果收到一堆脚本代码，还得手动保存去浏览器预览 | **对话里直接出可交互成品**：原地渲染真实图表，直接悬停看具体数值、点按钮切筛选条件，想改哪里接着说一句就重画 | 「把这组 Q4 性能数据做成可筛选的对比柱状图和趋势折线图」 |
| **架构和公式全靠脑补**：看系统调用链路或推导公式时，纯文本符号密密麻麻，稍微复杂一点就容易看晕 | **流程图、图标与公式同屏对齐**：系统拓扑、步骤流程和数学公式一次排齐，再配清晰卡片层次，一眼看清来龙去脉 | 「帮我画一张微服务请求调度架构图，并把延迟公式一起展示出来」 |
| **离线或公司内网动不动白屏**：网页代码里一引用外部脚本链接，没外网时打开就剩一片空白 | **常用绘图能力开箱全离线**：图表、流程图、图标、数学公式和现代排版全部内置在本机，断网环境一样秒出图不白屏 | 「离线帮我画一个交互式页面原型，方便在会议室里直接演示」 |
| **复杂看板塞在聊框里滑到头晕**：信息一多，对话流里只能挤在一小块里上下翻页，边聊边看非常别扭 | **点一下搬进右侧全高大画布**：对话里的小卡片一键切到右侧通顶画布对照着看，历史画过的多张图也能随时切回 | 「在侧栏画布打开一个可交互的限流算法过程演示」 |

---

## 核心体验一览

### 小图对话里直接看，大图一键搬侧栏

> **原来痛点**：复杂宽表和长演示塞在聊天框里上下滑不到头；可一旦点按钮展开侧栏，最怕插件背着你偷偷发消息扣模型配额，或者把侧栏折叠关掉后，原来对话里那张图就一直缩着找不回来了。

- **侧栏开着时，零额度秒切过去**：右侧画布已经打开的情况下，点一下卡片右上角「在侧栏打开」，瞬间切过去、不额外发消息也不占对话回合，原来聊天流里的卡片会自动收起成一行提示，视野立刻清爽。
- **侧栏没开时，绝不偷偷调用模型**：如果右侧画布还没打开或已被折叠，插件一定会先在卡片里弹框向你说明，你可以明确点头同意让 AI 自动拉起侧栏，也可以选择**零模型消耗**先记下目标、再手动从「插件 → Visualize」打开。
- **收起侧栏，原图自动回来**：无论你是把侧栏折叠、关掉，还是在顶部下拉列表切去看了别的图表，原对话里收起的那一行都会自动恢复成完整卡片，绝不丢进度。

![对话卡片与右侧大画布无缝联动](https://raw.githubusercontent.com/ONEGAYI/agy-visualize/main/docs/images/sidepane-workflow.png)

---

### 深浅主题自动贴合，看完还能接着问、一键分享

> **原来痛点**：习惯了深色界面，AI 画出来的页面却突然冒出一块刺眼的纯白卡片；在图里调好了筛选条件，想让 AI 按这个条件继续分析，或者想把成品发给同事看，还得截图加手工重打一遍说明。

- **深色浅色随宿主无缝切换**：切换到深色或浅色主题时，卡片底色、边框、文字和图表配色瞬间跟着柔和适配，不用刷新也不会把你刚调好的状态清空。
- **看懂了就能点图接着聊**：页面里的交互按钮可以直接把你的问题发回当前对话继续追问，也可以把你刚选好的条件悄悄带给下一轮，而且你的筛选进度会自动记住，下次翻回来看还在原位。
- **成品随时看源码、一键带走分享**：每张图右上角自带「源码」「复制」「导出」按钮，想微调细节直接展开看代码，满意的成品一键导出成自带配色的独立网页文件，同事双击浏览器就能直接打开。

![深浅主题自动适配、交互续聊与一键导出](https://raw.githubusercontent.com/ONEGAYI/agy-visualize/main/docs/images/theme-share-interact.png)

---

### 装好就能用，一句话直接唤醒

> **原来痛点**：很多画图工具得背专门的命令名和语法，换个场景还得反复教 AI 怎么排版配色才不难看。

启用后，插件详情页自带 **3 条中文一键指令**，并内置了场景排版指南；你不需要背任何工具名或格式，直接点击示例或在聊天里像平时一样说出想看的内容即可：

![独立隔离 Antigravity 宿主真实插件界面](https://raw.githubusercontent.com/ONEGAYI/agy-visualize/main/docs/images/plugin-real-host-ui.png)

---

## 一句话安装与启用

### 推荐方式：直接让 Antigravity 帮你装

不用自己手敲命令行——只要本机已安装 **Node.js `>= 20`** 和 **npm**，把下面这段话直接复制发给 Antigravity 即可：

```text
帮我安装 AGY Visualize 插件（仓库：https://github.com/ONEGAYI/agy-visualize.git）：
1. 先检查本机 Node.js 版本是否 >= 20 且 npm 可用（请使用 npm，不要使用 pnpm）。
2. 将仓库克隆到合适目录，依次运行 npm install、npm run build 和 npm run deploy:local，把插件洁净部署到 ~/.gemini/config/plugins/agy-visualize。
3. 全程不要修改全局 config.json；完成后告诉我安装结果，并提醒我去插件页启用 AGY Visualize。
```

> 装完之后只需一步：在 Antigravity 打开 **Customizations → Installed**，确认 **AGY Visualize** 已启用（如果安装前桌面端就已经开着，重启或重载一次窗口就能看到最新图标和本概览页）。接着直接在聊天里说「**帮我画一张交互式架构图，并在对话里直接展示**」即可上手。

| 运行前提 | 要求 | 说明 |
| :--- | :--- | :--- |
| **Antigravity Desktop** | 支持插件与交互视图 | 独立插件运行，不改动全局 `config.json` |
| **Node.js & npm** | Node.js `>= 20` + `npm` | 统一使用 `npm`，勿混用 `pnpm` |
| **操作系统** | Windows / macOS / Linux | 常用绘图库全部本地内置，离线可用 |

<details>
<summary><strong>手动命令行安装、隔离试装与覆盖升级</strong></summary>

```bash
# 1. 克隆仓库并安装依赖（请使用 npm，勿混用 pnpm）
git clone https://github.com/ONEGAYI/agy-visualize.git
cd agy-visualize
npm install

# 2. 构建插件产物
npm run build

# 3. 洁净部署到本机 Antigravity 插件目录（默认 ~/.gemini/config/plugins/agy-visualize）
npm run deploy:local
```

如需部署到指定目录做隔离测试，可传入 `--target`：

```bash
node scripts/deploy-local.mjs --target /path/to/custom/agy-visualize
```

覆盖升级时重新拉取最新代码，再依次运行 `npm install`、`npm run build`、`npm run deploy:local` 即可，旧文件会自动清理。

</details>

---

## 给开发者的技术说明与本地调试

<details>
<summary><strong>MCP 工具契约、window.agyViz 双向接口、离线库与白名单 CDN</strong></summary>

#### 模型可见 MCP 工具

| 工具名 | 适用场景 | 主要参数 |
| :--- | :--- | :--- |
| `render_inline_widget` | 对话流内联卡片（紧凑图表、架构图、单目的示意，自动撑高上限 `800px`） | `title`（必填），`html` / `filePath`（二选一），`description`、`widgetId`、`initialState`、`maxHeight`（`150–800`） |
| `open_sidepane_canvas` | 右侧全高侧栏画布（复杂看板、宽表、多 Tab 原型、>800px 内容或展开既有 `widgetId`） | 全部可选：`widgetId`、`title`、`html` / `filePath`、`description`、`initialState`；空参可唤醒停靠目标或最近 Widget |

> 其余 7 个 `app_*` 私有工具（`app_get_widget`、`app_save_state`、`app_load_state`、`app_list_widgets`、`app_canvas_presence`、`app_get_canvas_state`、`app_dock_to_canvas`）均声明 `visibility: ["app"]`，仅由 Viewer 内部调用。

#### `window.agyViz` 双向 Bridge 接口

| 成员 / 方法 | 作用与约束 |
| :--- | :--- |
| `widgetId` / `surface` / `initialState` | 当前 Widget ID、落位表面（`'inline' \| 'canvas'`）与已恢复初始状态 |
| `capabilities` | 实时宿主能力门控：`{ sendPrompt, attachContext, saveState, loadState, openLink, openFile }` |
| `sendPrompt(text, { target? })` | 由用户点击触发，向当前会话（`'current'`）或新会话（`'new'`）发送追问 |
| `attachContext(text)` | 静默同步上下文给下一轮模型调用（不立即触发回复；传 `""` 清空） |
| `saveState(data)` / `loadState()` | 按 `widgetId` 读写持久化 JSON 状态，单条硬上限 `256 KiB` |
| `openLink(url)` | 受控打开外部链接，仅允许 `http:` / `https:` 协议 |
| `openFile(filePath)` | 在宿主侧栏打开本机绝对路径文件视图，缺失能力时返回 `{ ok: false, unsupported: true }` |
| `getTheme()` / `onThemeChange(cb)` | 获取当前 `'light' \| 'dark'` 主题并订阅切换事件（同步派发 `themechange`） |

#### 离线内置 5 大核心库（零外网依赖、严格零 `eval`）

1. **Tailwind 运行时**：`@unocss/core` + `@unocss/preset-wind3`（`dark: 'class'`，自动扫描动态类名）
2. **Chart.js**：v4（全局 `window.Chart`，配套 `--chart-1..6` / `--viz-series-1..6`）
3. **Mermaid**：v11（全局 `window.mermaid`，支持 `.mermaid` 自动渲染与亮暗主题联动重绘）
4. **Lucide**：全量图标集（全局 `window.lucide`，支持 `<i data-lucide="...">` 自动替换）
5. **KaTeX**：含离线内联 CSS 与 woff2 字体（全局 `window.katex`，支持 `[data-katex]` / `.katex-expr` 自动渲染）

#### 按需扩展白名单 CDN（ECharts / D3 / Plotly 等）

- `https://cdn.jsdelivr.net`
- `https://unpkg.com`
- `https://cdnjs.cloudflare.com`
- `https://esm.sh`

</details>

<details>
<summary><strong>本地热加载调试（AGY_VISUALIZE_VIEWER_HTML）、测试命令与仓库目录</strong></summary>

#### Viewer 热加载调试

开发期间可通过环境变量 `AGY_VISUALIZE_VIEWER_HTML` 将 MCP Server 指向本地调试中的 Viewer HTML，重新运行 `npm run build:viewer` 后刷新视图即可生效：

```bash
AGY_VISUALIZE_VIEWER_HTML=/abs/path/to/dist/viewer.html node dist/server.mjs --data-dir=./.dev-data
```

#### 常用开发与验证命令

```bash
npm run build        # 构建服务端（dist/server.mjs）与单文件 Viewer（dist/viewer.html）
npm run typecheck    # TypeScript 静态类型检查
npm test             # 运行全部 Vitest 契约与单元测试
npm run deploy:local # 洁净部署至本机 ~/.gemini/config/plugins/agy-visualize
```

#### 仓库结构

```text
agy-visualize/
├── plugin.json                 # Antigravity 插件清单
├── mcp_config.json             # MCP Server 启动配置
├── assets/logo.svg             # 128×128 透明背景家族矢量图标
├── docs/images/                # 2x DPR 隔离宿主实拍与宣传图
├── rules/AGENTS.md             # 插件级路由规则（纯 Markdown，无 frontmatter）
├── skills/visualize/           # 模块化编写规范 Skill（SKILL.md + 4 个 references/*.md）
├── src/
│   ├── server/                 # MCP Server、双 Surface 工具、安全文件读取与 LRU 存储
│   └── viewer/                 # 单文件 Viewer 外壳、srcdoc 隔离、主题同步、离线库与 Bridge
├── scripts/deploy-local.mjs    # 本机洁净部署脚本
└── tests/                      # Vitest 契约测试
```

</details>

---

## 使用须知

- **侧栏没开时会先问过你**：受桌面端机制限制，尚未打开的侧栏无法在前端静默弹出；点「在侧栏打开」时会弹出明确确认框，你可以授权让 AI 拉起，也可以零消耗预设后手动从「插件 → Visualize」打开。
- **严格隔离、安全克制**：所有可视化画面均在沙盒内运行，不开放命令行执行或任意本地文件写入；加载本地网页文件仅支持 `.html` / `.htm` / `.svg`（上限 `5 MiB`），外部链接仅限 `http(s)`。
- **历史保留与折叠时机**：本地自动保留最近 100 份历史画面（总占用上限 `50 MiB`，超出自动清理最旧记录）；若单轮对话中画完图后 AI 还继续执行了其他步骤，内联卡片会收在步骤折叠区里，展开或让 AI 直接打开右侧画布即可看到。

---

## 相关文档

| 文档 | 内容简介 |
| :--- | :--- |
| [可视化编写规范 Skill](https://github.com/ONEGAYI/agy-visualize/blob/main/skills/visualize/SKILL.md) | 图表、架构图、界面原型与交互回调的按需编写参考 |
| [领域术语表](https://github.com/ONEGAYI/agy-visualize/blob/main/GLOSSARY.md) | 仓库内统一术语定义 |
| [架构决策记录（ADR）](https://github.com/ONEGAYI/agy-visualize/tree/main/docs/adr) | 自由 HTML 路线、双表面联动与运行隔离设计记录 |
