import { App, type McpUiHostContext } from '@modelcontextprotocol/ext-apps';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { INLINE_MAX_HEIGHT, type WidgetChunk, type WidgetSurface } from '../server/types.js';
import { attachBridgeToFrame, createAgyVizBridge, type AgyVizBridge } from './bridge.js';
import { createViewerChrome, type ViewerChrome } from './chrome.js';
import { mountWidgetFrame, type MountedWidgetFrame } from './sandbox-frame.js';
import { createThemeController, type ThemeController } from './theme.js';

interface ToolHandlePayload {
  widgetId?: string;
  title?: string;
  surface?: WidgetSurface;
  byteLength?: number;
  description?: string;
  maxHeight?: number;
  hasInitialState?: boolean;
  isDefaultView?: boolean;
}

interface ToolInputArgs {
  widgetId?: unknown;
  title?: unknown;
  html?: unknown;
  filePath?: unknown;
  description?: unknown;
  initialState?: unknown;
  maxHeight?: unknown;
}

export interface CreateViewerAppOptions {
  root?: HTMLElement;
  transport?: Transport;
  autoResize?: boolean;
}

export interface ViewerController {
  app: App;
  chrome: ViewerChrome;
  themeController: ThemeController;
  getCurrentFrame(): MountedWidgetFrame | null;
  destroy(): Promise<void>;
}

function getOrCreateShellRoot(providedRoot?: HTMLElement): HTMLElement {
  if (providedRoot) return providedRoot;
  const existing = document.getElementById('app-shell');
  if (existing) return existing;
  const created = document.createElement('div');
  created.id = 'app-shell';
  document.body.appendChild(created);
  return created;
}

function extractTextFromContent(content: unknown): string | null {
  if (!Array.isArray(content)) return null;
  const texts: string[] = [];
  for (const item of content) {
    if (
      item &&
      typeof item === 'object' &&
      (item as { type?: string }).type === 'text' &&
      typeof (item as { text?: unknown }).text === 'string'
    ) {
      texts.push((item as { text: string }).text);
    }
  }
  return texts.length > 0 ? texts.join('\n') : null;
}

/**
 * 创建并启动 AGY Visualize Viewer 实例：
 * - 串联 SEP-1865 App 生命周期与主题同步
 * - 支持 tool-input 直传内联源码秒开，以及通过 app_get_widget 自动分块拉取拼接
 * - 驱动 chrome.ts（固定外边框 + 紧凑顶栏）与 sandbox-frame.ts（同源 srcdoc 隔离挂载）
 */
export async function createViewerApp(
  options: CreateViewerAppOptions = {},
): Promise<ViewerController> {
  const root = getOrCreateShellRoot(options.root);
  const chrome = createViewerChrome(root, {
    title: 'AGY Visualize',
    surface: 'inline',
  });
  chrome.setStatus('正在连接宿主…');

  const themeController = createThemeController();

  const app = new App(
    {
      name: 'agy-visualize-viewer',
      version: '0.1.0',
    },
    {},
    {
      autoResize: options.autoResize ?? true,
    },
  );

  let connected = false;
  let currentSurface: WidgetSurface = 'inline';
  let currentWidgetId = 'pending';
  let currentTitle = 'AGY Visualize';
  let currentDescription: string | undefined;
  let currentMaxHeight = INLINE_MAX_HEIGHT;
  let currentInitialState: unknown;
  let currentFrame: MountedWidgetFrame | null = null;
  let currentBridge: AgyVizBridge | null = null;
  let renderedFromCurrentToolInput = false;
  let pendingInputMount = false;
  let renderEpoch = 0;

  const unsubscribeTheme = themeController.subscribe(() => {
    currentFrame?.updateTheme();
  });

  const renderDefaultCanvas = (): void => {
    renderEpoch += 1;
    currentFrame?.destroy();
    currentFrame = null;
    chrome.clearError();
    chrome.setSurface('canvas');
    chrome.setTitle(currentTitle || 'Visualize 画布');
    chrome.setStatus('就绪');

    const ctx = app.getHostContext();
    const theme = ctx?.theme ?? themeController.getState().theme;
    const doc = chrome.frameHost.ownerDocument ?? document;
    chrome.frameHost.innerHTML = '';

    const card = doc.createElement('div');
    card.className = 'agy-viz-default-canvas';
    const p1 = doc.createElement('p');
    p1.textContent = `侧栏画布已就绪（当前主题：${theme}）。`;
    const p2 = doc.createElement('p');
    p2.textContent =
      '可在对话中调用 open_sidepane_canvas 或点击内联组件顶栏「在侧栏打开」将可视化内容展示在此处。';
    card.appendChild(p1);
    card.appendChild(p2);
    chrome.frameHost.appendChild(card);
  };

  const loadPersistedWidgetState = async (
    widgetId: string,
    fallback: unknown,
  ): Promise<unknown> => {
    if (!connected || !widgetId || widgetId === 'pending') {
      return fallback;
    }
    if (!app.getHostCapabilities()?.serverTools) {
      return fallback;
    }
    try {
      const res = await app.callServerTool({
        name: 'app_load_state',
        arguments: { widgetId },
      });
      if (res.isError) {
        return fallback;
      }
      const payload = (res.structuredContent ?? {}) as { found?: boolean; state?: unknown };
      if (payload.found === true) {
        return payload.state ?? null;
      }
    } catch {
      // 状态读取失败时安全回退至本次传入的 initialState
    }
    return fallback;
  };

  const mountSource = (html: string, resolvedInitialState: unknown = currentInitialState): void => {
    chrome.clearError();
    chrome.setStatus(null);
    chrome.setTitle(currentTitle);
    chrome.setSurface(currentSurface);
    chrome.setDescription(currentDescription);

    const bridge = createAgyVizBridge({
      app,
      widgetId: currentWidgetId,
      surface: currentSurface,
      initialState: resolvedInitialState,
      themeController,
    });
    currentBridge = bridge;

    currentFrame = mountWidgetFrame({
      container: chrome.frameHost,
      html,
      surface: currentSurface,
      maxHeight: currentMaxHeight,
      reservedHeaderHeight: chrome.getTopbarHeight(),
      title: currentTitle,
      hooks: {
        onThemeUpdate: (frameDoc) => {
          themeController.applyToDocument(frameDoc);
        },
        onBeforeUserScripts: (frameWin) => {
          attachBridgeToFrame(frameWin, bridge);
        },
      },
      onError: (err) => {
        chrome.showError(err);
      },
      onHeightChange: (clampedHeight) => {
        if (connected && currentSurface === 'inline') {
          const totalHeight = clampedHeight + chrome.getTopbarHeight();
          void app.sendSizeChanged({ height: totalHeight }).catch(() => {
            // 宿主未就绪或不支持时静默忽略
          });
        }
      },
    });
  };

  const fetchAndRenderWidget = async (widgetId: string, epoch: number): Promise<void> => {
    chrome.setStatus('正在加载内容…');
    try {
      const chunks: string[] = [];
      let chunkIndex = 0;

      while (true) {
        if (epoch !== renderEpoch) return;
        const result = await app.callServerTool({
          name: 'app_get_widget',
          arguments: { widgetId, chunkIndex },
        });
        if (epoch !== renderEpoch) return;

        if (result.isError) {
          throw new Error(
            extractTextFromContent(result.content) ?? `读取 Widget 失败（widgetId=${widgetId}）`,
          );
        }

        const payload = (result.structuredContent ?? {}) as Partial<WidgetChunk>;
        if (typeof payload.chunk !== 'string') {
          throw new Error(`app_get_widget 返回格式无效（widgetId=${widgetId}）`);
        }

        if (chunkIndex === 0) {
          if (typeof payload.title === 'string' && payload.title.trim()) {
            currentTitle = payload.title.trim();
          }
          if (typeof payload.description === 'string') {
            currentDescription = payload.description;
          }
          if (typeof payload.maxHeight === 'number') {
            currentMaxHeight = payload.maxHeight;
          }
        }

        chunks.push(payload.chunk);
        if (!payload.hasMore) {
          break;
        }
        chunkIndex += 1;
      }

      if (epoch !== renderEpoch) return;
      const resolvedState = await loadPersistedWidgetState(widgetId, currentInitialState);
      if (epoch !== renderEpoch) return;
      currentInitialState = resolvedState;
      mountSource(chunks.join(''), resolvedState);
    } catch (err) {
      if (epoch !== renderEpoch) return;
      chrome.setStatus('加载失败');
      chrome.showError({
        kind: 'mount',
        message: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack : undefined,
      });
    }
  };

  // 必须在 app.connect() 之前注册全部生命周期处理器
  app.ontoolinput = (params) => {
    const args = (params.arguments ?? {}) as ToolInputArgs;
    renderEpoch += 1;
    const epoch = renderEpoch;
    renderedFromCurrentToolInput = false;
    pendingInputMount = false;
    chrome.clearError();

    if (typeof args.widgetId === 'string' && args.widgetId.trim()) {
      currentWidgetId = args.widgetId.trim();
    } else {
      currentWidgetId = 'pending';
    }

    if (typeof args.title === 'string' && args.title.trim()) {
      currentTitle = args.title.trim();
      chrome.setTitle(currentTitle);
    }

    currentDescription =
      typeof args.description === 'string' && args.description.trim()
        ? args.description.trim()
        : undefined;
    chrome.setDescription(currentDescription);

    if (typeof args.maxHeight === 'number' && Number.isFinite(args.maxHeight)) {
      currentMaxHeight = args.maxHeight;
    } else {
      currentMaxHeight = INLINE_MAX_HEIGHT;
    }

    currentInitialState =
      args.initialState && typeof args.initialState === 'object' && !Array.isArray(args.initialState)
        ? (args.initialState as Record<string, unknown>)
        : undefined;

    if (typeof args.html === 'string' && args.html.trim().length > 0 && args.filePath === undefined) {
      renderedFromCurrentToolInput = true;
      const shouldPreloadPersisted =
        currentWidgetId !== 'pending' &&
        currentInitialState === undefined &&
        connected &&
        Boolean(app.getHostCapabilities()?.serverTools);

      if (shouldPreloadPersisted) {
        pendingInputMount = true;
        chrome.setStatus('正在加载状态…');
        const inlineHtml = args.html;
        const targetWidgetId = currentWidgetId;
        void loadPersistedWidgetState(targetWidgetId, currentInitialState).then((resolvedState) => {
          if (epoch !== renderEpoch) return;
          pendingInputMount = false;
          currentInitialState = resolvedState;
          mountSource(inlineHtml, resolvedState);
        });
      } else {
        mountSource(args.html, currentInitialState);
      }
    } else {
      chrome.setStatus('准备加载…');
    }
  };

  app.ontoolresult = (result) => {
    const wasRenderedFromInput = renderedFromCurrentToolInput;
    renderedFromCurrentToolInput = false;

    if (result.isError) {
      chrome.setStatus('执行出错');
      chrome.showError({
        kind: 'mount',
        message: extractTextFromContent(result.content) ?? '工具执行返回错误',
      });
      return;
    }

    const structured = (result.structuredContent ?? {}) as ToolHandlePayload;
    if (typeof structured.widgetId === 'string' && structured.widgetId.trim()) {
      currentWidgetId = structured.widgetId.trim();
    }
    if (typeof structured.title === 'string' && structured.title.trim()) {
      currentTitle = structured.title.trim();
    }
    if (structured.surface === 'inline' || structured.surface === 'canvas') {
      currentSurface = structured.surface;
    }
    if (typeof structured.description === 'string') {
      currentDescription = structured.description;
    }
    if (typeof structured.maxHeight === 'number') {
      currentMaxHeight = structured.maxHeight;
    }

    chrome.setTitle(currentTitle);
    chrome.setSurface(currentSurface);
    chrome.setDescription(currentDescription);
    currentBridge?.updateMeta?.({
      widgetId: currentWidgetId,
      surface: currentSurface,
      ...(wasRenderedFromInput ? {} : { initialState: currentInitialState }),
    });

    if (structured.isDefaultView === true) {
      renderDefaultCanvas();
      return;
    }

    if (wasRenderedFromInput && (currentFrame || pendingInputMount)) {
      if (!pendingInputMount) {
        chrome.setStatus(null);
      }
      return;
    }

    if (typeof structured.widgetId === 'string' && structured.widgetId.trim()) {
      const epoch = ++renderEpoch;
      void fetchAndRenderWidget(structured.widgetId.trim(), epoch);
    } else if (currentSurface === 'canvas') {
      renderDefaultCanvas();
    }
  };

  app.ontoolcancelled = (params) => {
    renderEpoch += 1;
    chrome.setStatus('已取消');
    chrome.showError({
      kind: 'mount',
      message: params.reason ? `工具调用已取消：${params.reason}` : '工具调用已取消',
    });
  };

  app.onhostcontextchanged = (ctx: McpUiHostContext) => {
    themeController.updateFromHostContext(ctx);
  };

  app.onteardown = async () => {
    currentFrame?.destroy();
    currentFrame = null;
    unsubscribeTheme();
    return {};
  };

  try {
    await app.connect(options.transport);
    connected = true;
    chrome.setStatus(null);
    themeController.updateFromHostContext(app.getHostContext());
  } catch (err) {
    chrome.setStatus('宿主连接失败');
    chrome.showError({
      kind: 'mount',
      message: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
    });
  }

  return {
    app,
    chrome,
    themeController,
    getCurrentFrame: () => currentFrame,
    async destroy() {
      renderEpoch += 1;
      unsubscribeTheme();
      currentFrame?.destroy();
      currentFrame = null;
      await app.close().catch(() => undefined);
    },
  };
}

function shouldAutoBootstrap(): boolean {
  if (typeof document === 'undefined') return false;
  const shell = document.getElementById('app-shell');
  return Boolean(shell && shell.getAttribute('data-agy-viz-auto-boot') === 'true');
}

if (shouldAutoBootstrap()) {
  const start = () => {
    void createViewerApp();
  };
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
}
