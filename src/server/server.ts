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

export const VIEWER_RESOURCE_URI = 'ui://agy-visualize/viewer.html';
export const VIEWER_RESOURCE_MIME_TYPE = RESOURCE_MIME_TYPE;
export const RESOURCE_CSP_DOMAINS = [
  'https://cdn.jsdelivr.net',
  'https://unpkg.com',
  'https://cdnjs.cloudflare.com',
  'https://esm.sh',
] as const;

const SAFE_SURFACE_PATTERN = /^[a-zA-Z0-9_-]{1,32}$/;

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

async function atomicWriteJson(filePath: string, data: unknown): Promise<number> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });

  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  const byteLength = Buffer.byteLength(serialized, 'utf8');
  const tmpFile = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`,
  );

  await fs.writeFile(tmpFile, serialized, 'utf8');
  try {
    await fs.rename(tmpFile, filePath);
  } catch (err) {
    // Windows 下极少数场景覆盖 rename 可能触发 EPERM/EEXIST，清理后重试一次
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EPERM' || code === 'EEXIST') {
      await fs.rm(filePath, { force: true });
      await fs.rename(tmpFile, filePath);
    } else {
      await fs.rm(tmpFile, { force: true });
      throw err;
    }
  }

  return byteLength;
}

export function createVisualizeServer(options: VisualizeServerOptions): McpServer {
  const dataDir = path.resolve(options.dataDir);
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
      description: '单文件 MCP Apps 可视化 Viewer 与 AGY 运行时探针外壳',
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
        '在对话流内联表面渲染自定义 HTML/SVG 交互式可视化 Widget，并返回轻量 Widget Handle。',
      inputSchema: {
        title: z.string().min(1).describe('Widget 标题'),
        html: z.string().describe('待渲染的 HTML/SVG 源码'),
        probe: z.boolean().optional().describe('是否启用 T1 运行时能力探针模式'),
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
    async ({ title, html, probe }) => {
      const widgetId = crypto.randomUUID();
      const byteLength = Buffer.byteLength(html, 'utf8');
      const isProbe = Boolean(probe);

      const handle = {
        widgetId,
        title,
        surface: 'inline' as const,
        byteLength,
        probe: isProbe,
      };

      return {
        content: [
          {
            type: 'text',
            text: `已渲染内联 Widget「${title}」（widgetId=${widgetId}，${byteLength} bytes，probe=${isProbe}）。`,
          },
        ],
        structuredContent: handle,
      };
    },
  );

  registerAppTool(
    server,
    'open_sidepane_canvas',
    {
      title: '打开侧栏画布',
      description:
        '在侧栏全高画布表面（aux_pane）展示交互式可视化 Widget；无参调用时展示默认欢迎画布。',
      inputSchema: {
        title: z.string().optional().describe('画布标题（可选）'),
        html: z.string().optional().describe('待渲染的 HTML/SVG 源码（可选）'),
        probe: z.boolean().optional().describe('是否启用 T1 运行时能力探针模式（可选）'),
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
    async ({ title, html, probe }) => {
      const widgetId = crypto.randomUUID();
      const resolvedTitle = title?.trim() || 'Visualize 画布';
      const byteLength = html ? Buffer.byteLength(html, 'utf8') : 0;
      const isProbe = Boolean(probe);
      const isDefaultView = !html && !isProbe;

      const handle = {
        widgetId,
        title: resolvedTitle,
        surface: 'canvas' as const,
        byteLength,
        probe: isProbe,
        isDefaultView,
      };

      return {
        content: [
          {
            type: 'text',
            text: isDefaultView
              ? `已打开侧栏画布默认视图「${resolvedTitle}」（widgetId=${widgetId}）。`
              : `已在侧栏画布渲染「${resolvedTitle}」（widgetId=${widgetId}，${byteLength} bytes，probe=${isProbe}）。`,
          },
        ],
        structuredContent: handle,
      };
    },
  );

  registerAppTool(
    server,
    'app_report_probe',
    {
      title: '上报运行时探针结果',
      description: '仅限 Viewer 内部调用：将 AGY 运行时探针结果原子落盘到插件数据目录。',
      inputSchema: {
        surface: z.string().min(1).describe('探测所处的 Surface 标识（如 inline / canvas）'),
        report: z.record(z.string(), z.unknown()).describe('运行时探针采集的结构化结果'),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async ({ surface, report }) => {
      if (!SAFE_SURFACE_PATTERN.test(surface)) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `非法 surface 名称：${surface}（仅允许字母、数字、下划线与连字符）`,
            },
          ],
        };
      }

      const recordedAt = new Date().toISOString();
      const filePath = path.join(dataDir, `probe-result-${surface}.json`);
      const payload = {
        surface,
        recordedAt,
        report,
      };

      const byteLength = await atomicWriteJson(filePath, payload);

      return {
        content: [
          {
            type: 'text',
            text: `探针报告已保存：${filePath}（${byteLength} bytes）`,
          },
        ],
        structuredContent: {
          surface,
          filePath,
          recordedAt,
          byteLength,
        },
      };
    },
  );

  return server;
}
