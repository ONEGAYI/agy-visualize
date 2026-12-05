import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import {
  runRuntimeProbes,
  type RuntimeProbeReport,
  type ToolInputPartialStats,
} from './probe';

interface ToolHandlePayload {
  widgetId?: string;
  title?: string;
  surface?: string;
  byteLength?: number;
  probe?: boolean;
  isDefaultView?: boolean;
}

interface ViewerState {
  connected: boolean;
  title: string;
  html: string | null;
  lastRenderedHtml: string | null;
  surface: string;
  probeRequested: boolean;
  probeExecuted: boolean;
  isDefaultView: boolean;
  toolResultReceived: boolean;
  partialStats: ToolInputPartialStats;
  lastProbeReport: RuntimeProbeReport | null;
  reportSaveStatus: string;
}

function getAppShell(): HTMLDivElement {
  const el = document.getElementById('app-shell');
  if (!el) {
    const created = document.createElement('div');
    created.id = 'app-shell';
    document.body.appendChild(created);
    return created;
  }
  return el as HTMLDivElement;
}

const state: ViewerState = {
  connected: false,
  title: 'AGY Visualize',
  html: null,
  lastRenderedHtml: null,
  surface: 'inline',
  probeRequested: false,
  probeExecuted: false,
  isDefaultView: false,
  toolResultReceived: false,
  partialStats: {
    triggered: false,
    count: 0,
    firstSeenAt: null,
    lastSeenAt: null,
    lastKeys: [],
  },
  lastProbeReport: null,
  reportSaveStatus: '尚未上报',
};

let probeFallbackTimer: number | undefined;

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function applyThemeFromContext(ctx?: McpUiHostContext | null): void {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function renderDefaultCanvas(): void {
  const ctx = app.getHostContext();
  const theme = ctx?.theme ?? 'unknown';
  const displayMode = ctx?.displayMode ?? 'unknown';

  getAppShell().innerHTML = `
    <div class="default-canvas">
      <div class="header-row">
        <h1 class="title">${escapeHtml(state.title || 'Visualize 画布')}</h1>
        <span class="badge badge-ok">Surface: ${escapeHtml(state.surface)}</span>
      </div>
      <p class="muted">
        侧栏画布已就绪。当前主题：<strong>${escapeHtml(theme)}</strong>，显示模式：<strong>${escapeHtml(displayMode)}</strong>。
      </p>
      <p class="muted">
        在对话中调用 <code>open_sidepane_canvas</code> 传入自定义 HTML/SVG，即可在此画布渲染并实时更新。
      </p>
    </div>
  `;
}

function renderWidgetHtml(html: string): void {
  if (state.lastRenderedHtml === html) {
    return;
  }
  state.lastRenderedHtml = html;
  const appShell = getAppShell();
  appShell.innerHTML = '';
  const stage = document.createElement('div');
  stage.id = 'widget-stage';
  stage.innerHTML = html;
  appShell.appendChild(stage);

  // 顺序执行内联脚本，确保普通模式下的交互式 Widget 正常运行
  const scripts = Array.from(stage.querySelectorAll('script'));
  for (const oldScript of scripts) {
    const newScript = document.createElement('script');
    for (const attr of Array.from(oldScript.attributes)) {
      newScript.setAttribute(attr.name, attr.value);
    }
    newScript.textContent = oldScript.textContent;
    try {
      oldScript.replaceWith(newScript);
    } catch (err) {
      const banner = document.createElement('div');
      banner.className = 'error-banner';
      banner.textContent = `Widget 脚本执行失败：${err instanceof Error ? err.message : String(err)}`;
      appShell.appendChild(banner);
    }
  }
}

function renderProbeReport(report: RuntimeProbeReport, saveStatus: string, isSavingError = false): void {
  const badge = (ok: boolean, yesText = '允许', noText = '拦截') =>
    `<span class="badge ${ok ? 'badge-ok' : 'badge-warn'}">${ok ? yesText : noText}</span>`;

  const saveBadgeClass = isSavingError
    ? 'badge-err'
    : saveStatus.startsWith('已落盘')
      ? 'badge-ok'
      : 'badge-warn';

  getAppShell().innerHTML = `
    <div class="probe-card">
      <div class="header-row">
        <h1 class="title">AGY 运行时探针 · ${escapeHtml(state.title)}</h1>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="badge">Surface: ${escapeHtml(report.surface)}</span>
          <span class="badge ${saveBadgeClass}">${escapeHtml(saveStatus)}</span>
          <button id="rerun-probe-btn" type="button" class="toolbar-btn">重新探测并落盘</button>
        </div>
      </div>

      <div class="probe-grid">
        <div class="probe-item">
          <div class="probe-item-title">
            <span>1. &lt;iframe srcdoc&gt; CSP</span>
            ${badge(report.iframeSrcdoc.allowed)}
          </div>
          <p class="probe-detail">耗时 ${report.iframeSrcdoc.elapsedMs}ms · ${escapeHtml(report.iframeSrcdoc.reason)}</p>
        </div>

        <div class="probe-item">
          <div class="probe-item-title">
            <span>2. eval / new Function</span>
            ${badge(report.evalAndFunction.evalAllowed || report.evalAndFunction.newFunctionAllowed)}
          </div>
          <p class="probe-detail">
            eval: ${report.evalAndFunction.evalAllowed ? '允许 (=2)' : `拦截 (${escapeHtml(report.evalAndFunction.evalError ?? 'unknown')})`}<br />
            new Function: ${report.evalAndFunction.newFunctionAllowed ? '允许 (=2)' : `拦截 (${escapeHtml(report.evalAndFunction.newFunctionError ?? 'unknown')})`}
          </p>
        </div>

        <div class="probe-item">
          <div class="probe-item-title">
            <span>3. ontoolinputpartial</span>
            ${badge(report.toolInputPartial.triggered, `触发 ${report.toolInputPartial.count} 次`, '未触发')}
          </div>
          <p class="probe-detail">最近字段：${escapeHtml(report.toolInputPartial.lastKeys.join(', ') || '无')}</p>
        </div>

        <div class="probe-item">
          <div class="probe-item-title">
            <span>4. Blob URL</span>
            ${badge(report.blobUrl.allowed, '可用', '不可用')}
          </div>
          <p class="probe-detail">${escapeHtml(report.blobUrl.allowed ? (report.blobUrl.urlPrefix ?? 'blob:') : (report.blobUrl.error ?? 'blocked'))}</p>
        </div>

        <div class="probe-item">
          <div class="probe-item-title">
            <span>5. HostContext &amp; Capabilities</span>
            <span class="badge">CSS 变量 ${report.hostContext.styleVariableCount} 个</span>
          </div>
          <p class="probe-detail">
            theme=${escapeHtml(String(report.hostContext.theme))} · displayMode=${escapeHtml(String(report.hostContext.displayMode))} · origin=${escapeHtml(report.origin)}
          </p>
        </div>
      </div>

      <pre class="probe-json">${escapeHtml(JSON.stringify(report, null, 2))}</pre>
    </div>
  `;

  const rerunBtn = document.getElementById('rerun-probe-btn');
  rerunBtn?.addEventListener('click', () => {
    void executeAndReportProbe();
  });
}

async function executeAndReportProbe(): Promise<void> {
  if (!state.connected) return;
  if (probeFallbackTimer !== undefined) {
    window.clearTimeout(probeFallbackTimer);
    probeFallbackTimer = undefined;
  }
  state.probeExecuted = true;
  state.reportSaveStatus = '探测中…';

  const report = await runRuntimeProbes(app, state.surface, state.partialStats);
  state.lastProbeReport = report;
  renderProbeReport(report, '正在调用 app_report_probe 落盘…');

  try {
    const res = await app.callServerTool({
      name: 'app_report_probe',
      arguments: {
        surface: report.surface,
        report: report as unknown as Record<string, unknown>,
      },
    });
    const structured = (res.structuredContent ?? {}) as { filePath?: string };
    const saved = structured.filePath
      ? `已落盘: ${structured.filePath}`
      : '已落盘 (app_report_probe)';
    state.reportSaveStatus = saved;
    renderProbeReport(report, saved, Boolean(res.isError));
  } catch (err) {
    const msg = `落盘失败: ${err instanceof Error ? err.message : String(err)}`;
    state.reportSaveStatus = msg;
    renderProbeReport(report, msg, true);
  }
}

function scheduleProbeIfReady(immediate: boolean): void {
  if (!state.probeRequested || !state.connected || state.probeExecuted) return;
  if (immediate) {
    void executeAndReportProbe();
    return;
  }
  if (probeFallbackTimer === undefined) {
    probeFallbackTimer = window.setTimeout(() => {
      probeFallbackTimer = undefined;
      if (!state.probeExecuted) {
        void executeAndReportProbe();
      }
    }, 1000);
  }
}

const app = new App(
  {
    name: 'agy-visualize-viewer',
    version: '0.1.0',
  },
  {},
);

// 必须在 app.connect() 之前注册全部生命周期处理器，避免丢失宿主早期通知
app.ontoolinputpartial = (params) => {
  const now = new Date().toISOString();
  state.partialStats.triggered = true;
  state.partialStats.count += 1;
  if (!state.partialStats.firstSeenAt) {
    state.partialStats.firstSeenAt = now;
  }
  state.partialStats.lastSeenAt = now;
  state.partialStats.lastKeys = params.arguments ? Object.keys(params.arguments) : [];
};

app.ontoolinput = (params) => {
  const args = (params.arguments ?? {}) as {
    title?: unknown;
    html?: unknown;
    probe?: unknown;
  };

  // 支持同一侧栏画布被多次调用更新：每轮新 toolinput 重置本轮执行标志
  state.probeExecuted = false;
  state.toolResultReceived = false;
  state.isDefaultView = false;
  state.lastRenderedHtml = null;

  if (typeof args.title === 'string' && args.title.trim()) {
    state.title = args.title.trim();
  }
  state.html = typeof args.html === 'string' ? args.html : null;
  state.probeRequested = args.probe === true;

  if (state.probeRequested) {
    scheduleProbeIfReady(false);
  } else if (state.html !== null && state.html.length > 0) {
    renderWidgetHtml(state.html);
  }
};

app.ontoolresult = (result) => {
  state.toolResultReceived = true;
  const structured = (result.structuredContent ?? {}) as ToolHandlePayload;

  if (typeof structured.title === 'string' && structured.title.trim()) {
    state.title = structured.title.trim();
  }
  if (typeof structured.surface === 'string' && structured.surface.trim()) {
    state.surface = structured.surface.trim();
  }
  if (structured.probe === true) {
    state.probeRequested = true;
  }
  if (structured.isDefaultView === true) {
    state.isDefaultView = true;
  }

  if (state.probeRequested) {
    scheduleProbeIfReady(true);
    return;
  }

  if (state.html !== null && state.html.length > 0) {
    renderWidgetHtml(state.html);
  } else {
    renderDefaultCanvas();
  }
};

app.onhostcontextchanged = (ctx) => {
  applyThemeFromContext(ctx);
};

async function bootstrap(): Promise<void> {
  try {
    await app.connect();
    state.connected = true;
    applyThemeFromContext(app.getHostContext());

    if (state.probeRequested) {
      scheduleProbeIfReady(state.toolResultReceived);
    } else if (state.toolResultReceived && (!state.html || state.isDefaultView)) {
      renderDefaultCanvas();
    } else {
      // 兜底：若由 aux_pane 入口拉起且宿主未立即派发 tool-result，短延迟后自动呈现默认画布并上报诊断
      window.setTimeout(() => {
        if (!state.toolResultReceived && !state.probeRequested && !state.html) {
          state.surface = 'canvas';
          renderDefaultCanvas();
          void executeAndReportProbe();
        }
      }, 300);
    }
  } catch (err) {
    getAppShell().innerHTML = `
      <div class="status-card">
        <div class="header-row">
          <h1 class="title">AGY Visualize</h1>
          <span class="badge badge-err">宿主连接失败</span>
        </div>
        <div class="error-banner">${escapeHtml(err instanceof Error ? err.message : String(err))}</div>
      </div>
    `;
  }
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', () => {
    void bootstrap();
  });
} else {
  void bootstrap();
}
