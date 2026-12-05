import { attachOfflineLibsToFrame, prewarmOfflineLibs } from './offline-libs.js';
import { App, type McpUiHostContext } from '@modelcontextprotocol/ext-apps';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import {
  INLINE_MAX_HEIGHT,
  type WidgetChunk,
  type WidgetSummary,
  type WidgetSurface,
} from '../server/types.js';
import {
  attachBridgeToFrame,
  createAgyVizBridge,
  type AgyVizBridgeController,
} from './bridge.js';
import {
  createCanvasHeartbeatController,
  createInlineDockController,
  type CallServerToolFn,
} from './canvas-sync.js';
import { createViewerChrome, type ViewerChrome } from './chrome.js';
import { copyTextToClipboard, exportWidgetHtml } from './export-html.js';
import { createThemeController, type ThemeController } from './theme.js';
import { mountWidgetFrame, type MountedWidgetFrame } from './widget-frame.js';

interface ToolHandleResult {
  widgetId?: string;
  title?: string;
  surface?: WidgetSurface;
  byteLength?: number;
  truncated?: boolean;
  description?: string;
  maxHeight?: number;
  hasInitialState?: boolean;
  isDefaultView?: boolean;
  recentWidgets?: WidgetSummary[];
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

export interface ViewerCanvasSyncOptions {
  heartbeatIntervalMs?: number;
  heartbeatRafTimeoutMs?: number;
  pollIntervalMs?: number;
  gracePeriodMs?: number;
}

export interface CreateViewerAppOptions {
  root?: HTMLElement;
  transport?: Transport;
  autoResize?: boolean;
  canvasSyncOptions?: ViewerCanvasSyncOptions;
}

export interface ViewerController {
  app: App;
  chrome: ViewerChrome;
  themeController: ThemeController;
  getCurrentFrame(): MountedWidgetFrame | null;
  destroy(): Promise<void>;
}

const CONFIRM_MODAL_MIN_HEIGHT = 260;

function getOrCreateViewerRoot(providedRoot?: HTMLElement): HTMLElement {
  if (providedRoot) return providedRoot;
  const existing = document.getElementById('agy-viewer-root');
  if (existing) return existing;
  const created = document.createElement('div');
  created.id = 'agy-viewer-root';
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
 * - 驱动 chrome.ts（固定外边框 + 紧凑顶栏）与 widget-frame.ts（同源 srcdoc 隔离挂载）
 */
export async function createViewerApp(
  options: CreateViewerAppOptions = {},
): Promise<ViewerController> {
  const root = getOrCreateViewerRoot(options.root);
  const chrome = createViewerChrome(root, {
    title: 'AGY Visualize',
    surface: 'inline',
  });
  chrome.setStatus('正在连接宿主…');

  const themeController = createThemeController();
  void prewarmOfflineLibs();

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
  let currentRawHtml: string | null = null;
  let lastInlineHeight = 240;
  let confirmDialogOpen = false;
  let isDefaultCanvasView = false;
  let mountedSurface: WidgetSurface | null = null;
  let mountedWidgetId: string | null = null;
  let lastInputHtml: string | null = null;
  let plannedInputSurface: WidgetSurface | null = null;
  let plannedInputWidgetId: string | null = null;
  let currentFrame: MountedWidgetFrame | null = null;
  let currentBridgeController: AgyVizBridgeController | null = null;
  let renderedFromCurrentToolInput = false;
  let pendingInputMount = false;
  let renderEpoch = 0;

  const disposeCurrentFrameAndBridge = (): void => {
    currentBridgeController?.dispose();
    currentBridgeController = null;
    currentFrame?.destroy();
    currentFrame = null;
    mountedSurface = null;
    mountedWidgetId = null;
  };

  const callServerTool: CallServerToolFn = async (params) => {
    const res = await app.callServerTool(params);
    return {
      isError: res.isError,
      structuredContent: res.structuredContent as Record<string, unknown> | undefined,
      content: res.content,
    };
  };

  const refreshHistoryList = async (): Promise<void> => {
    if (!connected || currentSurface !== 'canvas') return;
    try {
      const res = await callServerTool({
        name: 'app_list_widgets',
        arguments: { limit: 20 },
      });
      if (res.isError) return;
      const listResult = (res.structuredContent ?? {}) as { widgets?: WidgetSummary[] };
      if (Array.isArray(listResult.widgets)) {
        chrome.setHistoryList(
          listResult.widgets,
          currentWidgetId !== 'pending' ? currentWidgetId : null,
        );
      }
    } catch {
      // 忽略拉取历史列表失败
    }
  };

  const canvasHeartbeat = createCanvasHeartbeatController({
    callServerTool,
    getActiveWidgetId: () =>
      currentSurface === 'canvas' && currentWidgetId !== 'pending' && !isDefaultCanvasView
        ? currentWidgetId
        : null,
    onDockRequest: async (targetWidgetId) => {
      if (currentSurface !== 'canvas' || targetWidgetId === currentWidgetId) return;
      currentWidgetId = targetWidgetId;
      currentInitialState = undefined;
      currentDescription = undefined;
      isDefaultCanvasView = false;
      const epoch = ++renderEpoch;
      await fetchAndRenderWidget(targetWidgetId, epoch);
      void refreshHistoryList();
      canvasHeartbeat.probeNow();
    },
    intervalMs: options.canvasSyncOptions?.heartbeatIntervalMs,
    rafTimeoutMs: options.canvasSyncOptions?.heartbeatRafTimeoutMs,
  });

  const inlineDockController = createInlineDockController({
    callServerTool,
    sendHostMessage: async (text) => {
      try {
        const res = await app.sendMessage({
          role: 'user',
          content: [{ type: 'text', text }],
        });
        if (res?.isError) {
          return { ok: false, error: '宿主拒绝发送消息' };
        }
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
    getWidgetMeta: () => ({
      widgetId: currentWidgetId !== 'pending' ? currentWidgetId : null,
      title: currentTitle,
    }),
    showConfirmDialog: (callbacks) => {
      confirmDialogOpen = true;
      chrome.showDockConfirmDialog(callbacks);
      if (connected && currentSurface === 'inline' && !inlineDockController.isDocked()) {
        const targetHeight = Math.max(lastInlineHeight, CONFIRM_MODAL_MIN_HEIGHT);
        void app.sendSizeChanged({ height: targetHeight }).catch(() => undefined);
      }
    },
    hideConfirmDialog: () => {
      const wasOpen = confirmDialogOpen;
      confirmDialogOpen = false;
      chrome.hideDockConfirmDialog();
      if (wasOpen && connected && currentSurface === 'inline' && !inlineDockController.isDocked()) {
        void app.sendSizeChanged({ height: lastInlineHeight }).catch(() => undefined);
      }
    },
    onDockedChange: (docked) => {
      if (docked) {
        confirmDialogOpen = false;
      }
      chrome.setDockedState(docked, currentTitle);
      if (connected && currentSurface === 'inline') {
        const nextHeight = docked ? 48 : lastInlineHeight;
        void app.sendSizeChanged({ height: nextHeight }).catch(() => undefined);
      }
    },
    onNotice: (message) => chrome.showNotice(message),
    pollIntervalMs: options.canvasSyncOptions?.pollIntervalMs,
    gracePeriodMs: options.canvasSyncOptions?.gracePeriodMs,
  });

  const syncSurfaceRuntime = (): void => {
    if (currentSurface === 'canvas') {
      inlineDockController.restoreInline();
      if (connected) {
        canvasHeartbeat.start();
      }
    } else {
      canvasHeartbeat.stop({ sendOffline: false });
    }
  };

  chrome.setActionHandlers({
    onOpenInCanvas: () => inlineDockController.requestOpenInCanvas(),
    onRestoreInline: () => inlineDockController.restoreInline(),
    onCopySource: async () => {
      if (!currentRawHtml) return false;
      return copyTextToClipboard(currentRawHtml);
    },
    onExportHtml: async () => {
      if (!currentRawHtml) return;
      const result = await exportWidgetHtml({
        title: currentTitle,
        rawHtml: currentRawHtml,
        theme: themeController.getState(),
      });
      chrome.showNotice(result.feedback);
    },
    onSelectHistoryWidget: async (widgetId) => {
      if (!widgetId || widgetId === currentWidgetId) return;
      currentSurface = 'canvas';
      currentWidgetId = widgetId;
      currentInitialState = undefined;
      currentDescription = undefined;
      isDefaultCanvasView = false;
      const epoch = ++renderEpoch;
      await fetchAndRenderWidget(widgetId, epoch);
      void refreshHistoryList();
      canvasHeartbeat.probeNow();
    },
    onRefreshHistory: () => refreshHistoryList(),
  });

  const unsubscribeTheme = themeController.subscribe(() => {
    currentFrame?.updateTheme();
  });

  const renderDefaultCanvas = (): void => {
    renderEpoch += 1;
    disposeCurrentFrameAndBridge();
    isDefaultCanvasView = true;
    currentRawHtml = null;
    chrome.clearError();
    chrome.setSurface('canvas');
    chrome.setTitle(currentTitle || 'Visualize 画布');
    chrome.setSourceCode(null);
    chrome.setStatus('就绪');
    syncSurfaceRuntime();
    void refreshHistoryList();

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
      const stateResult = (res.structuredContent ?? {}) as { found?: boolean; state?: unknown };
      if (stateResult.found === true) {
        return stateResult.state ?? null;
      }
    } catch {
      // 状态读取失败时安全回退至本次传入的 initialState
    }
    return fallback;
  };

  const mountSource = (html: string, resolvedInitialState: unknown = currentInitialState): void => {
    disposeCurrentFrameAndBridge();
    isDefaultCanvasView = false;
    currentRawHtml = html;
    mountedSurface = currentSurface;
    mountedWidgetId = currentWidgetId;
    chrome.clearError();
    chrome.setStatus(null);
    chrome.setTitle(currentTitle);
    chrome.setSurface(currentSurface);
    chrome.setDescription(currentDescription);
    chrome.setSourceCode(html);
    chrome.setOverflowHint(false);
    syncSurfaceRuntime();

    const bridgeController = createAgyVizBridge({
      app,
      widgetId: currentWidgetId,
      surface: currentSurface,
      initialState: resolvedInitialState,
      themeController,
    });
    currentBridgeController = bridgeController;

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
        onBeforeUserScripts: (frameWin, frameDoc) => {
          attachBridgeToFrame(frameWin, bridgeController.bridge);
          attachOfflineLibsToFrame(frameWin, frameDoc, themeController.getState());
        },
      },
      onError: (err) => {
        chrome.showError(err);
      },
      onHeightChange: (clampedHeight, info) => {
        if (currentSurface === 'inline') {
          chrome.setOverflowHint(info.overflowed || info.naturalHeight > INLINE_MAX_HEIGHT);
          const totalHeight = clampedHeight + chrome.getTopbarHeight();
          lastInlineHeight = totalHeight;
          if (connected && !inlineDockController.isDocked()) {
            const notifiedHeight = confirmDialogOpen
              ? Math.max(totalHeight, CONFIRM_MODAL_MIN_HEIGHT)
              : totalHeight;
            void app.sendSizeChanged({ height: notifiedHeight }).catch(() => {
              // 宿主未就绪或不支持时静默忽略
            });
          }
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

        const chunkResult = (result.structuredContent ?? {}) as Partial<WidgetChunk>;
        if (typeof chunkResult.chunk !== 'string') {
          throw new Error(`app_get_widget 返回格式无效（widgetId=${widgetId}）`);
        }

        if (chunkIndex === 0) {
          if (typeof chunkResult.title === 'string' && chunkResult.title.trim()) {
            currentTitle = chunkResult.title.trim();
          }
          currentDescription =
            typeof chunkResult.description === 'string' ? chunkResult.description : undefined;
          if (typeof chunkResult.maxHeight === 'number') {
            currentMaxHeight = chunkResult.maxHeight;
          }
        }

        chunks.push(chunkResult.chunk);
        if (!chunkResult.hasMore) {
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
    lastInputHtml = null;
    plannedInputSurface = null;
    plannedInputWidgetId = null;
    isDefaultCanvasView = false;
    inlineDockController.restoreInline();
    chrome.clearError();
    chrome.setOverflowHint(false);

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
      lastInputHtml = args.html;
      plannedInputSurface = currentSurface;
      plannedInputWidgetId = currentWidgetId;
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

    const structured = (result.structuredContent ?? {}) as ToolHandleResult;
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
    } else if (!wasRenderedFromInput) {
      currentDescription = undefined;
    }
    if (typeof structured.maxHeight === 'number') {
      currentMaxHeight = structured.maxHeight;
    }
    isDefaultCanvasView = structured.isDefaultView === true;

    chrome.setTitle(currentTitle);
    chrome.setSurface(currentSurface);
    chrome.setDescription(currentDescription);
    if (Array.isArray(structured.recentWidgets)) {
      chrome.setHistoryList(
        structured.recentWidgets,
        currentWidgetId !== 'pending' ? currentWidgetId : null,
      );
    }
    syncSurfaceRuntime();
    currentBridgeController?.updateMeta({
      widgetId: currentWidgetId,
      surface: currentSurface,
      ...(wasRenderedFromInput ? {} : { initialState: currentInitialState }),
    });

    if (structured.isDefaultView === true) {
      renderDefaultCanvas();
      return;
    }

    if (wasRenderedFromInput && (currentFrame || pendingInputMount)) {
      const effectiveSurface = pendingInputMount ? plannedInputSurface : mountedSurface;
      const effectiveWidgetId = pendingInputMount ? plannedInputWidgetId : mountedWidgetId;
      const authorityChanged =
        effectiveSurface !== currentSurface || effectiveWidgetId !== currentWidgetId;

      if (!authorityChanged) {
        if (!pendingInputMount) {
          chrome.setStatus(null);
        }
        if (currentSurface === 'canvas') {
          void refreshHistoryList();
          canvasHeartbeat.probeNow();
        }
        return;
      }

      // 权威 surface 或 widgetId 发生变化（如 inline -> canvas 或 pending -> 真实 ID），必须按权威信息重挂
      const epoch = ++renderEpoch;
      pendingInputMount = false;
      const htmlToRemount = lastInputHtml ?? currentRawHtml;
      if (htmlToRemount !== null) {
        const needsPersistedState =
          currentInitialState === undefined &&
          structured.hasInitialState === true &&
          currentWidgetId !== 'pending' &&
          connected &&
          Boolean(app.getHostCapabilities()?.serverTools);

        if (needsPersistedState) {
          const targetWidgetId = currentWidgetId;
          chrome.setStatus('正在加载状态…');
          void loadPersistedWidgetState(targetWidgetId, undefined).then((resolvedState) => {
            if (epoch !== renderEpoch) return;
            currentInitialState = resolvedState;
            mountSource(htmlToRemount, resolvedState);
            if (currentSurface === 'canvas') {
              void refreshHistoryList();
              canvasHeartbeat.probeNow();
            }
          });
        } else {
          mountSource(htmlToRemount, currentInitialState);
          if (currentSurface === 'canvas') {
            void refreshHistoryList();
            canvasHeartbeat.probeNow();
          }
        }
        return;
      }
    }

    if (typeof structured.widgetId === 'string' && structured.widgetId.trim()) {
      const epoch = ++renderEpoch;
      void fetchAndRenderWidget(structured.widgetId.trim(), epoch).then(() => {
        if (currentSurface === 'canvas') {
          void refreshHistoryList();
          canvasHeartbeat.probeNow();
        }
      });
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
    canvasHeartbeat.stop();
    inlineDockController.destroy();
    chrome.dispose();
    disposeCurrentFrameAndBridge();
    unsubscribeTheme();
    return {};
  };

  try {
    await app.connect(options.transport);
    connected = true;
    chrome.setStatus(null);
    themeController.updateFromHostContext(app.getHostContext());
    syncSurfaceRuntime();
    void refreshHistoryList();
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
      canvasHeartbeat.stop();
      inlineDockController.destroy();
      chrome.dispose();
      unsubscribeTheme();
      disposeCurrentFrameAndBridge();
      await app.close().catch(() => undefined);
    },
  };
}

function shouldAutoBootstrap(): boolean {
  if (typeof document === 'undefined') return false;
  const viewerRoot = document.getElementById('agy-viewer-root');
  return Boolean(viewerRoot && viewerRoot.getAttribute('data-agy-viz-auto-boot') === 'true');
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
