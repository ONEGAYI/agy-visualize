import {
  McpUiOpenLinkResultSchema,
  type App,
  type McpUiHostCapabilities,
  type McpUiTheme,
} from '@modelcontextprotocol/ext-apps';
import { MAX_WIDGET_STATE_BYTES, type WidgetSurface } from '../server/types.js';
import type { ThemeController } from './theme.js';

export interface AgyVizCapabilities {
  sendPrompt: boolean;
  attachContext: boolean;
  saveState: boolean;
  loadState: boolean;
  openLink: boolean;
  openFile: boolean;
}

export interface SendPromptOptions {
  target?: 'current' | 'new';
}

export interface BridgeActionResult {
  ok: boolean;
  unsupported?: boolean;
  reason?: string;
}

export interface SaveStateActionResult extends BridgeActionResult {
  widgetId?: string;
  stateByteLength?: number;
  updatedAt?: string;
}

export interface LoadStateActionResult extends BridgeActionResult {
  widgetId?: string;
  found: boolean;
  state: unknown | null;
  stateByteLength: number;
}

export interface OpenLinkActionResult extends BridgeActionResult {
  url?: string;
}

export interface OpenFileActionResult extends BridgeActionResult {
  uri?: string;
}

export interface AgyVizBridgeContext {
  app: App;
  widgetId: string;
  surface: WidgetSurface;
  initialState?: unknown;
  themeController: ThemeController;
}

export interface AgyVizBridgeMetaPatch {
  widgetId?: string;
  surface?: WidgetSurface;
  initialState?: unknown;
}

export interface AgyVizBridge {
  readonly widgetId: string;
  readonly surface: WidgetSurface;
  readonly initialState: unknown;
  readonly capabilities: AgyVizCapabilities;
  sendPrompt(text: string, opts?: SendPromptOptions): Promise<BridgeActionResult>;
  attachContext(text: string): Promise<BridgeActionResult>;
  saveState(data: unknown): Promise<SaveStateActionResult>;
  loadState(): Promise<LoadStateActionResult>;
  openLink(url: string): Promise<OpenLinkActionResult>;
  openFile(filePath: string): Promise<OpenFileActionResult>;
  getTheme(): McpUiTheme;
  onThemeChange(cb: (theme: McpUiTheme) => void): () => void;
}

export interface AgyVizBridgeController {
  readonly bridge: AgyVizBridge;
  updateMeta(next: AgyVizBridgeMetaPatch): void;
  dispose(): void;
}

const TOGGLE_AUX_PANE_METHOD = 'com.google.antigravity/toggle-aux-pane';
const MESSAGE_META_KEY = 'com.google.antigravity/message';
const WINDOWS_ABS_PATH_PATTERN = /^([a-zA-Z]):[\\/](.*)$/;

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isMethodNotFoundError(err: unknown): boolean {
  if (err && typeof err === 'object') {
    const code = (err as { code?: unknown }).code;
    if (code === -32601) {
      return true;
    }
  }
  const msg = formatError(err);
  return msg.includes('-32601') || /method not found/i.test(msg);
}

function extractToolErrorText(content: unknown): string | null {
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const item of content) {
    if (
      item &&
      typeof item === 'object' &&
      (item as { type?: unknown }).type === 'text' &&
      typeof (item as { text?: unknown }).text === 'string'
    ) {
      parts.push((item as { text: string }).text);
    }
  }
  return parts.length > 0 ? parts.join('\n') : null;
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length;
}

/**
 * 严格校验外部链接仅允许 http: 或 https: 协议，拒绝 javascript:/file:/data: 等危险协议。
 */
export function validateHttpUrl(rawUrl: string): string {
  if (typeof rawUrl !== 'string') {
    throw new Error('链接地址必须为字符串。');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new Error('链接地址为空或包含非法控制字符。');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`非法链接地址：${trimmed}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`仅允许打开 http: 或 https: 协议链接（已拒绝 ${parsed.protocol}）。`);
  }
  return trimmed;
}

function normalizePathSegments(rawRest: string): string[] {
  const parts = rawRest.split(/[\\/]+/);
  const resolved: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      resolved.pop();
      continue;
    }
    resolved.push(seg);
  }
  return resolved;
}

/**
 * 校验本地绝对路径（支持 Windows `C:\...`/`D:/...` 与 POSIX `/...`，拒绝相对路径与空字节）
 * 并转换为带 percent-encoding 的标准 `file:///` URI。
 */
export function localFilePathToFileUri(filePath: string): string {
  if (typeof filePath !== 'string') {
    throw new Error('文件路径必须为字符串。');
  }
  if (filePath.includes('\0')) {
    throw new Error('文件路径包含非法空字节。');
  }
  const trimmed = filePath.trim();
  if (!trimmed) {
    throw new Error('文件路径不能为空。');
  }

  const winMatch = WINDOWS_ABS_PATH_PATTERN.exec(trimmed);
  if (winMatch) {
    const drive = winMatch[1]!.toUpperCase();
    const rest = winMatch[2] ?? '';
    const encodedSegments = normalizePathSegments(rest).map((seg) => encodeURIComponent(seg));
    return `file:///${drive}:/${encodedSegments.join('/')}`;
  }

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    const encodedSegments = normalizePathSegments(trimmed.slice(1)).map((seg) =>
      encodeURIComponent(seg),
    );
    return `file:///${encodedSegments.join('/')}`;
  }

  throw new Error(
    `openFile 仅接受本地绝对路径（如 C:\\path\\file.ts 或 /path/file.ts），已拒绝：${trimmed}`,
  );
}

/**
 * 基于宿主实时 hostCapabilities 计算规范化布尔能力对象。
 */
export function computeBridgeCapabilities(
  hostCaps: McpUiHostCapabilities | undefined,
  openFileUnsupported = false,
): AgyVizCapabilities {
  const experimentalToggle = hostCaps?.experimental?.[TOGGLE_AUX_PANE_METHOD];
  let openFile = false;
  if (hostCaps && !openFileUnsupported) {
    openFile = experimentalToggle !== undefined ? Boolean(experimentalToggle) : true;
  }

  return {
    sendPrompt: Boolean(hostCaps?.message),
    attachContext: Boolean(hostCaps?.updateModelContext),
    saveState: Boolean(hostCaps?.serverTools),
    loadState: Boolean(hostCaps?.serverTools),
    openLink: Boolean(hostCaps?.openLinks),
    openFile,
  };
}

/**
 * 创建完整受控的 `window.agyViz` Bridge 及其内部生命周期控制器：
 * - 暴露给用户脚本的 `bridge` 仅含公开受控 API，绝不暴露 `updateMeta` / `dispose` 等内部控制方法
 * - 追踪所有通过 `onThemeChange` 注册的订阅并在 `dispose()` 时彻底退订，杜绝旧帧监听泄漏
 * - 按宿主实时 `app.getHostCapabilities()` 门控各项交互能力，缺失能力或宿主返回 `-32601`/`isError: true` 时安全降级
 * - 严格零 `eval` / `new Function`
 */
export function createAgyVizBridge(ctx: AgyVizBridgeContext): AgyVizBridgeController {
  let widgetId = ctx.widgetId;
  let surface = ctx.surface;
  let initialState: unknown = ctx.initialState;
  let openFileUnsupported = false;
  let disposed = false;
  const themeUnsubscribers = new Set<() => void>();

  const getCapabilities = (): AgyVizCapabilities =>
    computeBridgeCapabilities(ctx.app.getHostCapabilities(), openFileUnsupported);

  const bridge: AgyVizBridge = {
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
      return getCapabilities();
    },

    async sendPrompt(text: string, opts?: SendPromptOptions): Promise<BridgeActionResult> {
      if (typeof text !== 'string' || text.trim().length === 0) {
        return { ok: false, reason: '提示词内容不能为空。' };
      }
      if (!ctx.app.getHostCapabilities()?.message) {
        return {
          ok: false,
          unsupported: true,
          reason: '当前宿主或视图不支持向对话发送消息（缺少 message 能力）。',
        };
      }

      const params: Record<string, unknown> = {
        role: 'user',
        content: [{ type: 'text', text }],
      };
      if (opts?.target === 'new') {
        params._meta = {
          [MESSAGE_META_KEY]: { target: 'new' },
        };
      }

      try {
        const result = await ctx.app.sendMessage(
          params as unknown as Parameters<App['sendMessage']>[0],
        );
        if (result?.isError) {
          return { ok: false, reason: '宿主拒绝发送该消息。' };
        }
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          ...(isMethodNotFoundError(err) ? { unsupported: true } : {}),
          reason: formatError(err),
        };
      }
    },

    async attachContext(text: string): Promise<BridgeActionResult> {
      if (typeof text !== 'string') {
        return { ok: false, reason: '上下文内容必须为字符串。' };
      }
      if (!ctx.app.getHostCapabilities()?.updateModelContext) {
        return {
          ok: false,
          unsupported: true,
          reason: '当前宿主不支持更新模型上下文（缺少 updateModelContext 能力）。',
        };
      }

      const params =
        text.length === 0
          ? { content: [] }
          : { content: [{ type: 'text' as const, text }] };

      try {
        await ctx.app.updateModelContext(params);
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          ...(isMethodNotFoundError(err) ? { unsupported: true } : {}),
          reason: formatError(err),
        };
      }
    },

    async saveState(data: unknown): Promise<SaveStateActionResult> {
      if (!ctx.app.getHostCapabilities()?.serverTools) {
        return {
          ok: false,
          unsupported: true,
          reason: '当前宿主不支持调用服务端工具（缺少 serverTools 能力）。',
        };
      }
      if (!widgetId || widgetId === 'pending') {
        return {
          ok: false,
          reason: 'Widget 尚未获得持久化 widgetId，暂时无法保存状态。',
        };
      }

      let serialized: string;
      try {
        const json = JSON.stringify(data, null, 2);
        if (json === undefined) {
          return { ok: false, reason: '状态数据无法序列化为有效 JSON。' };
        }
        serialized = `${json}\n`;
      } catch (err) {
        return { ok: false, reason: `状态数据 JSON 序列化失败：${formatError(err)}` };
      }

      const byteLength = utf8ByteLength(serialized);
      if (byteLength > MAX_WIDGET_STATE_BYTES) {
        return {
          ok: false,
          reason: `Widget State 体积超出 256 KiB 上限（当前 ${byteLength} bytes，上限 ${MAX_WIDGET_STATE_BYTES} bytes）。`,
        };
      }

      try {
        const res = await ctx.app.callServerTool({
          name: 'app_save_state',
          arguments: { widgetId, state: data },
        });
        if (res.isError) {
          return {
            ok: false,
            reason: extractToolErrorText(res.content) ?? '保存 Widget 状态失败。',
          };
        }

        const structured = (res.structuredContent ?? {}) as {
          widgetId?: string;
          stateByteLength?: number;
          updatedAt?: string;
        };
        initialState = JSON.parse(serialized) as unknown;

        return {
          ok: true,
          widgetId: structured.widgetId ?? widgetId,
          stateByteLength: structured.stateByteLength ?? byteLength,
          updatedAt: structured.updatedAt,
        };
      } catch (err) {
        return {
          ok: false,
          ...(isMethodNotFoundError(err) ? { unsupported: true } : {}),
          reason: formatError(err),
        };
      }
    },

    async loadState(): Promise<LoadStateActionResult> {
      if (!ctx.app.getHostCapabilities()?.serverTools) {
        return {
          ok: false,
          unsupported: true,
          found: false,
          state: null,
          stateByteLength: 0,
          reason: '当前宿主不支持调用服务端工具（缺少 serverTools 能力）。',
        };
      }
      if (!widgetId || widgetId === 'pending') {
        return {
          ok: false,
          found: false,
          state: null,
          stateByteLength: 0,
          reason: 'Widget 尚未获得持久化 widgetId，暂时无法读取状态。',
        };
      }

      try {
        const res = await ctx.app.callServerTool({
          name: 'app_load_state',
          arguments: { widgetId },
        });
        if (res.isError) {
          return {
            ok: false,
            found: false,
            state: null,
            stateByteLength: 0,
            reason: extractToolErrorText(res.content) ?? '读取 Widget 状态失败。',
          };
        }

        const structured = (res.structuredContent ?? {}) as {
          widgetId?: string;
          found?: boolean;
          state?: unknown;
          stateByteLength?: number;
        };
        const found = Boolean(structured.found);
        const state = found ? (structured.state ?? null) : null;
        if (found) {
          initialState = state;
        }

        return {
          ok: true,
          widgetId: structured.widgetId ?? widgetId,
          found,
          state,
          stateByteLength:
            typeof structured.stateByteLength === 'number' ? structured.stateByteLength : 0,
        };
      } catch (err) {
        return {
          ok: false,
          ...(isMethodNotFoundError(err) ? { unsupported: true } : {}),
          found: false,
          state: null,
          stateByteLength: 0,
          reason: formatError(err),
        };
      }
    },

    async openLink(url: string): Promise<OpenLinkActionResult> {
      let safeUrl: string;
      try {
        safeUrl = validateHttpUrl(url);
      } catch (err) {
        return { ok: false, reason: formatError(err) };
      }

      if (!ctx.app.getHostCapabilities()?.openLinks) {
        return {
          ok: false,
          unsupported: true,
          url: safeUrl,
          reason: '当前宿主不支持打开外部链接（缺少 openLinks 能力）。',
        };
      }

      try {
        const res = await ctx.app.openLink({ url: safeUrl });
        if (res?.isError) {
          return { ok: false, url: safeUrl, reason: '宿主拒绝打开该链接。' };
        }
        return { ok: true, url: safeUrl };
      } catch (err) {
        return {
          ok: false,
          ...(isMethodNotFoundError(err) ? { unsupported: true } : {}),
          url: safeUrl,
          reason: formatError(err),
        };
      }
    },

    async openFile(filePath: string): Promise<OpenFileActionResult> {
      let uri: string;
      try {
        uri = localFilePathToFileUri(filePath);
      } catch (err) {
        return { ok: false, reason: formatError(err) };
      }

      if (!getCapabilities().openFile) {
        return {
          ok: false,
          unsupported: true,
          uri,
          reason: '当前宿主不支持在侧栏打开本地文件视图。',
        };
      }

      try {
        const res = await ctx.app.request(
          {
            method: TOGGLE_AUX_PANE_METHOD,
            params: {
              tabType: 'fileView',
              uri,
            },
          } as unknown as Parameters<App['request']>[0],
          McpUiOpenLinkResultSchema,
        );
        if (res?.isError) {
          return { ok: false, uri, reason: '宿主未能打开目标本地文件视图。' };
        }
        return { ok: true, uri };
      } catch (err) {
        if (isMethodNotFoundError(err)) {
          openFileUnsupported = true;
          return {
            ok: false,
            unsupported: true,
            uri,
            reason: `当前宿主不支持 ${TOGGLE_AUX_PANE_METHOD} 扩展方法。`,
          };
        }
        return {
          ok: false,
          uri,
          reason: formatError(err),
        };
      }
    },

    getTheme(): McpUiTheme {
      return ctx.themeController.getState().theme;
    },

    onThemeChange(cb: (theme: McpUiTheme) => void): () => void {
      if (disposed) {
        return () => undefined;
      }
      let lastTheme = ctx.themeController.getState().theme;
      const rawUnsubscribe = ctx.themeController.subscribe((state) => {
        if (disposed) return;
        if (state.theme !== lastTheme) {
          lastTheme = state.theme;
          cb(state.theme);
        }
      });
      const unsubscribe = (): void => {
        themeUnsubscribers.delete(unsubscribe);
        rawUnsubscribe();
      };
      themeUnsubscribers.add(unsubscribe);
      return unsubscribe;
    },
  };

  return {
    bridge,
    updateMeta(next: AgyVizBridgeMetaPatch): void {
      if (next.widgetId !== undefined) widgetId = next.widgetId;
      if (next.surface !== undefined) surface = next.surface;
      if (next.initialState !== undefined) initialState = next.initialState;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const unsubscribe of Array.from(themeUnsubscribers)) {
        unsubscribe();
      }
      themeUnsubscribers.clear();
    },
  };
}

/**
 * 仅将 `window.agyViz` 注入到同源 srcdoc iframe 的 window 上，绝不注入 `window.openai` 等第三方命名空间。
 */
export function attachBridgeToFrame(frameWindow: Window, bridge: AgyVizBridge): void {
  (frameWindow as unknown as { agyViz?: AgyVizBridge }).agyViz = bridge;
}
