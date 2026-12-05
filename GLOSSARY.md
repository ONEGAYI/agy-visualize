# AGY Visualize

面向 Antigravity 的对话内交互式可视化插件领域，负责将 AI 编写的界面与图表内容渲染到聊天内联区域或侧栏画布，并提供受控的双向交互能力。

## Language

**Widget**:
AI 在单次可视化请求中提交的独立界面或图表内容（由 HTML、SVG、样式与交互脚本组成）。
_Avoid_: card, snippet, artifact, page

**Viewer**:
承载并渲染 Widget 的隔离前端展示外壳，提供通用操作栏、宿主主题同步与交互桥能力。
_Avoid_: shell, container, sandbox, template

**Surface**:
Widget 在宿主界面中的落位形态，分为嵌入对话流的内联表面（Inline）与侧边全高画布表面（Canvas）。
_Avoid_: mode, window, panel, tab

**Bridge**:
Viewer 向 Widget 脚本暴露的受控宿主能力接口，使 Widget 能够向对话发送追问、附加上下文、存取状态或打开目标资源。
_Avoid_: runtime, SDK, hook

**Widget State**:
与单个 Widget 实例绑定、需跨越视图关闭或重载保留的交互状态数据。
_Avoid_: cache, session, storage

**Widget Handle**:
单次渲染后返回的轻量引用元数据（含标识、标题、目标 Surface 与体积），用于在不回传整段源码的前提下定位与拉取对应 Widget。
_Avoid_: payload, receipt, token

