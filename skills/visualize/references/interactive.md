# 双向交互与 `window.agyViz` Bridge 契约

Viewer 在用户脚本执行前，会在同源 `srcdoc` iframe 的全局对象上注入受控的 `window.agyViz` Bridge（仅暴露 `window.agyViz`，不注入任何第三方命名空间）。所有异步方法在宿主能力缺失或调用受限时均**安全返回 `{ ok: false, unsupported?, reason }` 而不抛出未捕获异常**。

## 1. 元信息与实时能力门控

| 属性 | 类型 | 说明 |
| :--- | :--- | :--- |
| `window.agyViz.widgetId` | `string` | 当前 Widget 的持久化唯一 ID（首次流式预览短暂为 `'pending'`，落盘后自动更新）。 |
| `window.agyViz.surface` | `'inline' \| 'canvas'` | 当前 Widget 所在的展示表面，可用于动态调整布局密度（如侧栏展开更多列）。 |
| `window.agyViz.initialState` | `unknown` | 首次挂载时注入的初始状态，或从服务端持久化存储自动恢复的最新 Widget State。 |
| `window.agyViz.capabilities` | `AgyVizCapabilities` | 宿主实时能力布尔对象：`{ sendPrompt, attachContext, saveState, loadState, openLink, openFile }`。 |

> **最佳实践**：渲染依赖宿主能力的按钮（如「追问 AI」「打开源文件」「保存配置」）前，先读取 `window.agyViz.capabilities`；当对应能力为 `false` 时隐藏或禁用按钮并给出简洁 `title` 说明。

## 2. Bridge 方法契约一览

| 方法 | 签名 | 返回值与关键约束 |
| :--- | :--- | :--- |
| 发送追问消息 | `sendPrompt(text, opts?)` | `opts?: { target?: 'current' \| 'new' }`；返回 `Promise<{ ok, unsupported?, reason? }>`。会触发一次新的 AI 回复，**必须绑定在明确的用户点击操作上**。 |
| 静默附加上下文 | `attachContext(text)` | 返回 `Promise<{ ok, unsupported?, reason? }>`。静默更新下一轮模型上下文（不触发立即回复）；传入 `""` 可清空已附加上下文。 |
| 保存持久化状态 | `saveState(data)` | 返回 `Promise<{ ok, widgetId?, stateByteLength?, updatedAt?, unsupported?, reason? }>`。支持任意可 JSON 序列化数据，**单条上限 `256 KiB`（262,144 字节）**；成功后同步刷新 `window.agyViz.initialState`。 |
| 读取持久化状态 | `loadState()` | 返回 `Promise<{ ok, found, state, stateByteLength, widgetId?, unsupported?, reason? }>`。主动从服务端拉取最新保存的 Widget State。 |
| 打开外部链接 | `openLink(url)` | 返回 `Promise<{ ok, url?, unsupported?, reason? }>`。严格校验仅允许 `http:` / `https:` 协议，自动拒绝 `javascript:` / `file:` / `data:`。 |
| 打开本地文件 | `openFile(filePath)` | 返回 `Promise<{ ok, uri?, unsupported?, reason? }>`。仅接受本地绝对路径（Windows `C:\...` / `D:/...` 或 POSIX `/...`），拒绝相对路径与空字节；宿主不支持时返回 `unsupported: true`。 |
| 获取与监听主题 | `getTheme()` / `onThemeChange(cb)` | `getTheme()` 返回 `'light' \| 'dark'`；`onThemeChange(cb)` 注册主题变更回调并返回取消订阅函数 `() => void`。 |

## 3. 可运行最小交互范式

下面演示状态恢复、防抖保存、静默附加上下文、能力门控追问与主题监听的完整组合：

```html
<div class="p-4 space-y-3">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <span class="text-sm font-semibold text-[var(--foreground)]">筛选条件同步示例</span>
    <span id="status" class="text-xs text-[var(--muted-foreground)]"></span>
  </div>

  <div class="flex flex-wrap gap-2" id="filters">
    <button data-tag="frontend" class="px-3 py-1 text-xs rounded-md border border-[var(--border)] bg-[var(--card)]">前端</button>
    <button data-tag="backend" class="px-3 py-1 text-xs rounded-md border border-[var(--border)] bg-[var(--card)]">后端</button>
    <button data-tag="infra" class="px-3 py-1 text-xs rounded-md border border-[var(--border)] bg-[var(--card)]">基础设施</button>
  </div>

  <div class="flex flex-wrap gap-2 pt-1">
    <button id="askBtn" class="px-3 py-1.5 text-xs font-medium rounded-md bg-[var(--primary)] text-[var(--primary-foreground)]">
      基于当前筛选追问 AI
    </button>
    <button id="docBtn" class="px-3 py-1.5 text-xs rounded-md border border-[var(--border)] bg-[var(--card)]">
      打开官方文档
    </button>
  </div>
</div>

<script>
  const viz = window.agyViz;
  const statusEl = document.getElementById('status');
  const askBtn = document.getElementById('askBtn');
  const docBtn = document.getElementById('docBtn');

  let selected = Array.isArray(viz?.initialState?.selected) ? [...viz.initialState.selected] : ['frontend'];
  let saveTimer = null;

  function setStatus(msg) {
    statusEl.textContent = msg;
  }

  function renderButtons() {
    document.querySelectorAll('#filters button[data-tag]').forEach((btn) => {
      const active = selected.includes(btn.dataset.tag);
      btn.style.borderColor = active ? 'var(--primary)' : 'var(--border)';
      btn.style.background = active ? 'var(--color-background-info)' : 'var(--card)';
      btn.style.color = active ? 'var(--color-text-info)' : 'var(--foreground)';
    });
  }

  function schedulePersist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      if (viz?.capabilities?.saveState) {
        const res = await viz.saveState({ selected });
        setStatus(res.ok ? `已保存（${res.stateByteLength ?? 0} B）` : (res.reason || '保存失败'));
      }
      if (viz?.capabilities?.attachContext) {
        await viz.attachContext(`当前可视化筛选标签：${selected.join(', ') || '无'}`);
      }
    }, 300);
  }

  document.getElementById('filters').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tag]');
    if (!btn) return;
    const tag = btn.dataset.tag;
    selected = selected.includes(tag) ? selected.filter((t) => t !== tag) : [...selected, tag];
    renderButtons();
    schedulePersist();
  });

  // 能力门控：宿主不支持时禁用按钮
  if (!viz?.capabilities?.sendPrompt) {
    askBtn.disabled = true;
    askBtn.title = '当前宿主不支持向对话发送消息';
  }
  askBtn.addEventListener('click', async () => {
    const res = await viz.sendPrompt(`请结合当前选中的模块（${selected.join('、') || '全部'}）给出架构优化建议。`);
    if (!res.ok) setStatus(res.reason || '发送失败');
  });

  if (!viz?.capabilities?.openLink) {
    docBtn.disabled = true;
  }
  docBtn.addEventListener('click', () => viz.openLink('https://modelcontextprotocol.io'));

  // 监听主题变化并清理
  const unsub = viz?.onThemeChange?.((theme) => setStatus(`主题已切换为 ${theme}`));
  window.addEventListener('pagehide', () => unsub?.());

  renderButtons();
  setStatus(`Surface: ${viz?.surface ?? 'inline'} · 主题: ${viz?.getTheme?.() ?? 'light'}`);
</script>
```

## 4. 安全边界与禁止事项

1. **严禁 `eval` 与 `new Function`**：所有逻辑必须使用静态 JavaScript 函数，禁止动态求值或向 `setTimeout` / `setInterval` 传入代码字符串。
2. **严禁 `window.confirm` / `window.alert` / `window.prompt`**：沙盒 iframe 中浏览器原生弹窗会被拦截或阻断交互；任何二次确认请使用页面内自绘 DOM 确认条或浮层。
3. **严禁自动触发 `sendPrompt`**：切勿在页面初始化、`onload` 或定时器中未经用户点击自动调用 `sendPrompt`（避免意外消耗模型额度）；如需同步状态给 AI，请使用静默无回复的 `attachContext`。
4. **严控状态体积**：持久化状态单条不得超过 `256 KiB`；只存精简的筛选条件、表单值或选中 ID，不要把原始大数据集或完整 HTML 塞进 `saveState`。
