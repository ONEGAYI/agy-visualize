import type { App, McpUiTheme } from '@modelcontextprotocol/ext-apps';
import type { WidgetSurface } from '../server/types.js';
import type { ThemeController } from './theme.js';

export interface AgyVizBridgeContext {
  app: App;
  widgetId: string;
  surface: WidgetSurface;
  initialState?: Record<string, unknown>;
  themeController: ThemeController;
}

export interface AgyVizBridge {
  readonly widgetId: string;
  readonly surface: WidgetSurface;
  readonly initialState: Record<string, unknown> | undefined;
  readonly capabilities: Record<string, unknown>;
  getTheme(): McpUiTheme;
  onThemeChange(cb: (theme: McpUiTheme) => void): () => void;
  updateMeta?(next: { widgetId?: string; surface?: WidgetSurface; initialState?: Record<string, unknown> }): void;
  // T3 将在此补齐完整双向交互方法
  sendPrompt?: (text: string, opts?: Record<string, unknown>) => Promise<unknown>;
  attachContext?: (text: string) => Promise<unknown>;
  saveState?: (data: unknown) => Promise<unknown>;
  loadState?: () => Promise<unknown>;
  openLink?: (url: string) => Promise<unknown>;
  openFile?: (filePath: string) => Promise<unknown>;
}

/**
 * 创建 Bridge 占位实现（T3 将在此模块实现完整的 window.agyViz 能力与能力门控）。
 */
export function createBridgePlaceholder(ctx: AgyVizBridgeContext): AgyVizBridge {
  let widgetId = ctx.widgetId;
  let surface = ctx.surface;
  let initialState = ctx.initialState;

  return {
    get widgetId() {
      return widgetId;
    },
    get surface() {
      return surface;
    },
    get initialState() {
      return initialState;
    },
    get capabilities() {
      return (ctx.app.getHostCapabilities() ?? {}) as Record<string, unknown>;
    },
    getTheme(): McpUiTheme {
      return ctx.themeController.getState().theme;
    },
    onThemeChange(cb: (theme: McpUiTheme) => void): () => void {
      let lastTheme = ctx.themeController.getState().theme;
      return ctx.themeController.subscribe((state) => {
        if (state.theme !== lastTheme) {
          lastTheme = state.theme;
          cb(state.theme);
        }
      });
    },
    updateMeta(next) {
      if (next.widgetId !== undefined) widgetId = next.widgetId;
      if (next.surface !== undefined) surface = next.surface;
      if (next.initialState !== undefined) initialState = next.initialState;
    },
  };
}

/**
 * 将 window.agyViz 注入到同源 srcdoc iframe 的 window 上（绝不注入 window.openai）。
 */
export function attachBridgeToFrame(frameWindow: Window, bridge: AgyVizBridge): void {
  (frameWindow as unknown as { agyViz?: AgyVizBridge }).agyViz = bridge;
}
