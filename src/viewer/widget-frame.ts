import { INLINE_MAX_HEIGHT, type WidgetSurface } from '../server/types.js';
import { normalizeWidgetHtml } from './html-normalizer.js';

export interface FrameRuntimeHooks {
  onBeforeUserScripts?: (frameWindow: Window, frameDocument: Document) => void;
  onThemeUpdate?: (frameDocument: Document, frameWindow: Window) => void;
}

export interface WidgetFrameError {
  kind: 'runtime' | 'promise' | 'mount';
  message: string;
  stack?: string;
  lineno?: number;
  colno?: number;
}

export interface FrameResizeInfo {
  naturalHeight: number;
  clampedHeight: number;
  overflowed: boolean;
}

export interface MountWidgetFrameOptions {
  container: HTMLElement;
  html: string;
  surface?: WidgetSurface;
  maxHeight?: number;
  reservedHeaderHeight?: number;
  title?: string;
  hooks?: FrameRuntimeHooks;
  onError?: (error: WidgetFrameError) => void;
  onHeightChange?: (height: number, info: FrameResizeInfo) => void;
}

export interface MountedWidgetFrame {
  frameId: string;
  iframe: HTMLIFrameElement;
  updateTheme: () => void;
  destroy: () => void;
}

type FrameHookFn = (frameWindow: Window, frameDocument: Document) => void;

interface WindowWithFrameHooks extends Window {
  __agyVizFrameHooks?: Record<string, FrameHookFn>;
}

const activeFramesByContainer = new WeakMap<HTMLElement, MountedWidgetFrame>();
let frameSequence = 0;

function getHookRegistry(win: Window): Record<string, FrameHookFn> {
  const typedWin = win as WindowWithFrameHooks;
  if (!typedWin.__agyVizFrameHooks) {
    typedWin.__agyVizFrameHooks = {};
  }
  return typedWin.__agyVizFrameHooks;
}

/**
 * 在容器内挂载同源 <iframe srcdoc> 并隔离渲染 Widget：
 * 每次调用自动销毁容器内旧 iframe，先注入主题变量与 Bridge 钩子，再执行用户脚本并监听报错与高度变化。
 */
export function mountWidgetFrame(options: MountWidgetFrameOptions): MountedWidgetFrame {
  const { container } = options;
  const previous = activeFramesByContainer.get(container);
  if (previous) {
    previous.destroy();
    activeFramesByContainer.delete(container);
  }
  container.innerHTML = '';

  const doc = container.ownerDocument ?? document;
  const parentWin = doc.defaultView ?? window;
  const surface = options.surface ?? 'inline';
  const maxHeight = options.maxHeight ?? INLINE_MAX_HEIGHT;
  const reservedHeader = Math.max(0, options.reservedHeaderHeight ?? 0);
  const frameMaxHeight =
    surface === 'inline' ? Math.max(120, maxHeight - reservedHeader) : Number.POSITIVE_INFINITY;

  const frameId = `agy-frame-${++frameSequence}`;
  const hookRegistry = getHookRegistry(parentWin);

  let destroyed = false;

  const iframe = doc.createElement('iframe');
  iframe.className = 'agy-viz-iframe';
  iframe.setAttribute('data-agy-frame-id', frameId);
  iframe.setAttribute('title', options.title?.trim() || 'AGY Visualize Widget');
  iframe.style.width = '100%';
  iframe.style.border = '0';
  iframe.style.display = 'block';
  iframe.style.background = 'transparent';

  if (surface === 'canvas') {
    iframe.style.flex = '1 1 auto';
    iframe.style.height = '100%';
    iframe.style.minHeight = '240px';
  } else {
    iframe.style.height = `${Math.min(200, frameMaxHeight)}px`;
  }

  const runThemeUpdate = () => {
    if (destroyed) return;
    const fWin = iframe.contentWindow;
    const fDoc = iframe.contentDocument;
    if (fWin && fDoc) {
      options.hooks?.onThemeUpdate?.(fDoc, fWin);
    }
  };

  hookRegistry[frameId] = (frameWin: Window, frameDoc: Document) => {
    if (destroyed) return;
    options.hooks?.onThemeUpdate?.(frameDoc, frameWin);
    options.hooks?.onBeforeUserScripts?.(frameWin, frameDoc);
  };

  const onMessage = (event: MessageEvent) => {
    if (destroyed) return;
    const data = event.data as
      | {
          type?: string;
          frameId?: string;
          error?: WidgetFrameError;
          height?: number;
        }
      | null
      | undefined;
    if (!data || data.frameId !== frameId) {
      return;
    }

    // 兼容真实浏览器（event.source === iframe.contentWindow）与 happy-dom（event.source === parentWin / iframe.contentWindow.parent）
    const expectedParentWin = iframe.contentWindow?.parent;
    if (
      event.source != null &&
      event.source !== iframe.contentWindow &&
      event.source !== parentWin &&
      event.source !== expectedParentWin
    ) {
      return;
    }

    if (data.type === 'agy-viz:frame-error' && data.error) {
      options.onError?.({
        kind: data.error.kind ?? 'runtime',
        message: data.error.message || '未知运行时错误',
        stack: data.error.stack,
        lineno: data.error.lineno,
        colno: data.error.colno,
      });
      return;
    }

    if (data.type === 'agy-viz:frame-resize' && typeof data.height === 'number' && data.height > 0) {
      const naturalHeight = Math.ceil(data.height);
      const overflowed = surface === 'inline' && naturalHeight > frameMaxHeight;
      const clampedHeight =
        surface === 'inline' ? Math.min(naturalHeight, frameMaxHeight) : naturalHeight;

      if (surface === 'inline') {
        iframe.style.height = `${clampedHeight}px`;
      }
      options.onHeightChange?.(clampedHeight, {
        naturalHeight,
        clampedHeight,
        overflowed,
      });
    }
  };

  const onLoad = () => {
    runThemeUpdate();
  };

  parentWin.addEventListener('message', onMessage);
  iframe.addEventListener('load', onLoad);

  const normalizedHtml = normalizeWidgetHtml(options.html, { frameId });

  try {
    iframe.srcdoc = normalizedHtml;
    container.appendChild(iframe);
  } catch (err) {
    options.onError?.({
      kind: 'mount',
      message: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
    });
  }

  const handle: MountedWidgetFrame = {
    frameId,
    iframe,
    updateTheme: runThemeUpdate,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      delete hookRegistry[frameId];
      parentWin.removeEventListener('message', onMessage);
      iframe.removeEventListener('load', onLoad);
      try {
        iframe.srcdoc = '';
      } catch {
        // 忽略卸载过程中的清理异常
      }
      iframe.remove();
    },
  };

  activeFramesByContainer.set(container, handle);
  return handle;
}
