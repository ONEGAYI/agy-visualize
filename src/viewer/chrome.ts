import type { WidgetSurface } from '../server/types.js';
import type { WidgetFrameError } from './sandbox-frame.js';

export interface ViewerChromeOptions {
  title?: string;
  surface?: WidgetSurface;
  description?: string;
}

export interface ViewerChrome {
  root: HTMLElement;
  shell: HTMLDivElement;
  topbar: HTMLElement;
  actionsSlot: HTMLDivElement;
  errorSlot: HTMLDivElement;
  frameHost: HTMLDivElement;
  setTitle(title: string): void;
  setSurface(surface: WidgetSurface): void;
  setDescription(description?: string): void;
  setStatus(statusText: string | null): void;
  showError(error: WidgetFrameError): void;
  clearError(): void;
  getTopbarHeight(): number;
}

const CHROME_STYLE_ID = 'agy-viz-chrome-styles';

function ensureChromeFallbackStyles(doc: Document): void {
  if (!doc.head || doc.getElementById(CHROME_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = CHROME_STYLE_ID;
  style.textContent = `
    .agy-viz-shell {
      width: 100%;
      display: flex;
      flex-direction: column;
      border: 1px solid var(--color-border-primary, rgba(148, 163, 184, 0.38));
      border-radius: var(--border-radius-lg, 10px);
      background: var(--color-background-primary, #ffffff);
      color: var(--color-text-primary, #1f2937);
      overflow: hidden;
    }
    .agy-viz-shell[data-surface="canvas"] {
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
      min-height: 34px;
      border-bottom: 1px solid var(--color-border-secondary, rgba(148, 163, 184, 0.25));
      background: var(--color-background-secondary, rgba(148, 163, 184, 0.08));
      flex-shrink: 0;
    }
    .agy-viz-topbar-left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      flex: 1;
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
    .agy-viz-status {
      font-size: 11px;
      padding: 1px 6px;
      border-radius: 999px;
      border: 1px solid var(--color-border-secondary, rgba(148, 163, 184, 0.35));
      color: var(--color-text-secondary, #64748b);
      white-space: nowrap;
    }
    .agy-viz-topbar-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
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
      position: relative;
      overflow: auto;
    }
    .agy-viz-default-canvas {
      padding: 16px;
      font-size: 13px;
      color: var(--color-text-secondary, #64748b);
    }
  `;
  doc.head.appendChild(style);
}

/**
 * 创建固定外边框 + 紧凑顶栏的 Viewer 外壳骨架。
 * 为 T4 预留右侧动作槽位（actionsSlot）以及报错横幅挂载区（errorSlot）。
 */
export function createViewerChrome(
  container: HTMLElement,
  options: ViewerChromeOptions = {},
): ViewerChrome {
  const doc = container.ownerDocument ?? document;
  ensureChromeFallbackStyles(doc);

  container.innerHTML = '';

  const shell = doc.createElement('div');
  shell.className = 'agy-viz-shell';
  shell.setAttribute('data-surface', options.surface ?? 'inline');

  const topbar = doc.createElement('header');
  topbar.className = 'agy-viz-topbar';

  const topbarLeft = doc.createElement('div');
  topbarLeft.className = 'agy-viz-topbar-left';

  const titleEl = doc.createElement('span');
  titleEl.className = 'agy-viz-title';
  titleEl.textContent = options.title?.trim() || 'AGY Visualize';
  if (options.description) {
    titleEl.title = options.description;
  }

  const statusEl = doc.createElement('span');
  statusEl.className = 'agy-viz-status';
  statusEl.hidden = true;

  topbarLeft.appendChild(titleEl);
  topbarLeft.appendChild(statusEl);

  const actionsSlot = doc.createElement('div');
  actionsSlot.className = 'agy-viz-topbar-actions';
  actionsSlot.setAttribute('data-slot', 'actions');

  topbar.appendChild(topbarLeft);
  topbar.appendChild(actionsSlot);

  const errorSlot = doc.createElement('div');
  errorSlot.className = 'agy-viz-error-slot';
  errorSlot.setAttribute('data-slot', 'error-banner');
  errorSlot.setAttribute('role', 'alert');
  errorSlot.hidden = true;

  const frameHost = doc.createElement('div');
  frameHost.className = 'agy-viz-frame-host';
  frameHost.setAttribute('data-slot', 'frame-host');

  shell.appendChild(topbar);
  shell.appendChild(errorSlot);
  shell.appendChild(frameHost);
  container.appendChild(shell);

  const clearError = (): void => {
    errorSlot.innerHTML = '';
    errorSlot.hidden = true;
  };

  const showError = (error: WidgetFrameError): void => {
    errorSlot.innerHTML = '';
    errorSlot.hidden = false;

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
      detailLines.push(`位置: 第 ${error.lineno} 行${error.colno !== undefined ? ` 第 ${error.colno} 列` : ''}`);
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
    dismissBtn.addEventListener('click', clearError);

    actions.appendChild(toggleBtn);
    actions.appendChild(dismissBtn);
    header.appendChild(summary);
    header.appendChild(actions);

    errorSlot.appendChild(header);
    errorSlot.appendChild(detailsEl);
  };

  return {
    root: container,
    shell,
    topbar,
    actionsSlot,
    errorSlot,
    frameHost,

    setTitle(title: string) {
      titleEl.textContent = title.trim() || 'AGY Visualize';
    },

    setSurface(surface: WidgetSurface) {
      shell.setAttribute('data-surface', surface);
    },

    setDescription(description?: string) {
      if (description && description.trim()) {
        titleEl.title = description.trim();
      } else {
        titleEl.removeAttribute('title');
      }
    },

    setStatus(statusText: string | null) {
      if (statusText && statusText.trim()) {
        statusEl.textContent = statusText.trim();
        statusEl.hidden = false;
      } else {
        statusEl.textContent = '';
        statusEl.hidden = true;
      }
    },

    showError,
    clearError,

    getTopbarHeight() {
      const rect = topbar.getBoundingClientRect?.();
      if (rect && typeof rect.height === 'number' && rect.height > 0) {
        return Math.ceil(rect.height);
      }
      return typeof topbar.offsetHeight === 'number' ? topbar.offsetHeight : 0;
    },
  };
}
