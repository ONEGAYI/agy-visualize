import type { WidgetSummary, WidgetSurface } from '../server/types.js';
import type { DockConfirmCallbacks } from './canvas-sync.js';
import type { WidgetFrameError } from './widget-frame.js';

export interface ViewerChromeOptions {
  title?: string;
  surface?: WidgetSurface;
  description?: string;
}

export interface ViewerChromeActionHandlers {
  onOpenInCanvas?: () => void | Promise<void>;
  onRestoreInline?: () => void;
  onCopySource?: () => Promise<boolean> | boolean;
  onExportHtml?: () => void | Promise<void>;
  onSelectHistoryWidget?: (widgetId: string) => void | Promise<void>;
  onRefreshHistory?: () => void | Promise<void>;
}

export interface ViewerChrome {
  root: HTMLElement;
  viewer: HTMLDivElement;
  topbar: HTMLElement;
  actionsSlot: HTMLDivElement;
  errorSlot: HTMLDivElement;
  frameHost: HTMLDivElement;
  setTitle(title: string): void;
  setSurface(surface: WidgetSurface): void;
  setDescription(description?: string): void;
  setStatus(statusText: string | null): void;
  showNotice(noticeText: string, durationMs?: number): void;
  showError(error: WidgetFrameError): void;
  clearError(): void;
  getTopbarHeight(): number;
  setActionHandlers(handlers: ViewerChromeActionHandlers): void;
  setOverflowHint(overflowed: boolean): void;
  setSourceCode(source: string | null): void;
  setSourceVisible(visible: boolean): void;
  isSourceVisible(): boolean;
  setHistoryList(widgets: WidgetSummary[], activeWidgetId?: string | null): void;
  setDockedState(docked: boolean, title?: string): void;
  showDockConfirmDialog(callbacks: DockConfirmCallbacks): void;
  hideDockConfirmDialog(): void;
  dispose(): void;
}

const CHROME_STYLE_ID = 'agy-viz-chrome-styles';

function ensureChromeFallbackStyles(doc: Document): void {
  if (!doc.head || doc.getElementById(CHROME_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = CHROME_STYLE_ID;
  style.textContent = `
    .agy-viz-viewer {
      position: relative;
      width: 100%;
      display: flex;
      flex-direction: column;
      border: 1px solid var(--color-border-primary, rgba(148, 163, 184, 0.38));
      border-radius: var(--border-radius-lg, 10px);
      background: var(--color-background-primary, #ffffff);
      color: var(--color-text-primary, #1f2937);
      overflow: hidden;
    }
    .agy-viz-viewer[data-surface="inline"][data-confirm-open="true"] {
      min-height: 260px;
    }
    .agy-viz-viewer[data-surface="canvas"] {
      height: 100vh;
      min-height: 100vh;
      border-radius: 0;
      border-left: 0;
      border-right: 0;
    }
    .agy-viz-topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 6px 10px;
      min-height: 36px;
      border-bottom: 1px solid var(--color-border-secondary, rgba(148, 163, 184, 0.25));
      background: var(--color-background-secondary, rgba(148, 163, 184, 0.08));
      flex-shrink: 0;
      flex-wrap: wrap;
    }
    .agy-viz-topbar-left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      flex: 1 1 auto;
    }
    .agy-viz-title {
      font-size: 13px;
      font-weight: 600;
      line-height: 1.3;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--color-text-primary, inherit);
    }
    .agy-viz-history-controls {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      max-width: 260px;
      flex-shrink: 1;
    }
    .agy-viz-history-select {
      max-width: 200px;
      padding: 2px 6px;
      border-radius: 5px;
      border: 1px solid var(--color-border-secondary, rgba(148, 163, 184, 0.4));
      background: var(--color-background-primary, #ffffff);
      color: var(--color-text-primary, inherit);
      font-size: 11.5px;
      line-height: 1.4;
      text-overflow: ellipsis;
    }
    .agy-viz-status {
      font-size: 11px;
      padding: 1px 7px;
      border-radius: 999px;
      border: 1px solid var(--color-border-secondary, rgba(148, 163, 184, 0.35));
      color: var(--color-text-secondary, #64748b);
      white-space: nowrap;
      max-width: 320px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .agy-viz-topbar-actions {
      display: flex;
      align-items: center;
      gap: 5px;
      flex-shrink: 0;
    }
    .agy-viz-btn {
      cursor: pointer;
      padding: 3px 8px;
      border-radius: 6px;
      border: 1px solid var(--color-border-secondary, rgba(148, 163, 184, 0.42));
      background: var(--color-background-primary, transparent);
      color: var(--color-text-primary, inherit);
      font-size: 11.5px;
      line-height: 1.35;
      white-space: nowrap;
      transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
    }
    .agy-viz-btn:hover:not(:disabled) {
      background: var(--color-background-tertiary, rgba(148, 163, 184, 0.16));
    }
    .agy-viz-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .agy-viz-btn-highlight {
      border-color: var(--color-border-info, #2563eb);
      background: var(--color-background-info, rgba(37, 99, 235, 0.14));
      color: var(--color-text-info, #1d4ed8);
      font-weight: 600;
    }
    .agy-viz-btn-primary {
      border-color: var(--primary, var(--color-text-info, #2563eb));
      background: var(--primary, var(--color-text-info, #2563eb));
      color: var(--primary-foreground, var(--color-text-inverse, #ffffff));
      font-weight: 600;
    }
    .agy-viz-btn-primary:hover:not(:disabled) {
      border-color: var(--primary, var(--color-text-info, #2563eb));
      background: var(--primary, var(--color-text-info, #2563eb));
      color: var(--primary-foreground, var(--color-text-inverse, #ffffff));
      opacity: 0.92;
    }
    .agy-viz-docked-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 12px;
      min-height: 40px;
      background: var(--color-background-secondary, rgba(148, 163, 184, 0.08));
      font-size: 12.5px;
    }
    .agy-viz-docked-text {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--color-text-secondary, #475569);
    }
    .agy-viz-source-panel {
      border-bottom: 1px solid var(--color-border-secondary, rgba(148, 163, 184, 0.25));
      background: var(--color-background-secondary, rgba(15, 23, 42, 0.04));
      padding: 8px 10px;
      max-height: 260px;
      overflow: auto;
    }
    .agy-viz-source-code {
      margin: 0;
      font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
      font-size: 11.5px;
      line-height: 1.45;
      white-space: pre-wrap;
      word-break: break-word;
      color: var(--color-text-primary, inherit);
    }
    .agy-viz-confirm-overlay,
    .agy-viz-modal-backdrop {
      position: absolute;
      inset: 0;
      z-index: 20;
      display: flex;
      align-items: flex-start;
      justify-content: center;
      overflow-y: auto;
      padding: 12px;
      background: rgba(15, 23, 42, 0.48);
    }
    .agy-viz-confirm-card {
      margin: auto 0;
      width: min(460px, 100%);
      border-radius: 10px;
      border: 1px solid var(--color-border-primary, rgba(148, 163, 184, 0.45));
      background: var(--color-background-primary, #ffffff);
      color: var(--color-text-primary, #1f2937);
      padding: 14px 16px;
      box-shadow: 0 12px 28px rgba(15, 23, 42, 0.24);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .agy-viz-confirm-title {
      margin: 0;
      font-size: 13.5px;
      font-weight: 600;
    }
    .agy-viz-confirm-desc {
      margin: 0;
      font-size: 12px;
      line-height: 1.5;
      color: var(--color-text-secondary, #475569);
    }
    .agy-viz-confirm-actions {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-top: 2px;
    }
    .agy-viz-confirm-actions .agy-viz-btn {
      width: 100%;
      text-align: center;
      padding: 6px 10px;
    }
    .agy-viz-error-slot {
      padding: 8px 10px;
      border-bottom: 1px solid var(--color-border-danger, rgba(220, 38, 38, 0.35));
      background: var(--color-background-danger, rgba(220, 38, 38, 0.08));
      color: var(--color-text-danger, #b91c1c);
      font-size: 12.5px;
    }
    .agy-viz-error-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .agy-viz-error-summary {
      font-weight: 600;
      word-break: break-word;
    }
    .agy-viz-error-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .agy-viz-error-btn {
      cursor: pointer;
      padding: 2px 8px;
      border-radius: 5px;
      border: 1px solid var(--color-border-danger, rgba(220, 38, 38, 0.4));
      background: transparent;
      color: inherit;
      font-size: 11.5px;
    }
    .agy-viz-error-details {
      margin: 6px 0 0;
      padding: 6px 8px;
      border-radius: 6px;
      background: rgba(15, 23, 42, 0.06);
      font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
      font-size: 11px;
      line-height: 1.4;
      white-space: pre-wrap;
      word-break: break-word;
      max-height: 160px;
      overflow: auto;
    }
    .agy-viz-frame-host {
      width: 100%;
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      flex-direction: column;
      position: relative;
      overflow: auto;
    }
    .agy-viz-default-canvas {
      padding: 16px;
      font-size: 13px;
      color: var(--color-text-secondary, #64748b);
    }
    .agy-viz-viewer [hidden] {
      display: none !important;
    }
  `;
  doc.head.appendChild(style);
}

function createActionButton(
  doc: Document,
  action: string,
  text: string,
  extraClass?: string,
): HTMLButtonElement {
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = extraClass ? `agy-viz-btn ${extraClass}` : 'agy-viz-btn';
  btn.setAttribute('data-action', action);
  btn.textContent = text;
  return btn;
}

interface TopbarSection {
  el: HTMLElement;
  actionsSlot: HTMLDivElement;
  setTitle(title: string): void;
  setDescription(description?: string): void;
  setSurface(surface: WidgetSurface): void;
  setStatus(statusText: string | null): void;
  showNotice(noticeText: string, durationMs?: number): void;
  setOverflowHint(overflowed: boolean, surface: WidgetSurface): void;
  setSourceEnabled(enabled: boolean): void;
  setSourcePressed(pressed: boolean): void;
  setHistoryList(widgets: WidgetSummary[], activeWidgetId?: string | null): void;
  dispose(): void;
}

function createTopbarSection(
  doc: Document,
  initialTitle: string,
  initialSurface: WidgetSurface,
  initialDescription: string | undefined,
  callbacks: {
    getHandlers: () => ViewerChromeActionHandlers;
    hasSource: () => boolean;
    onToggleSource: () => void;
    onExportHtml: () => void;
  },
): TopbarSection {
  let persistentStatus: string | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let copyFeedbackTimer: ReturnType<typeof setTimeout> | null = null;

  const topbar = doc.createElement('header');
  topbar.className = 'agy-viz-topbar';

  const topbarLeft = doc.createElement('div');
  topbarLeft.className = 'agy-viz-topbar-left';

  const titleEl = doc.createElement('span');
  titleEl.className = 'agy-viz-title';
  titleEl.textContent = initialTitle;
  if (initialDescription) {
    titleEl.title = initialDescription;
  }

  const historyControls = doc.createElement('div');
  historyControls.className = 'agy-viz-history-controls';
  historyControls.setAttribute('data-role', 'history-controls');
  historyControls.hidden = initialSurface !== 'canvas';

  const historySelect = doc.createElement('select');
  historySelect.className = 'agy-viz-history-select';
  historySelect.setAttribute('data-role', 'history-select');
  historySelect.setAttribute('aria-label', '切换历史 Widget');

  const emptyOption = doc.createElement('option');
  emptyOption.value = '';
  emptyOption.textContent = '暂无历史 Widget';
  historySelect.appendChild(emptyOption);
  historySelect.addEventListener('change', () => {
    const selectedId = historySelect.value;
    if (selectedId) {
      void callbacks.getHandlers().onSelectHistoryWidget?.(selectedId);
    }
  });

  const refreshHistoryBtn = createActionButton(doc, 'refresh-history', '刷新');
  refreshHistoryBtn.title = '刷新历史 Widget 列表';
  refreshHistoryBtn.addEventListener('click', () => {
    void callbacks.getHandlers().onRefreshHistory?.();
  });

  historyControls.appendChild(historySelect);
  historyControls.appendChild(refreshHistoryBtn);

  const statusEl = doc.createElement('span');
  statusEl.className = 'agy-viz-status';
  statusEl.setAttribute('data-role', 'status-badge');
  statusEl.hidden = true;

  topbarLeft.appendChild(titleEl);
  topbarLeft.appendChild(historyControls);
  topbarLeft.appendChild(statusEl);

  const actionsSlot = doc.createElement('div');
  actionsSlot.className = 'agy-viz-topbar-actions';
  actionsSlot.setAttribute('data-slot', 'actions');

  const openCanvasBtn = createActionButton(doc, 'open-in-canvas', '在侧栏打开');
  openCanvasBtn.hidden = initialSurface !== 'inline';
  openCanvasBtn.addEventListener('click', () => {
    void callbacks.getHandlers().onOpenInCanvas?.();
  });

  const sourceBtn = createActionButton(doc, 'toggle-source', '源码');
  sourceBtn.setAttribute('aria-pressed', 'false');
  sourceBtn.disabled = true;
  sourceBtn.addEventListener('click', callbacks.onToggleSource);

  const copyBtn = createActionButton(doc, 'copy-source', '复制');
  copyBtn.disabled = true;
  copyBtn.addEventListener('click', () => {
    if (!callbacks.hasSource()) return;
    void (async () => {
      const ok = await Promise.resolve(callbacks.getHandlers().onCopySource?.());
      if (!ok) return;
      if (copyFeedbackTimer !== null) {
        clearTimeout(copyFeedbackTimer);
      }
      copyBtn.textContent = '已复制';
      copyFeedbackTimer = setTimeout(() => {
        copyFeedbackTimer = null;
        copyBtn.textContent = '复制';
      }, 1800);
    })();
  });

  const exportBtn = createActionButton(doc, 'export-html', '导出');
  exportBtn.disabled = true;
  exportBtn.addEventListener('click', () => {
    if (callbacks.hasSource()) {
      callbacks.onExportHtml();
    }
  });

  actionsSlot.appendChild(openCanvasBtn);
  actionsSlot.appendChild(sourceBtn);
  actionsSlot.appendChild(copyBtn);
  actionsSlot.appendChild(exportBtn);

  topbar.appendChild(topbarLeft);
  topbar.appendChild(actionsSlot);

  const renderStatusBadge = (text: string | null): void => {
    if (text && text.trim()) {
      statusEl.textContent = text.trim();
      statusEl.title = text.trim();
      statusEl.hidden = false;
    } else {
      statusEl.textContent = '';
      statusEl.removeAttribute('title');
      statusEl.hidden = true;
    }
  };

  return {
    el: topbar,
    actionsSlot,

    setTitle(title: string) {
      titleEl.textContent = title;
    },

    setDescription(description?: string) {
      if (description && description.trim()) {
        titleEl.title = description.trim();
      } else {
        titleEl.removeAttribute('title');
      }
    },

    setSurface(surface: WidgetSurface) {
      openCanvasBtn.hidden = surface !== 'inline';
      historyControls.hidden = surface !== 'canvas';
    },

    setStatus(statusText: string | null) {
      persistentStatus = statusText && statusText.trim() ? statusText.trim() : null;
      if (noticeTimer === null) {
        renderStatusBadge(persistentStatus);
      }
    },

    showNotice(noticeText: string, durationMs = 5000) {
      if (noticeTimer !== null) {
        clearTimeout(noticeTimer);
        noticeTimer = null;
      }
      renderStatusBadge(noticeText);
      if (durationMs > 0) {
        noticeTimer = setTimeout(() => {
          noticeTimer = null;
          renderStatusBadge(persistentStatus);
        }, durationMs);
      }
    },

    setOverflowHint(overflowed: boolean, surface: WidgetSurface) {
      if (overflowed && surface === 'inline') {
        openCanvasBtn.classList.add('agy-viz-btn-highlight');
        openCanvasBtn.setAttribute('data-highlighted', 'true');
        openCanvasBtn.textContent = '内容较高 · 在侧栏打开';
        openCanvasBtn.title = '内容高度超过 800px 发生溢出，建议在侧栏全高画布中查看';
      } else {
        openCanvasBtn.classList.remove('agy-viz-btn-highlight');
        openCanvasBtn.removeAttribute('data-highlighted');
        openCanvasBtn.textContent = '在侧栏打开';
        openCanvasBtn.removeAttribute('title');
      }
    },

    setSourceEnabled(enabled: boolean) {
      sourceBtn.disabled = !enabled;
      copyBtn.disabled = !enabled;
      exportBtn.disabled = !enabled;
    },

    setSourcePressed(pressed: boolean) {
      sourceBtn.setAttribute('aria-pressed', String(pressed));
      sourceBtn.textContent = pressed ? '收起源码' : '源码';
    },

    setHistoryList(widgets: WidgetSummary[], activeWidgetId?: string | null) {
      historySelect.innerHTML = '';
      if (widgets.length === 0) {
        const opt = doc.createElement('option');
        opt.value = '';
        opt.textContent = '暂无历史 Widget';
        historySelect.appendChild(opt);
        historySelect.disabled = true;
        return;
      }

      historySelect.disabled = false;
      for (const widget of widgets) {
        const opt = doc.createElement('option');
        opt.value = widget.widgetId;
        opt.textContent = widget.title;
        if (activeWidgetId && widget.widgetId === activeWidgetId) {
          opt.selected = true;
        }
        historySelect.appendChild(opt);
      }
      if (activeWidgetId && widgets.some((w) => w.widgetId === activeWidgetId)) {
        historySelect.value = activeWidgetId;
      }
    },

    dispose() {
      if (noticeTimer !== null) {
        clearTimeout(noticeTimer);
        noticeTimer = null;
      }
      if (copyFeedbackTimer !== null) {
        clearTimeout(copyFeedbackTimer);
        copyFeedbackTimer = null;
      }
    },
  };
}

interface ErrorBannerSection {
  el: HTMLDivElement;
  show(error: WidgetFrameError, docked: boolean, hasSource: boolean): void;
  clear(): void;
  syncDocked(docked: boolean): void;
}

function createErrorBanner(doc: Document, onViewSource: () => void): ErrorBannerSection {
  let hasError = false;
  const errorSlot = doc.createElement('div');
  errorSlot.className = 'agy-viz-error-slot';
  errorSlot.setAttribute('data-slot', 'error-banner');
  errorSlot.setAttribute('role', 'alert');
  errorSlot.hidden = true;

  const clear = (): void => {
    hasError = false;
    errorSlot.innerHTML = '';
    errorSlot.hidden = true;
  };

  const show = (error: WidgetFrameError, docked: boolean, hasSource: boolean): void => {
    hasError = true;
    errorSlot.innerHTML = '';
    errorSlot.hidden = docked;

    const header = doc.createElement('div');
    header.className = 'agy-viz-error-header';

    const label =
      error.kind === 'promise'
        ? '异步脚本异常'
        : error.kind === 'mount'
          ? 'Widget 加载失败'
          : '脚本运行错误';

    const summary = doc.createElement('span');
    summary.className = 'agy-viz-error-summary';
    summary.textContent = `${label}：${error.message}`;

    const actions = doc.createElement('div');
    actions.className = 'agy-viz-error-actions';

    const detailLines: string[] = [`类型: ${error.kind}`, `消息: ${error.message}`];
    if (error.lineno !== undefined) {
      detailLines.push(
        `位置: 第 ${error.lineno} 行${error.colno !== undefined ? ` 第 ${error.colno} 列` : ''}`,
      );
    }
    if (error.stack) {
      detailLines.push(`堆栈:\n${error.stack}`);
    }

    const detailsEl = doc.createElement('pre');
    detailsEl.className = 'agy-viz-error-details';
    detailsEl.setAttribute('data-role', 'error-details');
    detailsEl.textContent = detailLines.join('\n');
    detailsEl.hidden = true;

    const toggleBtn = doc.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'agy-viz-error-btn';
    toggleBtn.setAttribute('data-action', 'toggle-error-details');
    toggleBtn.textContent = '查看详情';
    toggleBtn.addEventListener('click', () => {
      const nextHidden = !detailsEl.hidden;
      detailsEl.hidden = nextHidden;
      toggleBtn.textContent = nextHidden ? '查看详情' : '收起详情';
    });

    const dismissBtn = doc.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'agy-viz-error-btn';
    dismissBtn.setAttribute('data-action', 'dismiss-error');
    dismissBtn.textContent = '关闭';
    dismissBtn.addEventListener('click', clear);

    if (hasSource) {
      const viewSourceBtn = doc.createElement('button');
      viewSourceBtn.type = 'button';
      viewSourceBtn.className = 'agy-viz-error-btn';
      viewSourceBtn.setAttribute('data-action', 'view-error-source');
      viewSourceBtn.textContent = '查看源码';
      viewSourceBtn.addEventListener('click', onViewSource);
      actions.appendChild(viewSourceBtn);
    }

    actions.appendChild(toggleBtn);
    actions.appendChild(dismissBtn);
    header.appendChild(summary);
    header.appendChild(actions);

    errorSlot.appendChild(header);
    errorSlot.appendChild(detailsEl);
  };

  return {
    el: errorSlot,
    show,
    clear,
    syncDocked(docked: boolean) {
      errorSlot.hidden = docked || !hasError;
    },
  };
}

interface DockConfirmOverlaySection {
  el: HTMLDivElement;
  show(callbacks: DockConfirmCallbacks): void;
  hide(): void;
}

function createDockConfirmOverlay(doc: Document, viewer: HTMLElement): DockConfirmOverlaySection {
  let activeCallbacks: DockConfirmCallbacks | null = null;

  const confirmOverlay = doc.createElement('div');
  confirmOverlay.className = 'agy-viz-confirm-overlay agy-viz-modal-backdrop';
  confirmOverlay.setAttribute('data-role', 'dock-confirm-overlay');
  confirmOverlay.setAttribute('role', 'dialog');
  confirmOverlay.setAttribute('aria-modal', 'true');
  confirmOverlay.hidden = true;

  const confirmCard = doc.createElement('div');
  confirmCard.className = 'agy-viz-confirm-card';

  const confirmTitle = doc.createElement('h3');
  confirmTitle.className = 'agy-viz-confirm-title';
  confirmTitle.textContent = '在侧栏画布中打开';

  const confirmDesc = doc.createElement('p');
  confirmDesc.className = 'agy-viz-confirm-desc';
  confirmDesc.textContent =
    '当前侧栏未打开或已折叠，受宿主协议限制需发送一条消息触发 AI 调用 open_sidepane_canvas 自动弹开侧栏（会消耗一次模型调用）。';

  const confirmActions = doc.createElement('div');
  confirmActions.className = 'agy-viz-confirm-actions';

  const closeWithAction = (invoke?: (cbs: DockConfirmCallbacks) => void): void => {
    const cbs = activeCallbacks;
    activeCallbacks = null;
    confirmOverlay.hidden = true;
    viewer.removeAttribute('data-confirm-open');
    if (cbs && invoke) {
      invoke(cbs);
    }
  };

  const confirmSendBtn = createActionButton(
    doc,
    'confirm-send-open-canvas',
    '确认发送并打开侧栏',
    'agy-viz-btn-primary',
  );
  confirmSendBtn.addEventListener('click', () => {
    closeWithAction((cbs) => cbs.onConfirmSend());
  });

  const presetOnlyBtn = createActionButton(
    doc,
    'preset-dock-only',
    '仅预设目标，手动从「插件 → Visualize」打开（零模型消耗）',
  );
  presetOnlyBtn.addEventListener('click', () => {
    closeWithAction((cbs) => cbs.onPresetOnly());
  });

  const cancelConfirmBtn = createActionButton(doc, 'cancel-dock-confirm', '取消');
  cancelConfirmBtn.addEventListener('click', () => {
    closeWithAction((cbs) => cbs.onCancel());
  });

  confirmActions.appendChild(confirmSendBtn);
  confirmActions.appendChild(presetOnlyBtn);
  confirmActions.appendChild(cancelConfirmBtn);
  confirmCard.appendChild(confirmTitle);
  confirmCard.appendChild(confirmDesc);
  confirmCard.appendChild(confirmActions);
  confirmOverlay.appendChild(confirmCard);

  return {
    el: confirmOverlay,
    show(callbacks: DockConfirmCallbacks) {
      activeCallbacks = callbacks;
      confirmOverlay.hidden = false;
      viewer.setAttribute('data-confirm-open', 'true');
    },
    hide() {
      closeWithAction();
    },
  };
}

/**
 * 创建固定外边框 + 双 Surface 工具栏的 Viewer 外壳：
 * - Inline：在侧栏打开（支持 >800px 溢出高亮）、源码切换、一键复制、独立 HTML 导出、单行收起占位条与自绘确认浮层；
 * - Canvas：历史 Widget 下拉切换器 + 刷新按钮、源码切换、一键复制、独立 HTML 导出。
 */
export function createViewerChrome(
  container: HTMLElement,
  options: ViewerChromeOptions = {},
): ViewerChrome {
  const doc = container.ownerDocument ?? document;
  ensureChromeFallbackStyles(doc);
  container.innerHTML = '';

  let currentSurface: WidgetSurface = options.surface ?? 'inline';
  let currentTitle = options.title?.trim() || 'AGY Visualize';
  let currentSource: string | null = null;
  let docked = false;
  let handlers: ViewerChromeActionHandlers = {};

  const viewer = doc.createElement('div');
  viewer.className = 'agy-viz-viewer';
  viewer.setAttribute('data-surface', currentSurface);

  // 1. 只读源码面板
  const sourcePanel = doc.createElement('div');
  sourcePanel.className = 'agy-viz-source-panel';
  sourcePanel.setAttribute('data-role', 'source-panel');
  sourcePanel.hidden = true;

  const sourceCodeEl = doc.createElement('pre');
  sourceCodeEl.className = 'agy-viz-source-code';
  sourceCodeEl.setAttribute('data-role', 'source-code');
  sourcePanel.appendChild(sourceCodeEl);

  const setSourceVisible = (visible: boolean): void => {
    const canShow = Boolean(visible && currentSource !== null && !docked);
    sourcePanel.hidden = !canShow;
    topbar.setSourcePressed(canShow);
  };

  // 2. 紧凑顶栏
  const topbar = createTopbarSection(doc, currentTitle, currentSurface, options.description, {
    getHandlers: () => handlers,
    hasSource: () => currentSource !== null,
    onToggleSource: () => setSourceVisible(sourcePanel.hidden),
    onExportHtml: () => {
      void handlers.onExportHtml?.();
    },
  });

  // 3. Inline 单行「已在侧栏打开」收起态占位条
  const dockedBanner = doc.createElement('div');
  dockedBanner.className = 'agy-viz-docked-banner';
  dockedBanner.setAttribute('data-role', 'docked-banner');
  dockedBanner.hidden = true;

  const dockedText = doc.createElement('span');
  dockedText.className = 'agy-viz-docked-text';
  dockedText.textContent = `「${currentTitle}」已在侧栏打开`;

  const restoreBtn = createActionButton(doc, 'restore-inline', '恢复内联显示');
  restoreBtn.addEventListener('click', () => {
    handlers.onRestoreInline?.();
  });
  dockedBanner.appendChild(dockedText);
  dockedBanner.appendChild(restoreBtn);

  // 4. 报错横幅挂载区
  const errorBanner = createErrorBanner(doc, () => setSourceVisible(true));

  // 5. 同源 srcdoc iframe 挂载宿主
  const frameHost = doc.createElement('div');
  frameHost.className = 'agy-viz-frame-host';
  frameHost.setAttribute('data-slot', 'frame-host');

  // 6. 自绘强制确认浮层（严禁使用 window.confirm）
  const confirmOverlay = createDockConfirmOverlay(doc, viewer);

  viewer.appendChild(topbar.el);
  viewer.appendChild(dockedBanner);
  viewer.appendChild(errorBanner.el);
  viewer.appendChild(sourcePanel);
  viewer.appendChild(frameHost);
  viewer.appendChild(confirmOverlay.el);
  container.appendChild(viewer);

  return {
    root: container,
    viewer,
    topbar: topbar.el,
    actionsSlot: topbar.actionsSlot,
    errorSlot: errorBanner.el,
    frameHost,

    setTitle(title: string) {
      currentTitle = title.trim() || 'AGY Visualize';
      topbar.setTitle(currentTitle);
      dockedText.textContent = `「${currentTitle}」已在侧栏打开`;
    },

    setSurface(surface: WidgetSurface) {
      currentSurface = surface;
      viewer.setAttribute('data-surface', currentSurface);
      topbar.setSurface(currentSurface);
    },

    setDescription(description?: string) {
      topbar.setDescription(description);
    },

    setStatus(statusText: string | null) {
      topbar.setStatus(statusText);
    },

    showNotice(noticeText: string, durationMs = 5000) {
      topbar.showNotice(noticeText, durationMs);
    },

    showError(error: WidgetFrameError) {
      const hasSource = currentSource !== null && currentSource.length > 0;
      errorBanner.show(error, docked, hasSource);
    },

    clearError: errorBanner.clear,

    getTopbarHeight() {
      const target = docked ? dockedBanner : topbar.el;
      const rect = target.getBoundingClientRect?.();
      if (rect && typeof rect.height === 'number' && rect.height > 0) {
        return Math.ceil(rect.height);
      }
      return typeof target.offsetHeight === 'number' ? target.offsetHeight : 0;
    },

    setActionHandlers(nextHandlers: ViewerChromeActionHandlers) {
      handlers = { ...handlers, ...nextHandlers };
    },

    setOverflowHint(overflowed: boolean) {
      topbar.setOverflowHint(overflowed, currentSurface);
    },

    setSourceCode(source: string | null) {
      currentSource = source;
      const hasSource = source !== null && source.length > 0;
      sourceCodeEl.textContent = source ?? '';
      topbar.setSourceEnabled(hasSource);
      if (!hasSource) {
        setSourceVisible(false);
      }
    },

    setSourceVisible,

    isSourceVisible() {
      return !sourcePanel.hidden;
    },

    setHistoryList: topbar.setHistoryList,

    setDockedState(nextDocked: boolean, title?: string) {
      if (title !== undefined) {
        currentTitle = title.trim() || currentTitle;
        topbar.setTitle(currentTitle);
      }
      dockedText.textContent = `「${currentTitle}」已在侧栏打开`;
      docked = nextDocked;

      if (docked) {
        viewer.setAttribute('data-docked', 'true');
        setSourceVisible(false);
        topbar.el.hidden = true;
        errorBanner.el.hidden = true;
        frameHost.hidden = true;
        confirmOverlay.hide();
        dockedBanner.hidden = false;
      } else {
        viewer.removeAttribute('data-docked');
        dockedBanner.hidden = true;
        topbar.el.hidden = false;
        frameHost.hidden = false;
        errorBanner.syncDocked(false);
      }
    },

    showDockConfirmDialog: confirmOverlay.show,
    hideDockConfirmDialog: confirmOverlay.hide,

    dispose() {
      topbar.dispose();
      confirmOverlay.hide();
    },
  };
}
