import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from '@modelcontextprotocol/ext-apps/server';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { readSafeWidgetFile } from './file-reader.js';
import { registerStateTools } from './state-tools.js';
import { WidgetStore } from './storage.js';
import {
  INLINE_MAX_HEIGHT,
  INLINE_MIN_HEIGHT,
  type WidgetHandle,
} from './types.js';

export const VIEWER_RESOURCE_URI = 'ui://agy-visualize/viewer.html';
export const VIEWER_RESOURCE_MIME_TYPE = RESOURCE_MIME_TYPE;
export const RESOURCE_CSP_DOMAINS = [
  'https://cdn.jsdelivr.net',
  'https://unpkg.com',
  'https://cdnjs.cloudflare.com',
  'https://esm.sh',
] as const;

const VIEWER_RESOURCE_META = {
  ui: {
    prefersBorder: false,
    csp: {
      resourceDomains: [...RESOURCE_CSP_DOMAINS],
    },
  },
};

export interface VisualizeServerOptions {
  dataDir: string;
  viewerHtmlPath?: string;
  maxWidgets?: number;
  maxTotalBytes?: number;
}

function getDefaultViewerHtmlPath(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, 'viewer.html');
}

function resolveViewerHtmlPath(configuredPath?: string): string {
  const envPath = process.env.AGY_VISUALIZE_VIEWER_HTML?.trim();
  if (envPath) {
    return path.resolve(envPath);
  }
  return configuredPath ? path.resolve(configuredPath) : getDefaultViewerHtmlPath();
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

async function resolveWidgetSource(html?: string, filePath?: string): Promise<string> {
  const hasHtml = html !== undefined;
  const hasFilePath = filePath !== undefined;

  if (hasHtml && hasFilePath) {
    throw new Error('参数错误：html 与 filePath 只能二选一传入，不能同时提供。');
  }
  if (!hasHtml && !hasFilePath) {
    throw new Error('参数错误：必须提供 html 或 filePath 之一。');
  }

  if (hasHtml) {
    if (html.trim().length === 0) {
      throw new Error('参数错误：html 内容不能为空。');
    }
    return html;
  }

  const safeFile = await readSafeWidgetFile(filePath!);
  if (safeFile.content.trim().length === 0) {
    throw new Error(`文件内容为空：${safeFile.realPath}`);
  }
  return safeFile.content;
}

export function createVisualizeServer(options: VisualizeServerOptions): McpServer {
  const store = new WidgetStore({
    dataDir: options.dataDir,
    maxWidgets: options.maxWidgets,
    maxTotalBytes: options.maxTotalBytes,
  });
  const configuredViewerPath = options.viewerHtmlPath;

  const server = new McpServer(
    {
      name: 'agy-visualize',
      version: '0.1.0',
    },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
    },
  );

  registerAppResource(
    server,
    'AGY Visualize Viewer',
    VIEWER_RESOURCE_URI,
    {
      description: '单文件 MCP Apps 可视化 Viewer',
      mimeType: VIEWER_RESOURCE_MIME_TYPE,
      _meta: VIEWER_RESOURCE_META,
    },
    async () => {
      const targetPath = resolveViewerHtmlPath(configuredViewerPath);
      const html = await fs.readFile(targetPath, 'utf8');
      return {
        contents: [
          {
            uri: VIEWER_RESOURCE_URI,
            mimeType: VIEWER_RESOURCE_MIME_TYPE,
            text: html,
            _meta: VIEWER_RESOURCE_META,
          },
        ],
      };
    },
  );

  registerAppTool(
    server,
    'render_inline_widget',
    {
      title: '渲染内联 Widget',
      description:
        '在对话流内联表面渲染自定义 HTML/SVG 交互式可视化 Widget（支持直接传入 html 或安全本地 filePath），并返回轻量 Widget Handle。',
      inputSchema: {
        title: z.string().min(1).describe('Widget 标题'),
        html: z.string().optional().describe('待渲染的 HTML/SVG 源码（与 filePath 二选一）'),
        filePath: z
          .string()
          .optional()
          .describe('本地 .html / .htm / .svg 文件绝对路径（与 html 二选一，≤ 5 MiB）'),
        description: z.string().optional().describe('Widget 简短说明（可选）'),
        widgetId: z.string().optional().describe('指定复用或更新的 Widget ID（可选）'),
        initialState: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('初始交互状态 JSON 对象（可选，≤ 256 KiB）'),
        maxHeight: z
          .number()
          .min(INLINE_MIN_HEIGHT)
          .max(INLINE_MAX_HEIGHT)
          .optional()
          .describe('内联卡片最大高度（像素，150–800，默认 800）'),
      },
      _meta: {
        ui: {
          resourceUri: VIEWER_RESOURCE_URI,
          visibility: ['model', 'app'],
        },
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ title, html, filePath, description, widgetId, initialState, maxHeight }) => {
      try {
        const resolvedHtml = await resolveWidgetSource(html, filePath);
        const handle = await store.saveWidget({
          widgetId,
          title: title.trim(),
          surface: 'inline',
          html: resolvedHtml,
          description: description?.trim() ? description.trim() : undefined,
          maxHeight,
          initialState,
        });

        return {
          content: [
            {
              type: 'text',
              text: `已渲染内联 Widget「${handle.title}」（widgetId=${handle.widgetId}，${handle.byteLength} bytes）。`,
            },
          ],
          structuredContent: handle as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  registerAppTool(
    server,
    'open_sidepane_canvas',
    {
      title: '打开侧栏画布',
      description:
        '在侧栏全高画布表面（aux_pane）展示交互式可视化 Widget；无参调用时展示默认视图，传入 widgetId 可加载已有 Widget，传入 html 或 filePath 则保存并刷新画布。',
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
          resourceUri: VIEWER_RESOURCE_URI,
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

        if (hasNewSource) {
          const resolvedHtml = await resolveWidgetSource(html, filePath);
          const resolvedTitle = title?.trim() || 'Visualize 画布';
          const saved = await store.saveWidget({
            widgetId,
            title: resolvedTitle,
            surface: 'canvas',
            html: resolvedHtml,
            description: description?.trim() ? description.trim() : undefined,
            initialState,
          });
          const handle: WidgetHandle = {
            ...saved,
            isDefaultView: false,
          };

          return {
            content: [
              {
                type: 'text',
                text: `已在侧栏画布渲染「${handle.title}」（widgetId=${handle.widgetId}，${handle.byteLength} bytes）。`,
              },
            ],
            structuredContent: handle as unknown as Record<string, unknown>,
          };
        }

        if (widgetId !== undefined) {
          const loaded = await store.getWidgetHandle(
            widgetId,
            'canvas',
            title?.trim() ? title.trim() : undefined,
          );
          if (!loaded) {
            return errorToolResult(`未找到指定 Widget：${widgetId}`);
          }
          if (initialState !== undefined) {
            await store.saveState(widgetId, initialState);
            loaded.hasInitialState = true;
          }
          const handle: WidgetHandle = {
            ...loaded,
            isDefaultView: false,
          };
          return {
            content: [
              {
                type: 'text',
                text: `已在侧栏画布打开「${handle.title}」（widgetId=${handle.widgetId}，${handle.byteLength} bytes）。`,
              },
            ],
            structuredContent: handle as unknown as Record<string, unknown>,
          };
        }

        const resolvedTitle = title?.trim() || 'Visualize 画布';
        const defaultHandle: WidgetHandle = {
          widgetId: crypto.randomUUID(),
          title: resolvedTitle,
          surface: 'canvas',
          byteLength: 0,
          hasInitialState: false,
          isDefaultView: true,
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
    'app_get_widget',
    {
      title: '读取持久化 Widget 源码',
      description:
        '仅限 Viewer 内部调用：按 widgetId 与分块索引读取已落盘的 Widget 源码及元信息（每块最大 512 KiB）。',
      inputSchema: {
        widgetId: z.string().min(1).describe('目标 Widget ID'),
        chunkIndex: z.number().int().min(0).optional().describe('分块索引（从 0 开始，默认 0）'),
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
    async ({ widgetId, chunkIndex }) => {
      try {
        const chunk = await store.getWidgetChunk(widgetId, chunkIndex ?? 0);
        return {
          content: [
            {
              type: 'text',
              text: `已读取 Widget「${chunk.title}」分块 ${chunk.chunkIndex + 1}/${chunk.totalChunks}（${chunk.byteLength} bytes）。`,
            },
          ],
          structuredContent: chunk as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  registerStateTools(server, store);

  return server;
}
