export interface CanvasStatePayload {
  activeWidgetId: string | null;
  visible: boolean;
  pendingDockWidgetId: string | null;
}

export interface CanvasDockPayload {
  widgetId: string;
  canvasVisible: boolean;
  dockedImmediately: boolean;
}

export interface ToolCallResponse {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content?: unknown;
}

export type CallServerToolFn = (params: {
  name: string;
  arguments: Record<string, unknown>;
}) => Promise<ToolCallResponse>;

export type SendHostMessageFn = (text: string) => Promise<{ ok: boolean; error?: string }>;

type TimerHandle = ReturnType<typeof setTimeout> | number;

export interface CanvasHeartbeatWindowLike {
  innerWidth: number;
  requestAnimationFrame(cb: FrameRequestCallback): number;
  cancelAnimationFrame(id: number): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
  setInterval(handler: () => void, timeout?: number): TimerHandle;
  clearInterval(id?: TimerHandle): void;
  setTimeout(handler: () => void, timeout?: number): TimerHandle;
  clearTimeout(id?: TimerHandle): void;
}

export interface CanvasHeartbeatDocLike {
  hidden: boolean;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
}

export interface CanvasHeartbeatOptions {
  callServerTool: CallServerToolFn;
  getActiveWidgetId: () => string | null;
  onDockRequest: (widgetId: string) => void | Promise<void>;
  intervalMs?: number;
  rafTimeoutMs?: number;
  minWidthPx?: number;
  win?: CanvasHeartbeatWindowLike;
  doc?: CanvasHeartbeatDocLike;
}

export interface CanvasHeartbeatController {
  start(): void;
  stop(options?: { sendOffline?: boolean }): void;
  probeNow(): void;
  isRunning(): boolean;
}

export const DEFAULT_HEARTBEAT_INTERVAL_MS = 1000;
export const DEFAULT_HEARTBEAT_RAF_TIMEOUT_MS = 400;
export const DEFAULT_HEARTBEAT_MIN_WIDTH_PX = 50;
export const DEFAULT_INLINE_POLL_INTERVAL_MS = 1500;
export const DEFAULT_DOCK_GRACE_PERIOD_MS = 15_000;

/**
 * Canvas 端 1Hz rAF 门控心跳控制器：
 * - 每 1000ms 调度 1 次 requestAnimationFrame，在 400ms 窗口内观察 rAF 是否实际触发；
 * - 结合 window.innerWidth > 50 && !document.hidden 综合判定 visible；
 * - 一旦 rAF 未触发（例如 AGY 折叠侧栏冻结 rAF），立即上报 visible: false；
 * - 监听 pagehide 与 visibilitychange 立即上报 visible: false；
 * - 当 app_canvas_presence 带回 pendingDockWidgetId 时，立即触发 onDockRequest 无缝切换。
 */
export function createCanvasHeartbeatController(
  options: CanvasHeartbeatOptions,
): CanvasHeartbeatController {
  const intervalMs = options.intervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const rafTimeoutMs = options.rafTimeoutMs ?? DEFAULT_HEARTBEAT_RAF_TIMEOUT_MS;
  const minWidthPx = options.minWidthPx ?? DEFAULT_HEARTBEAT_MIN_WIDTH_PX;
  const win = options.win ?? window;
  const doc = options.doc ?? document;

  let running = false;
  let intervalId: TimerHandle | null = null;
  let pendingRafId: number | null = null;
  let pendingRafTimerId: TimerHandle | null = null;

  const clearPendingProbe = (): void => {
    if (pendingRafId !== null) {
      try {
        win.cancelAnimationFrame(pendingRafId);
      } catch {
        // 忽略取消 rAF 异常
      }
      pendingRafId = null;
    }
    if (pendingRafTimerId !== null) {
      win.clearTimeout(pendingRafTimerId as never);
      pendingRafTimerId = null;
    }
  };

  const isWindowBasicallyVisible = (): boolean => {
    const width = typeof win.innerWidth === 'number' ? win.innerWidth : 0;
    return width > minWidthPx && !doc.hidden;
  };

  const reportPresence = async (visible: boolean): Promise<void> => {
    try {
      const response = await options.callServerTool({
        name: 'app_canvas_presence',
        arguments: {
          activeWidgetId: options.getActiveWidgetId(),
          visible,
        },
      });
      if (response.isError) return;
      const payload = (response.structuredContent ?? {}) as Partial<CanvasStatePayload>;
      if (
        visible &&
        typeof payload.pendingDockWidgetId === 'string' &&
        payload.pendingDockWidgetId.trim().length > 0
      ) {
        const targetWidgetId = payload.pendingDockWidgetId.trim();
        await Promise.resolve(options.onDockRequest(targetWidgetId));
      }
    } catch {
      // 宿主断开或卸载过程中的心跳失败静默忽略
    }
  };

  const runProbe = (): void => {
    if (!running) return;
    clearPendingProbe();

    if (!isWindowBasicallyVisible()) {
      void reportPresence(false);
      return;
    }

    if (typeof win.requestAnimationFrame !== 'function') {
      void reportPresence(true);
      return;
    }

    let settled = false;
    pendingRafId = win.requestAnimationFrame(() => {
      if (settled || !running) return;
      settled = true;
      pendingRafId = null;
      if (pendingRafTimerId !== null) {
        win.clearTimeout(pendingRafTimerId as never);
        pendingRafTimerId = null;
      }
      void reportPresence(isWindowBasicallyVisible());
    });

    pendingRafTimerId = win.setTimeout(() => {
      if (settled || !running) return;
      settled = true;
      pendingRafTimerId = null;
      if (pendingRafId !== null) {
        try {
          win.cancelAnimationFrame(pendingRafId);
        } catch {
          // 忽略
        }
        pendingRafId = null;
      }
      void reportPresence(false);
    }, rafTimeoutMs);
  };

  const onPageHide = (): void => {
    clearPendingProbe();
    void reportPresence(false);
  };

  const onVisibilityChange = (): void => {
    if (!running) return;
    if (doc.hidden) {
      clearPendingProbe();
      void reportPresence(false);
    } else {
      runProbe();
    }
  };

  return {
    start() {
      if (running) return;
      running = true;
      win.addEventListener('pagehide', onPageHide);
      doc.addEventListener('visibilitychange', onVisibilityChange);
      runProbe();
      intervalId = win.setInterval(runProbe, intervalMs);
    },

    stop(stopOptions) {
      if (!running) return;
      running = false;
      clearPendingProbe();
      if (intervalId !== null) {
        win.clearInterval(intervalId as never);
        intervalId = null;
      }
      win.removeEventListener('pagehide', onPageHide);
      doc.removeEventListener('visibilitychange', onVisibilityChange);
      if (stopOptions?.sendOffline !== false) {
        void reportPresence(false);
      }
    },

    probeNow() {
      if (!running) return;
      runProbe();
    },

    isRunning() {
      return running;
    },
  };
}

export interface DockConfirmCallbacks {
  onConfirmSend: () => void;
  onPresetOnly: () => void;
  onCancel: () => void;
}

export interface InlineDockControllerOptions {
  callServerTool: CallServerToolFn;
  sendHostMessage: SendHostMessageFn;
  getWidgetMeta: () => { widgetId: string | null; title: string };
  showConfirmDialog: (callbacks: DockConfirmCallbacks) => void;
  hideConfirmDialog: () => void;
  onDockedChange: (docked: boolean, reason?: string) => void;
  onNotice: (message: string) => void;
  pollIntervalMs?: number;
  gracePeriodMs?: number;
  now?: () => number;
  doc?: Pick<Document, 'hidden'>;
}

export interface InlineDockController {
  requestOpenInCanvas(): Promise<void>;
  restoreInline(reason?: string): void;
  isDocked(): boolean;
  destroy(): void;
}

/**
 * Inline 端侧栏停靠与自动恢复控制器：
 * - 侧栏已可见：零模型消耗直接调用 app_dock_to_canvas 秒切并收起；
 * - 侧栏未打开/折叠：严禁静默发消息，弹出自绘三选项确认浮层（确认发送 / 仅预设目标零消耗 / 取消）；
 * - 仅在收起态且 !document.hidden 时每 1500ms 轮询 app_get_canvas_state，常态展开零轮询；
 * - 一旦检测到侧栏折叠、关闭或切换至其他 Widget，立即自动恢复完整内联显示。
 */
export function createInlineDockController(
  options: InlineDockControllerOptions,
): InlineDockController {
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_INLINE_POLL_INTERVAL_MS;
  const gracePeriodMs = options.gracePeriodMs ?? DEFAULT_DOCK_GRACE_PERIOD_MS;
  const now = options.now ?? (() => Date.now());
  const doc = options.doc ?? document;

  let docked = false;
  let dockedWidgetId: string | null = null;
  let sawCanvasVisible = false;
  let graceDeadline = 0;
  let pollTimerId: ReturnType<typeof setInterval> | null = null;
  let pollInFlight = false;
  let destroyed = false;

  const stopPolling = (): void => {
    if (pollTimerId !== null) {
      clearInterval(pollTimerId);
      pollTimerId = null;
    }
    pollInFlight = false;
  };

  const restoreInline = (reason?: string): void => {
    stopPolling();
    options.hideConfirmDialog();
    if (!docked) return;
    docked = false;
    dockedWidgetId = null;
    sawCanvasVisible = false;
    graceDeadline = 0;
    options.onDockedChange(false, reason);
    if (reason) {
      options.onNotice(reason);
    }
  };

  const pollCanvasState = async (): Promise<void> => {
    if (destroyed || !docked || !dockedWidgetId) {
      stopPolling();
      return;
    }
    if (doc.hidden || pollInFlight) {
      return;
    }

    pollInFlight = true;
    const expectedWidgetId = dockedWidgetId;
    try {
      const res = await options.callServerTool({
        name: 'app_get_canvas_state',
        arguments: {},
      });
      if (destroyed || !docked || dockedWidgetId !== expectedWidgetId || res.isError) {
        return;
      }

      const state = (res.structuredContent ?? {}) as Partial<CanvasStatePayload>;
      const isVisible = Boolean(state.visible);
      const activeWidgetId =
        typeof state.activeWidgetId === 'string' ? state.activeWidgetId : null;
      const pendingDockWidgetId =
        typeof state.pendingDockWidgetId === 'string' ? state.pendingDockWidgetId : null;

      if (sawCanvasVisible) {
        if (!isVisible || activeWidgetId !== expectedWidgetId) {
          restoreInline();
        }
        return;
      }

      // 宽限期：等待 AI 响应打开侧栏并建立首次心跳
      if (isVisible) {
        if (activeWidgetId === expectedWidgetId || pendingDockWidgetId === expectedWidgetId) {
          sawCanvasVisible = true;
          return;
        }
        // 侧栏已经打开了其他 Widget，立即恢复本内联卡片
        restoreInline();
        return;
      }

      if (now() > graceDeadline) {
        restoreInline('侧栏未在预期时间内打开，已恢复内联显示');
      }
    } catch {
      // 单次查询失败不强行打断，留待下次轮询或宽限期兜底
    } finally {
      pollInFlight = false;
    }
  };

  const enterDockedState = (widgetId: string, alreadyVisible: boolean): void => {
    stopPolling();
    docked = true;
    dockedWidgetId = widgetId;
    sawCanvasVisible = alreadyVisible;
    graceDeadline = alreadyVisible ? 0 : now() + gracePeriodMs;
    options.onDockedChange(true);
    pollTimerId = setInterval(() => {
      void pollCanvasState();
    }, pollIntervalMs);
  };

  const dockOnServer = async (widgetId: string): Promise<CanvasDockPayload | null> => {
    const res = await options.callServerTool({
      name: 'app_dock_to_canvas',
      arguments: { widgetId },
    });
    if (res.isError) {
      return null;
    }
    return (res.structuredContent ?? null) as CanvasDockPayload | null;
  };

  const requestOpenInCanvas = async (): Promise<void> => {
    if (destroyed) return;
    const { widgetId, title } = options.getWidgetMeta();
    if (!widgetId || widgetId === 'pending') {
      options.onNotice('Widget 尚未保存完成，请稍后再试');
      return;
    }

    let canvasVisible = false;
    try {
      const stateRes = await options.callServerTool({
        name: 'app_get_canvas_state',
        arguments: {},
      });
      if (!stateRes.isError) {
        const state = (stateRes.structuredContent ?? {}) as Partial<CanvasStatePayload>;
        canvasVisible = Boolean(state.visible);
      }
    } catch {
      canvasVisible = false;
    }

    if (destroyed) return;

    // 路径 A：侧栏已在线可见 -> 零模型消耗直接停靠秒切并收起
    if (canvasVisible) {
      const dockedRes = await dockOnServer(widgetId);
      if (destroyed) return;
      if (!dockedRes) {
        options.onNotice('侧栏停靠失败，请稍后重试');
        return;
      }
      if (dockedRes.dockedImmediately) {
        enterDockedState(widgetId, true);
        return;
      }
    }

    // 路径 B：侧栏未打开或已折叠 -> 严禁静默发消息，必弹自绘确认浮层
    options.showConfirmDialog({
      onConfirmSend: () => {
        options.hideConfirmDialog();
        void (async () => {
          const dockedRes = await dockOnServer(widgetId);
          if (destroyed) return;
          if (!dockedRes) {
            options.onNotice('预设停靠目标失败，请重试');
            return;
          }

          // 若用户确认期间侧栏恰好已手动打开，直接零消耗完成切换
          if (dockedRes.dockedImmediately) {
            enterDockedState(widgetId, true);
            return;
          }

          const prompt = `请在侧栏画布中打开「${title}」（请调用 open_sidepane_canvas 工具，参数：{"widgetId":"${widgetId}"}）。`;
          const sendRes = await options.sendHostMessage(prompt);
          if (destroyed) return;
          if (!sendRes.ok) {
            options.onNotice('未能自动发送打开消息，已预设目标，点右侧「插件 → Visualize」即可零消耗打开');
            return;
          }

          enterDockedState(widgetId, false);
        })();
      },

      onPresetOnly: () => {
        options.hideConfirmDialog();
        void (async () => {
          const dockedRes = await dockOnServer(widgetId);
          if (destroyed) return;
          if (!dockedRes) {
            options.onNotice('预设停靠目标失败，请重试');
            return;
          }
          if (dockedRes.dockedImmediately) {
            enterDockedState(widgetId, true);
            return;
          }
          options.onNotice('已预设，点右侧「插件 → Visualize」即可零消耗打开');
        })();
      },

      onCancel: () => {
        options.hideConfirmDialog();
      },
    });
  };

  return {
    requestOpenInCanvas,
    restoreInline,
    isDocked() {
      return docked;
    },
    destroy() {
      destroyed = true;
      stopPolling();
      options.hideConfirmDialog();
      docked = false;
      dockedWidgetId = null;
    },
  };
}
