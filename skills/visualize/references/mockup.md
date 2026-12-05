# 界面原型、离线 Tailwind 与双套主题变量规范

## 1. 离线 Tailwind 运行时（UnoCSS `preset-wind3`）

Viewer 内置基于 `@unocss/core` + `@unocss/preset-wind3` 的纯浏览器离线样式引擎（**严格零 `eval`**），具备以下能力：

- **自动按需生成**：自动扫描初始 DOM 与动态通过 JS 插入/修改的 `class` 属性，实时生成对应 CSS。
- **暗黑模式联动**：配置为 `dark: 'class'`，与 Viewer 自动维护在 `<html>` 上的 `.dark` / `.light` 及 `data-theme="dark" | "light"` 实时同步，直接使用 `dark:bg-slate-800`、`dark:text-slate-100` 即可生效。
- **任意值与响应式**：完整支持任意 CSS 变量与尺寸写法，如 `bg-[var(--card)]`、`text-[var(--foreground)]`、`border-[var(--border)]`、`grid-cols-[220px_1fr]`、`sm:` / `md:` / `lg:`。
- **内置边框 Preflight**：Viewer 已为含 `border` / `divide-` 类的元素注入默认 `border-style: solid; border-color: var(--border)`，直接写 `border rounded-lg` 即可呈现清晰的主题边框。

## 2. SEP-1865 与 `generative_ui` 语义变量双套映射表

Viewer 在亮暗模式下会自动补齐 76 个 SEP-1865 标准变量，并与 AGY `generative_ui` / shadcn 语义变量做**双向映射**。无论你习惯写哪一套，二者保持等价且随宿主主题实时切换：

| 用途 | SEP-1865 变量（`--color-*`） | `generative_ui` / shadcn 别名 | 浅色默认 | 深色默认 |
| :--- | :--- | :--- | :--- | :--- |
| 页面主背景 | `--color-background-primary` | `--background`、`--content` | `#ffffff` | `#0f172a` |
| 卡片/次级容器 | `--color-background-secondary` | `--card`、`--sidebar`、`--popover` | `#f8fafc` | `#1e293b` |
| 弱化底色/徽章底 | `--color-background-tertiary` | `--muted`、`--secondary` | `#f1f5f9` | `#334155` |
| 主文字 | `--color-text-primary` | `--foreground`、`--secondary-foreground` | `#0f172a` | `#f8fafc` |
| 次级说明文字 | `--color-text-secondary` | `--muted-foreground` | `#475569` | `#cbd5e1` |
| 占位/弱提示文字 | `--color-text-tertiary` | `--placeholder` | `#64748b` | `#94a3b8` |
| 反色文字（主按钮内） | `--color-text-inverse` | `--primary-foreground` | `#ffffff` | `#0f172a` |
| 主边框 | `--color-border-primary` | `--border` | `#cbd5e1` | `#334155` |
| 卡片细边框 | `--color-border-secondary` | `--card-border` | `#e2e8f0` | `#1e293b` |
| 聚焦环 | `--color-ring-primary` | `--ring` | `#2563eb` | `#60a5fa` |
| 主强调/链接色 | `--color-text-info` | `--primary`、`--accent`、`--link` | `#2563eb` | `#60a5fa` |
| 成功状态色 | `--color-text-success` | `--success` | `#16a34a` | `#4ade80` |
| 警告状态色 | `--color-text-warning` | `--warning` | `#d97706` | `#fbbf24` |
| 错误/危险色 | `--color-text-danger` | `--error`、`--destructive` | `#dc2626` | `#f87171` |
| 代码前景色 | `--code-foreground` | `--code-foreground` | `#1e293b` | `#e2e8f0` |

此外还内置以下辅助变量可直接使用：
- **状态浅底与浅框**：`--color-background-{info,danger,success,warning,ghost,disabled}`、`--color-border-{info,danger,success,warning,ghost,disabled}`。
- **排版、圆角与阴影**：`--font-sans`、`--font-mono`、`--border-radius-{xs,sm,md,lg,xl,full}`、`--shadow-{hairline,sm,md,lg}`。

## 3. Inline 固定外边框内的留白与排版原则

Inline Surface 的外层 Viewer 已经自带圆角外边框与紧凑顶栏（包含标题、「在侧栏打开」、源码、复制、导出按钮），因此在编写 Widget 内容时遵循以下约束，可避免「套娃边框」与视觉拥挤：

1. **不重复画窗口外壳**：不要在根节点再包一层带大阴影和假红绿灯按钮的外壳卡片；直接把内容平铺在透明画布上，仅对内部 KPI 指标块、子分区使用轻边框卡片（`bg-[var(--card)] border border-[var(--card-border)] rounded-lg`）。
2. **统一内边距**：`body` 默认 `margin: 0; padding: 0; background: transparent;`，推荐在最外层容器设置 `p-4`（16px）或 `p-5`（20px），保持呼吸感。
3. **禁止锁死全屏高度**：Inline 中**不要**使用 `h-screen`、`min-h-screen` 或 `height: 100vh`，让内容按自然流高度撑开，Viewer 的 `ResizeObserver` 才会将外层卡片调整到刚好贴合内容的高度。
4. **防横向溢出**：表格与长代码块外层加 `overflow-x-auto`，栅格优先用 `grid-cols-1 sm:grid-cols-2 lg:grid-cols-3` 自适应窄对话栏宽度。

```html
<div class="p-4 space-y-4">
  <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
    <div class="rounded-lg border border-[var(--card-border)] bg-[var(--card)] p-3.5">
      <div class="text-xs text-[var(--muted-foreground)]">活跃节点</div>
      <div class="mt-1 text-2xl font-semibold text-[var(--foreground)]">128</div>
      <div class="mt-1 text-xs text-[var(--success)]">+12.4% 较昨日</div>
    </div>
    <div class="rounded-lg border border-[var(--card-border)] bg-[var(--card)] p-3.5">
      <div class="text-xs text-[var(--muted-foreground)]">P95 延迟</div>
      <div class="mt-1 text-2xl font-semibold text-[var(--foreground)]">42 ms</div>
      <div class="mt-1 text-xs text-[var(--muted-foreground)]">目标 &lt; 80 ms</div>
    </div>
    <div class="rounded-lg border border-[var(--card-border)] bg-[var(--card)] p-3.5">
      <div class="text-xs text-[var(--muted-foreground)]">告警队列</div>
      <div class="mt-1 text-2xl font-semibold text-[var(--warning)]">3</div>
      <div class="mt-1 text-xs text-[var(--muted-foreground)]">均已自动限流</div>
    </div>
  </div>
</div>
```

## 4. 何时改用 `open_sidepane_canvas`

满足以下任意条件时，**直接调用 `open_sidepane_canvas`**，不要硬塞进内联卡片：

- 内容自然高度预估超过 `750–800px`；
- 多栏/侧边栏布局、≥ 4 列的复杂宽表、多 Tab 工作台或分屏对比器；
- 算法步进演示、实时仿真调参面板或需要与对话内容长期并排对照的交互原型。
