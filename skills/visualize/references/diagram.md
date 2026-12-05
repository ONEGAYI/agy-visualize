# 架构图、流程图、图标与数学公式规范

Viewer 已离线内置 `mermaid`（v11）、`lucide` 全量图标集与 `katex`（含内联 CSS 与 woff2 字体），均在用户脚本执行前同步注入 `window` 并挂载了 `MutationObserver` 自动渲染器。

## 1. Mermaid 离线渲染与主题联动

### 自动渲染（首选，最省代码）

直接将 Mermaid 源码放入 `<div class="mermaid">` 或 `<pre class="mermaid">` 中，Viewer 会自动检测、渲染为 SVG 并缓存原始源码；当宿主在亮色与深色模式间切换时，Viewer 会自动以 `default` / `dark` 主题重绘该图：

```html
<div class="p-4">
  <div class="mermaid">
    flowchart LR
      U["用户提问"] --> A["AI 编写 Widget"]
      A -->|"≤ 800px"| I["render_inline_widget"]
      A -->|"> 800px / 看板"| C["open_sidepane_canvas"]
      I -->|"在侧栏打开"| C
  </div>
</div>
```

### 手动编程渲染（适用于动态切换图种或交互更新）

```html
<div id="diagram" class="p-4 overflow-x-auto"></div>
<script>
  const code = `sequenceDiagram
    participant W as Widget
    participant B as window.agyViz
    participant H as AGY Host
    W->>B: saveState(data)
    B->>H: app_save_state (≤256 KiB)
    H-->>W: { ok: true }`;

  async function renderDiagram() {
    const el = document.getElementById('diagram');
    const { svg, bindFunctions } = await window.mermaid.render('seq-' + Date.now(), code);
    el.innerHTML = svg;
    bindFunctions?.(el);
  }

  renderDiagram();
  document.addEventListener('themechange', renderDiagram);
</script>
```

### Mermaid 避坑提示

- 节点文本包含括号 `()`、冒号 `:`、引号或斜杠时，务必使用双引号包裹节点标签，如 `N1["MCP Server (Node 20)"]`。
- 若调用 `window.mermaid.initialize({ theme: 'forest' })` 显式传入 `theme`，Viewer 会锁定用户指定主题，不再随宿主亮暗切换自动覆盖；除非刻意锁定配色，否则不要显式传 `theme`。
- 节点多于 15 个或横向很宽的架构图，请使用 `open_sidepane_canvas` 在全高宽画布中展示。

## 2. 纯 SVG 架构图排版要点

当需要精确控制空间层级、嵌套分组、数据流动画或交互点击节点时，直接编写内联 `<svg>` 往往比 Mermaid 更可控：

1. **响应式视口**：始终提供明确的 `viewBox="0 0 W H"` 与 `width="100%"`（独立 `<svg>` 源码会被 Viewer 自动赋予 `max-width: 100%; height: auto; display: block; margin: 0 auto;`）。
2. **主题变量配色**：在 SVG 的 `fill`、`stroke` 中直接使用 `var(--card)`、`var(--muted)`、`var(--border)`、`var(--foreground)`、`var(--muted-foreground)` 与 `var(--chart-1..6)`，即可零 JS 成本自动适配亮暗模式。
3. **箭头与层级**：通过 `<defs><marker id="arrow" ...>` 复用箭头；按 `<g>` 逻辑分组（背景泳道 → 连线 → 节点卡片 → 标注文字），文字左右预留 ≥ 16px 内边距防止不同系统字体宽度差异导致溢出。

```html
<div class="p-4">
  <svg viewBox="0 0 640 180" width="100%" role="img" aria-label="双 Surface 架构示意">
    <defs>
      <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--muted-foreground)" />
      </marker>
    </defs>
    <rect x="24" y="42" width="160" height="88" rx="12" fill="var(--card)" stroke="var(--chart-1)" stroke-width="2" />
    <text x="104" y="80" text-anchor="middle" font-size="14" font-weight="600" fill="var(--foreground)">MCP Server</text>
    <text x="104" y="102" text-anchor="middle" font-size="11" fill="var(--muted-foreground)">落盘存储 + Handle</text>

    <line x1="184" y1="86" x2="246" y2="86" stroke="var(--muted-foreground)" stroke-width="2" marker-end="url(#arrow)" />

    <rect x="252" y="42" width="160" height="88" rx="12" fill="var(--card)" stroke="var(--chart-2)" stroke-width="2" />
    <text x="332" y="80" text-anchor="middle" font-size="14" font-weight="600" fill="var(--foreground)">Viewer 外壳</text>
    <text x="332" y="102" text-anchor="middle" font-size="11" fill="var(--muted-foreground)">主题 + Bridge + 离线库</text>

    <line x1="412" y1="86" x2="474" y2="86" stroke="var(--muted-foreground)" stroke-width="2" marker-end="url(#arrow)" />

    <rect x="480" y="42" width="136" height="88" rx="12" fill="var(--card)" stroke="var(--chart-4)" stroke-width="2" />
    <text x="548" y="80" text-anchor="middle" font-size="14" font-weight="600" fill="var(--foreground)">srcdoc iframe</text>
    <text x="548" y="102" text-anchor="middle" font-size="11" fill="var(--muted-foreground)">隔离渲染 Widget</text>
  </svg>
</div>
```

## 3. Lucide 离线图标

Viewer 已预注入全量 `window.lucide`（含 `icons`、`createIcons`、`createElement`）并自动观察 DOM 中带 `data-lucide` 属性的元素：

- **声明式自动渲染（推荐）**：直接写 `<i data-lucide="layers" class="w-4 h-4 text-[var(--primary)]"></i>`，静态或后续动态插入的节点都会自动替换为内联 `<svg>`。
- **手动触发 / 编程创建**：必要时可调用 `window.lucide.createIcons()`，或使用 `window.lucide.createElement(window.lucide.icons.Sparkles)` 构造节点。
- **命名规范**：`data-lucide` 使用 kebab-case 名称（如 `bar-chart-3`、`git-branch`、`check-circle-2`、`sliders-horizontal`）。

## 4. KaTeX 离线数学公式

Viewer 已自动注入离线 KaTeX 样式（内联 woff2 字体）与 `window.katex`（支持 `render`、`renderToString`），并提供两种零配置用法：

### 声明式自动渲染（`[data-katex]` 或 `.katex-expr`）

```html
<div class="p-4 space-y-2 text-sm">
  <p>行内公式：<span data-katex="E = mc^2"></span> 与 <span class="katex-expr">\mathcal{O}(n \log n)</span></p>
  <div class="katex-expr" data-display="true">
    \text{Attention}(Q, K, V) = \text{softmax}\!\left(\frac{QK^\top}{\sqrt{d_k}}\right)V
  </div>
</div>
```

- 块级居中展示（`displayMode: true`）可通过以下任一方式开启：`data-display="true"`、`data-display-mode="true"`、`data-katex-display="true"` 或添加类名 `.katex-display`。

### 编程式渲染（适合参数滑块实时联动公式）

```html
<div id="formula"></div>
<script>
  window.katex.render('f(x) = \\frac{1}{\\sigma\\sqrt{2\\pi}} e^{-\\frac{(x-\\mu)^2}{2\\sigma^2}}',
    document.getElementById('formula'),
    { displayMode: true, throwOnError: false }
  );
</script>
```
