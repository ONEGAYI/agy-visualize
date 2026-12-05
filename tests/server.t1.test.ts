import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  RESOURCE_CSP_DOMAINS,
  VIEWER_RESOURCE_MIME_TYPE,
  VIEWER_RESOURCE_URI,
  createVisualizeServer,
} from '../src/server/server.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DIST_VIEWER_PATH = path.resolve(REPO_ROOT, 'dist', 'viewer.html');
const DEPLOY_SCRIPT_PATH = path.resolve(REPO_ROOT, 'scripts', 'deploy-local.mjs');

const ALLOWED_PLUGIN_MANIFEST_FIELDS = new Set([
  'name',
  'displayName',
  'version',
  'description',
  'logo',
  'author',
  'homepage',
  'repository',
  'suggestedPrompts',
  'disabled',
]);

async function createConnectedPair(dataDir: string, viewerHtmlPath = DIST_VIEWER_PATH) {
  const server = createVisualizeServer({ dataDir, viewerHtmlPath });
  const client = new Client({ name: 't1-test-client', version: '0.1.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return {
    server,
    client,
    async close() {
      await Promise.all([client.close(), server.close()]);
    },
  };
}

describe('T1 基础设施契约：UI 资源、元数据边界与本机部署', () => {
  let tmpRoot: string;
  let dataDir: string;
  let originalEnvViewerHtml: string | undefined;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-visualize-t1-'));
    dataDir = path.join(tmpRoot, 'data');
    await fs.mkdir(dataDir, { recursive: true });
    originalEnvViewerHtml = process.env.AGY_VISUALIZE_VIEWER_HTML;
    delete process.env.AGY_VISUALIZE_VIEWER_HTML;
  });

  afterEach(async () => {
    if (originalEnvViewerHtml === undefined) {
      delete process.env.AGY_VISUALIZE_VIEWER_HTML;
    } else {
      process.env.AGY_VISUALIZE_VIEWER_HTML = originalEnvViewerHtml;
    }
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('tools/list 暴露正式工具集并严格遵守 Surface 与可见性元数据边界', async () => {
    const pair = await createConnectedPair(dataDir);
    try {
      const { tools } = await pair.client.listTools();
      const byName = new Map(tools.map((t) => [t.name, t]));

      expect([...byName.keys()]).toEqual(
        expect.arrayContaining([
          'app_get_widget',
          'open_sidepane_canvas',
          'render_inline_widget',
        ]),
      );

      // 模型可见工具严格仅包含双 Surface 渲染工具，其余 app_* 工具均仅对 app 可见
      const modelVisibleNames = tools
        .filter((t) => {
          const vis = (t._meta?.ui as { visibility?: string[] } | undefined)?.visibility;
          return !vis || vis.includes('model');
        })
        .map((t) => t.name)
        .sort();
      expect(modelVisibleNames).toEqual(['open_sidepane_canvas', 'render_inline_widget']);

      for (const tool of tools) {
        if (tool.name.startsWith('app_')) {
          expect(tool._meta).toMatchObject({ ui: { visibility: ['app'] } });
          expect((tool._meta?.ui as Record<string, unknown> | undefined)?.resourceUri).toBeUndefined();
          expect(tool._meta?.['com.google.antigravity/ui']).toBeUndefined();
        }
      }

      const inlineTool = byName.get('render_inline_widget');
      expect(inlineTool?._meta).toMatchObject({
        ui: {
          resourceUri: VIEWER_RESOURCE_URI,
          visibility: ['model', 'app'],
        },
      });
      expect(inlineTool?._meta?.['com.google.antigravity/ui']).toBeUndefined();

      const canvasTool = byName.get('open_sidepane_canvas');
      expect(canvasTool?._meta).toMatchObject({
        ui: {
          resourceUri: VIEWER_RESOURCE_URI,
          visibility: ['model', 'app'],
        },
        'com.google.antigravity/ui': {
          entrypoints: [{ type: 'aux_pane', title: 'Visualize' }],
        },
      });
      const requiredFields = canvasTool?.inputSchema?.required ?? [];
      expect(requiredFields).toEqual([]);

      const getWidgetTool = byName.get('app_get_widget');
      expect(getWidgetTool?._meta).toMatchObject({
        ui: { visibility: ['app'] },
      });
      expect((getWidgetTool?._meta?.ui as Record<string, unknown> | undefined)?.resourceUri).toBeUndefined();
      expect(getWidgetTool?._meta?.['com.google.antigravity/ui']).toBeUndefined();
    } finally {
      await pair.close();
    }
  });

  it('resources/read 返回合规的单文件 Viewer HTML、MIME、CSP 与热加载环境变量覆盖', async () => {
    const pair = await createConnectedPair(dataDir);
    try {
      const listed = await pair.client.listResources();
      const viewerRes = listed.resources.find((r) => r.uri === VIEWER_RESOURCE_URI);
      expect(viewerRes).toBeDefined();
      expect(viewerRes?.mimeType).toBe(VIEWER_RESOURCE_MIME_TYPE);

      const read = await pair.client.readResource({ uri: VIEWER_RESOURCE_URI });
      expect(read.contents).toHaveLength(1);
      const item = read.contents[0] as {
        uri: string;
        mimeType?: string;
        text?: string;
        _meta?: Record<string, unknown>;
      };

      expect(item.uri).toBe(VIEWER_RESOURCE_URI);
      expect(item.mimeType).toBe(VIEWER_RESOURCE_MIME_TYPE);
      expect(typeof item.text).toBe('string');
      expect(item.text!.length).toBeGreaterThan(200);
      expect(Buffer.byteLength(item.text!, 'utf8')).toBeLessThan(10 * 1024 * 1024);
      expect(item.text!.toLowerCase()).toContain('<html');
      expect(item.text!).not.toMatch(/<script\b[^>]*\bsrc=/i);
      expect(item.text!).not.toMatch(/<link\b[^>]*\brel=["']stylesheet["']/i);

      expect(item._meta).toMatchObject({
        ui: {
          prefersBorder: false,
          csp: {
            resourceDomains: [...RESOURCE_CSP_DOMAINS],
          },
        },
      });

      const overridePath = path.join(tmpRoot, 'override-viewer.html');
      const overrideHtml = '<!doctype html><html><body>HOT_RELOAD_PROBE_OK</body></html>';
      await fs.writeFile(overridePath, overrideHtml, 'utf8');
      process.env.AGY_VISUALIZE_VIEWER_HTML = overridePath;

      const hotRead = await pair.client.readResource({ uri: VIEWER_RESOURCE_URI });
      const hotItem = hotRead.contents[0] as { text?: string };
      expect(hotItem.text).toBe(overrideHtml);
    } finally {
      await pair.close();
    }
  });

  it('render_inline_widget 与 open_sidepane_canvas 返回轻量 Widget Handle 且严禁回传完整 HTML 原文', async () => {
    const pair = await createConnectedPair(dataDir);
    try {
      // 空存储时调用空参 open_sidepane_canvas 返回默认欢迎态
      const emptyResult = await pair.client.callTool({
        name: 'open_sidepane_canvas',
        arguments: {},
      });
      expect(emptyResult.isError).not.toBe(true);
      expect(emptyResult.structuredContent).toMatchObject({
        surface: 'canvas',
        byteLength: 0,
        isDefaultView: true,
      });

      const sampleHtml = '<div id="box">UNIQUE_HTML_MARKER_DO_NOT_ECHO_987654</div>';
      const result = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '销量折线图',
          html: sampleHtml,
        },
      });

      expect(result.isError).not.toBe(true);
      const structured = result.structuredContent as Record<string, unknown>;
      expect(structured).toBeDefined();
      expect(typeof structured.widgetId).toBe('string');
      expect((structured.widgetId as string).length).toBeGreaterThan(0);
      expect(structured.title).toBe('销量折线图');
      expect(structured.surface).toBe('inline');
      expect(structured.byteLength).toBe(Buffer.byteLength(sampleHtml, 'utf8'));
      expect(structured.hasInitialState).toBe(false);
      expect(structured.html).toBeUndefined();
      expect(JSON.stringify(result)).not.toContain('UNIQUE_HTML_MARKER_DO_NOT_ECHO_987654');

      const canvasHtml = '<section>CANVAS_SECRET_MARKER_12345</section>';
      const withArgs = await pair.client.callTool({
        name: 'open_sidepane_canvas',
        arguments: {
          title: '架构总览画布',
          html: canvasHtml,
        },
      });
      expect(withArgs.isError).not.toBe(true);
      expect(withArgs.structuredContent).toMatchObject({
        title: '架构总览画布',
        surface: 'canvas',
        byteLength: Buffer.byteLength(canvasHtml, 'utf8'),
        isDefaultView: false,
      });
      expect(JSON.stringify(withArgs)).not.toContain('CANVAS_SECRET_MARKER_12345');
    } finally {
      await pair.close();
    }
  });

  it('plugin.json、mcp_config.json 合规且 deploy-local.mjs 可洁净部署并脱离 node_modules 运行', async () => {
    const manifestRaw = await fs.readFile(path.join(REPO_ROOT, 'plugin.json'), 'utf8');
    const manifest = JSON.parse(manifestRaw) as Record<string, unknown>;

    for (const key of Object.keys(manifest)) {
      expect(ALLOWED_PLUGIN_MANIFEST_FIELDS.has(key)).toBe(true);
    }
    expect(manifest.name).toBe('agy-visualize');
    expect(manifest.displayName).toBe('AGY Visualize');
    expect(manifest.version).toBe('0.1.0');
    expect(manifest.logo).toBe('assets/logo.svg');
    expect(manifest.author).toEqual({ name: 'SUIAN' });
    expect(manifest.repository).toBe('https://github.com/ONEGAYI/agy-visualize');
    expect(Array.isArray(manifest.suggestedPrompts)).toBe(true);
    expect((manifest.suggestedPrompts as string[]).length).toBe(3);

    const logoStat = await fs.stat(path.join(REPO_ROOT, 'assets', 'logo.svg'));
    expect(logoStat.size).toBeGreaterThan(50);

    const mcpConfigRaw = await fs.readFile(path.join(REPO_ROOT, 'mcp_config.json'), 'utf8');
    const mcpConfig = JSON.parse(mcpConfigRaw) as {
      mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }>;
    };
    expect(mcpConfig.mcpServers.visualize).toEqual({
      command: 'node',
      args: ['${PLUGIN_ROOT}/dist/server.mjs', '--data-dir=${PLUGIN_DATA}'],
      env: {
        PLUGIN_ROOT: '${PLUGIN_ROOT}',
        PLUGIN_DATA: '${PLUGIN_DATA}',
      },
    });

    const deployTarget = path.join(tmpRoot, 'deployed-plugin');
    await fs.mkdir(path.join(deployTarget, 'dist'), { recursive: true });
    await fs.writeFile(path.join(deployTarget, 'dist', 'stale.txt'), 'old', 'utf8');

    const { stdout } = await execFileAsync(process.execPath, [
      DEPLOY_SCRIPT_PATH,
      '--target',
      deployTarget,
    ]);
    expect(stdout).toContain(deployTarget);

    for (const rel of [
      'plugin.json',
      'mcp_config.json',
      'dist/server.mjs',
      'dist/viewer.html',
      'assets/logo.svg',
    ]) {
      const stat = await fs.stat(path.join(deployTarget, rel));
      expect(stat.size).toBeGreaterThan(0);
    }

    await expect(fs.access(path.join(deployTarget, 'dist', 'stale.txt'))).rejects.toThrow();
    await expect(fs.access(path.join(deployTarget, 'node_modules'))).rejects.toThrow();

    // 验证脱离仓库与 node_modules 的独立 dist/server.mjs 能够通过 stdio 正常启动并响应 MCP 协议
    const isolatedDataDir = path.join(tmpRoot, 'isolated-data');
    const stdioTransport = new StdioClientTransport({
      command: process.execPath,
      args: [path.join(deployTarget, 'dist', 'server.mjs'), `--data-dir=${isolatedDataDir}`],
      cwd: deployTarget,
    });
    const stdioClient = new Client({ name: 't1-stdio-smoke', version: '0.1.0' });
    try {
      await stdioClient.connect(stdioTransport);
      const { tools } = await stdioClient.listTools();
      expect(tools.map((t) => t.name)).toEqual(
        expect.arrayContaining([
          'app_get_widget',
          'open_sidepane_canvas',
          'render_inline_widget',
        ]),
      );
      const stdioModelVisible = tools
        .filter((t) => {
          const vis = (t._meta?.ui as { visibility?: string[] } | undefined)?.visibility;
          return !vis || vis.includes('model');
        })
        .map((t) => t.name)
        .sort();
      expect(stdioModelVisible).toEqual(['open_sidepane_canvas', 'render_inline_widget']);
      const readRes = await stdioClient.readResource({ uri: VIEWER_RESOURCE_URI });
      expect((readRes.contents[0] as { text?: string }).text).toContain('<html');
    } finally {
      await stdioClient.close();
    }
  });
});
