import crypto from 'node:crypto';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { WidgetStore } from './storage.js';
import type { WidgetHandle, WidgetSummary } from './types.js';

export const DEFAULT_CANVAS_PRESENCE_TTL_MS = 3500;
export const DEFAULT_RECENT_WIDGETS_LIMIT = 20;

export interface CanvasPresenceState {
  activeWidgetId: string | null;
  visible: boolean;
  lastHeartbeatAt: number;
  pendingDockWidgetId: string | null;
}

export interface CanvasStateSnapshot {
  activeWidgetId: string | null;
  visible: boolean;
  pendingDockWidgetId: string | null;
}

export interface CanvasHeartbeatInput {
  activeWidgetId?: string | null;
  visible: boolean;
}

export interface CanvasHeartbeatResult {
  activeWidgetId: string | null;
  visible: boolean;
  pendingDockWidgetId: string | null;
}

export interface CanvasDockResult {
  widgetId: string;
  canvasVisible: boolean;
  dockedImmediately: boolean;
}

export interface CanvasPresenceTrackerOptions {
  ttlMs?: number;
  now?: () => number;
}

/**
 * 内存态侧栏画布在线状态追踪器：
 * 配合 Canvas 端 1Hz rAF 门控心跳，默认 3500ms TTL 判定可见态，
 * 并维护零模型消耗停靠目标队列（pendingDockWidgetId）。
 */
export class CanvasPresenceTracker {
  private activeWidgetId: string | null = null;
  private visible = false;
  private lastHeartbeatAt = 0;
  private hasHeartbeat = false;
  private pendingDockWidgetId: string | null = null;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: CanvasPresenceTrackerOptions = {}) {
    this.ttlMs = options.ttlMs ?? DEFAULT_CANVAS_PRESENCE_TTL_MS;
    this.now = options.now ?? (() => Date.now());
  }

  isVisible(): boolean {
    if (!this.visible || !this.hasHeartbeat) {
      return false;
    }
    return this.now() - this.lastHeartbeatAt <= this.ttlMs;
  }

  getState(): CanvasPresenceState {
    return {
      activeWidgetId: this.activeWidgetId,
      visible: this.isVisible(),
      lastHeartbeatAt: this.lastHeartbeatAt,
      pendingDockWidgetId: this.pendingDockWidgetId,
    };
  }

  getSnapshot(): CanvasStateSnapshot {
    return {
      activeWidgetId: this.activeWidgetId,
      visible: this.isVisible(),
      pendingDockWidgetId: this.pendingDockWidgetId,
    };
  }

  markOpenedInCanvas(widgetId: string | null, clearPending = true): void {
    this.activeWidgetId = widgetId;
    if (clearPending || (widgetId !== null && this.pendingDockWidgetId === widgetId)) {
      this.pendingDockWidgetId = null;
    }
  }

  consumePendingDock(): string | null {
    const target = this.pendingDockWidgetId;
    this.pendingDockWidgetId = null;
    return target;
  }

  dockWidget(widgetId: string): CanvasDockResult {
    const canvasVisible = this.isVisible();
    if (canvasVisible) {
      const alreadyShowing = this.activeWidgetId === widgetId;
      this.activeWidgetId = widgetId;
      this.pendingDockWidgetId = alreadyShowing ? null : widgetId;
    } else {
      this.pendingDockWidgetId = widgetId;
    }
    return {
      widgetId,
      canvasVisible,
      dockedImmediately: canvasVisible,
    };
  }

  recordHeartbeat(input: CanvasHeartbeatInput): CanvasHeartbeatResult {
    const reportedWidgetId = input.activeWidgetId;
    this.lastHeartbeatAt = this.now();
    this.hasHeartbeat = true;
    this.visible = input.visible;

    if (!input.visible) {
      if (reportedWidgetId !== undefined) {
        this.activeWidgetId = reportedWidgetId;
      }
      return {
        activeWidgetId: this.activeWidgetId,
        visible: false,
        pendingDockWidgetId: null,
      };
    }

    if (this.pendingDockWidgetId !== null) {
      const pending = this.pendingDockWidgetId;
      this.pendingDockWidgetId = null;
      if (reportedWidgetId !== pending) {
        this.activeWidgetId = pending;
        return {
          activeWidgetId: this.activeWidgetId,
          visible: this.isVisible(),
          pendingDockWidgetId: pending,
        };
      }
      this.activeWidgetId = pending;
      return {
        activeWidgetId: this.activeWidgetId,
        visible: this.isVisible(),
        pendingDockWidgetId: null,
      };
    }

    if (reportedWidgetId !== undefined) {
      this.activeWidgetId = reportedWidgetId;
    }

    return {
      activeWidgetId: this.activeWidgetId,
      visible: this.isVisible(),
      pendingDockWidgetId: null,
    };
  }
}

export interface RegisterCanvasToolsOptions {
  viewerResourceUri: string;
  resolveWidgetSource: (html?: string, filePath?: string) => Promise<string>;
  presenceTracker: CanvasPresenceTracker;
}

function errorToolResult(message: string) {
  return {
    isError: true as const,
    content: [
      {
        type: 'text' as const,
        text: message,
      },
    ],
  };
}

function sortByLastAccessedDesc(widgets: WidgetSummary[]): WidgetSummary[] {
  return [...widgets].sort((a, b) => {
    const ta = Date.parse(a.lastAccessedAt);
    const tb = Date.parse(b.lastAccessedAt);
    if (Number.isNaN(ta) || Number.isNaN(tb)) {
      return 0;
    }
    return tb - ta;
  });
}

async function listRecentWidgets(store: WidgetStore, limit = DEFAULT_RECENT_WIDGETS_LIMIT): Promise<WidgetSummary[]> {
  const all = await store.listWidgets();
  return sortByLastAccessedDesc(all).slice(0, limit);
}

/**
 * 注册侧栏画布公开入口工具（open_sidepane_canvas）以及 4 个 app-only 侧栏同步私有工具。
 */
export function registerCanvasTools(
  server: McpServer,
  store: WidgetStore,
  options: RegisterCanvasToolsOptions,
): void {
  const { viewerResourceUri, resolveWidgetSource, presenceTracker } = options;

  registerAppTool(
    server,
    'open_sidepane_canvas',
    {
      title: '打开侧栏画布',
      description:
        '在侧栏全高画布表面（aux_pane）展示交互式可视化 Widget；无参调用时优先打开已预设的停靠目标或最近渲染的 Widget（空存储返回默认欢迎态），传入 widgetId 可展开已有 Widget，传入 html 或 filePath 则保存并刷新画布。',
      inputSchema: {
        widgetId: z.string().optional().describe('要加载的已有 Widget ID（可选）'),
        title: z.string().optional().describe('画布标题（可选）'),
        html: z.string().optional().describe('待渲染的 HTML/SVG 源码（可选，与 filePath 二选一）'),
        filePath: z
          .string()
          .optional()
          .describe('本地 .html / .htm / .svg 文件绝对路径（可选，与 html 二选一，≤ 5 MiB）'),
        description: z.string().optional().describe('Widget 简短说明（可选）'),
        initialState: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('初始交互状态 JSON 对象（可选，≤ 256 KiB）'),
      },
      _meta: {
        ui: {
          resourceUri: viewerResourceUri,
          visibility: ['model', 'app'],
        },
        'com.google.antigravity/ui': {
          entrypoints: [{ type: 'aux_pane', title: 'Visualize' }],
        },
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    async ({ widgetId, title, html, filePath, description, initialState }) => {
      try {
        const hasNewSource = html !== undefined || filePath !== undefined;
        const normalizedTitle = title?.trim() ? title.trim() : undefined;

        if (hasNewSource) {
          const resolvedHtml = await resolveWidgetSource(html, filePath);
          const resolvedTitle = normalizedTitle || 'Visualize 画布';
          const saved = await store.saveWidget({
            widgetId,
            title: resolvedTitle,
            surface: 'canvas',
            html: resolvedHtml,
            description: description?.trim() ? description.trim() : undefined,
            initialState,
          });
          presenceTracker.markOpenedInCanvas(saved.widgetId, true);
          const recentWidgets = await listRecentWidgets(store);
          const handleResult = {
            ...saved,
            isDefaultView: false,
            recentWidgets,
          };

          return {
            content: [
              {
                type: 'text',
                text: `已在侧栏画布渲染「${saved.title}」（widgetId=${saved.widgetId}，${saved.byteLength} bytes）。`,
              },
            ],
            structuredContent: handleResult as unknown as Record<string, unknown>,
          };
        }

        if (widgetId !== undefined) {
          const loaded = await store.getWidgetHandle(widgetId, 'canvas', normalizedTitle);
          if (!loaded) {
            return errorToolResult(`未找到指定 Widget：${widgetId}`);
          }
          if (initialState !== undefined) {
            await store.saveState(widgetId, initialState);
            loaded.hasInitialState = true;
          }
          presenceTracker.markOpenedInCanvas(loaded.widgetId, true);
          const recentWidgets = await listRecentWidgets(store);
          const handleResult = {
            ...loaded,
            isDefaultView: false,
            recentWidgets,
          };

          return {
            content: [
              {
                type: 'text',
                text: `已在侧栏画布打开「${loaded.title}」（widgetId=${loaded.widgetId}，${loaded.byteLength} bytes）。`,
              },
            ],
            structuredContent: handleResult as unknown as Record<string, unknown>,
          };
        }

        // 空参 {}：优先消费 pendingDockWidgetId（零模型消耗手动预设路径）
        const pendingDockId = presenceTracker.consumePendingDock();
        if (pendingDockId) {
          const docked = await store.getWidgetHandle(pendingDockId, 'canvas', normalizedTitle);
          if (docked) {
            presenceTracker.markOpenedInCanvas(docked.widgetId, true);
            const recentWidgets = await listRecentWidgets(store);
            const handleResult = {
              ...docked,
              isDefaultView: false,
              recentWidgets,
            };
            return {
              content: [
                {
                  type: 'text',
                  text: `已在侧栏画布打开预设 Widget「${docked.title}」（widgetId=${docked.widgetId}，${docked.byteLength} bytes）。`,
                },
              ],
              structuredContent: handleResult as unknown as Record<string, unknown>,
            };
          }
        }

        // 否则打开存储中最近访问的一条 Widget
        const recentWidgets = await listRecentWidgets(store);
        const latestSummary = recentWidgets[0];
        if (latestSummary) {
          const latestHandle = await store.getWidgetHandle(
            latestSummary.widgetId,
            'canvas',
            normalizedTitle,
          );
          if (latestHandle) {
            presenceTracker.markOpenedInCanvas(latestHandle.widgetId, true);
            const refreshedRecent = await listRecentWidgets(store);
            const handleResult = {
              ...latestHandle,
              isDefaultView: false,
              recentWidgets: refreshedRecent,
            };
            return {
              content: [
                {
                  type: 'text',
                  text: `已在侧栏画布打开最近 Widget「${latestHandle.title}」（widgetId=${latestHandle.widgetId}，${latestHandle.byteLength} bytes）。`,
                },
              ],
              structuredContent: handleResult as unknown as Record<string, unknown>,
            };
          }
        }

        // 存储为空：返回默认欢迎态句柄
        presenceTracker.markOpenedInCanvas(null, true);
        const defaultHandle: WidgetHandle & { recentWidgets: WidgetSummary[] } = {
          widgetId: crypto.randomUUID(),
          title: normalizedTitle || 'Visualize 画布',
          surface: 'canvas',
          byteLength: 0,
          truncated: false,
          hasInitialState: false,
          isDefaultView: true,
          recentWidgets: [],
        };

        return {
          content: [
            {
              type: 'text',
              text: `已打开侧栏画布默认视图「${defaultHandle.title}」（widgetId=${defaultHandle.widgetId}）。`,
            },
          ],
          structuredContent: defaultHandle as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  registerAppTool(
    server,
    'app_list_widgets',
    {
      title: '列出历史 Widget 摘要',
      description: '仅限 Viewer 内部调用：按最近访问时间倒序返回历史 Widget 轻量摘要及当前侧栏画布状态。',
      inputSchema: {
        limit: z.number().int().min(1).max(100).optional().describe('最多返回条数（默认 20，上限 100）'),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    async ({ limit }) => {
      try {
        const all = sortByLastAccessedDesc(await store.listWidgets());
        const resolvedLimit = limit ?? DEFAULT_RECENT_WIDGETS_LIMIT;
        const widgets = all.slice(0, resolvedLimit);
        const canvasState = presenceTracker.getSnapshot();
        return {
          content: [
            {
              type: 'text',
              text: `已返回 ${widgets.length}/${all.length} 条历史 Widget 摘要。`,
            },
          ],
          structuredContent: {
            widgets,
            total: all.length,
            canvasState,
          } as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  registerAppTool(
    server,
    'app_canvas_presence',
    {
      title: '上报侧栏画布在线状态',
      description:
        '仅限 Viewer 内部调用：由 Canvas 端 1Hz rAF 门控心跳上报可见状态与当前 Widget，并拉取待切换的停靠目标。',
      inputSchema: {
        activeWidgetId: z.string().nullable().optional().describe('侧栏当前展示的 Widget ID（可选）'),
        visible: z.boolean().describe('侧栏画布当前是否处于可见且未折叠状态'),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ activeWidgetId, visible }) => {
      try {
        const result = presenceTracker.recordHeartbeat({ activeWidgetId, visible });
        return {
          content: [
            {
              type: 'text',
              text: `侧栏状态已同步（visible=${String(result.visible)}，activeWidgetId=${result.activeWidgetId ?? 'null'}）。`,
            },
          ],
          structuredContent: result as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  registerAppTool(
    server,
    'app_get_canvas_state',
    {
      title: '查询侧栏画布状态',
      description: '仅限 Viewer 内部调用：读取当前侧栏画布是否可见、活跃 Widget ID 与待停靠目标。',
      inputSchema: {},
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const snapshot = presenceTracker.getSnapshot();
      return {
        content: [
          {
            type: 'text',
            text: `侧栏状态：visible=${String(snapshot.visible)}，activeWidgetId=${snapshot.activeWidgetId ?? 'null'}。`,
          },
        ],
        structuredContent: snapshot as unknown as Record<string, unknown>,
      };
    },
  );

  registerAppTool(
    server,
    'app_dock_to_canvas',
    {
      title: '预设或秒切 Widget 到侧栏画布',
      description:
        '仅限 Viewer 内部调用：校验目标 Widget 存在后登记停靠目标；若侧栏当前在线可见则立即切换，否则保留供手动或 AI 打开时消费。',
      inputSchema: {
        widgetId: z.string().min(1).describe('目标 Widget ID'),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ widgetId }) => {
      try {
        const existing = await store.getWidgetHandle(widgetId);
        if (!existing) {
          return errorToolResult(`未找到目标 Widget：${widgetId}（无法停靠到侧栏）。`);
        }
        const dockResult = presenceTracker.dockWidget(existing.widgetId);
        return {
          content: [
            {
              type: 'text',
              text: dockResult.dockedImmediately
                ? `已立即将「${existing.title}」切换至侧栏画布（widgetId=${existing.widgetId}）。`
                : `已预设停靠目标「${existing.title}」（widgetId=${existing.widgetId}），等待侧栏打开时加载。`,
            },
          ],
          structuredContent: dockResult as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );
}
