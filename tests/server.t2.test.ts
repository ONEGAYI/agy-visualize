import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readSafeWidgetFile } from '../src/server/file-reader.js';
import { VIEWER_RESOURCE_URI, createVisualizeServer } from '../src/server/server.js';
import { WidgetStore } from '../src/server/storage.js';
import { DEFAULT_CHUNK_BYTES, MAX_WIDGET_FILE_BYTES } from '../src/server/types.js';

async function createConnectedPair(
  dataDir: string,
  extraOptions?: { maxWidgets?: number; maxTotalBytes?: number },
) {
  const server = createVisualizeServer({
    dataDir,
    ...extraOptions,
  });
  const client = new Client({ name: 't2-test-client', version: '0.1.0' });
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

describe('T2 契约测试：安全文件读取、原子存储、分块读取与 LRU 淘汰', () => {
  let tmpRoot: string;
  let dataDir: string;
  let filesDir: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-visualize-t2-'));
    dataDir = path.join(tmpRoot, 'data');
    filesDir = path.join(tmpRoot, 'files');
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(filesDir, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('tools/list 暴露正式 T2 工具集并移除 T1 探针工具与参数', async () => {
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
      expect(inlineTool?.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      });
      const inlineProps = (inlineTool?.inputSchema?.properties ?? {}) as Record<string, unknown>;
      expect(inlineProps.probe).toBeUndefined();
      expect(inlineProps.filePath).toBeDefined();
      expect(inlineProps.maxHeight).toBeDefined();
      expect(inlineProps.initialState).toBeDefined();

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
      expect(canvasTool?.annotations).toMatchObject({
        readOnlyHint: true,
        openWorldHint: false,
      });
      expect(canvasTool?.inputSchema?.required ?? []).toEqual([]);

      const getWidgetTool = byName.get('app_get_widget');
      expect(getWidgetTool?._meta).toMatchObject({
        ui: { visibility: ['app'] },
      });
      expect((getWidgetTool?._meta?.ui as Record<string, unknown>)?.resourceUri).toBeUndefined();
      expect(getWidgetTool?._meta?.['com.google.antigravity/ui']).toBeUndefined();
    } finally {
      await pair.close();
    }
  });

  it('render_inline_widget 落盘源码/索引/初始状态并返回轻量 Widget Handle', async () => {
    const pair = await createConnectedPair(dataDir);
    try {
      const sampleHtml = '<div id="chart">INLINE_SECRET_HTML_PAYLOAD</div><script>console.log(1)</script>';
      const res = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '季度营收看板',
          html: sampleHtml,
          description: '2026 Q1-Q4 对比',
          maxHeight: 520,
          initialState: { filter: 'Q4', stacked: true },
        },
      });

      expect(res.isError).not.toBe(true);
      const handle = res.structuredContent as Record<string, unknown>;
      expect(handle).toEqual({
        widgetId: expect.any(String),
        title: '季度营收看板',
        surface: 'inline',
        byteLength: Buffer.byteLength(sampleHtml, 'utf8'),
        truncated: false,
        description: '2026 Q1-Q4 对比',
        maxHeight: 520,
        hasInitialState: true,
      });
      expect(handle.html).toBeUndefined();
      expect(JSON.stringify(res)).not.toContain('INLINE_SECRET_HTML_PAYLOAD');

      const widgetId = handle.widgetId as string;
      const widgetsDir = path.join(dataDir, 'widgets');
      const storedHtml = await fs.readFile(path.join(widgetsDir, `${widgetId}.html`), 'utf8');
      expect(storedHtml).toBe(sampleHtml);

      const storedState = JSON.parse(
        await fs.readFile(path.join(widgetsDir, `${widgetId}.state.json`), 'utf8'),
      );
      expect(storedState).toEqual({ filter: 'Q4', stacked: true });

      const indexJson = JSON.parse(await fs.readFile(path.join(widgetsDir, 'index.json'), 'utf8')) as {
        widgets: Array<{ widgetId: string; title: string }>;
      };
      expect(indexJson.widgets.some((w) => w.widgetId === widgetId && w.title === '季度营收看板')).toBe(
        true,
      );
    } finally {
      await pair.close();
    }
  });

  it('render_inline_widget 拒绝 html 与 filePath 同传、同空、空 html 及越界 widgetId/maxHeight', async () => {
    const pair = await createConnectedPair(dataDir);
    try {
      const validFile = path.join(filesDir, 'ok.html');
      await fs.writeFile(validFile, '<div>ok</div>', 'utf8');

      const both = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '冲突测试',
          html: '<div>a</div>',
          filePath: validFile,
        },
      });
      expect(both.isError).toBe(true);

      const neither = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '空参测试',
        },
      });
      expect(neither.isError).toBe(true);

      const emptyHtml = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '空白 HTML',
          html: '   ',
        },
      });
      expect(emptyHtml.isError).toBe(true);

      const badWidgetId = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '非法 ID',
          html: '<div>ok</div>',
          widgetId: '../escape',
        },
      });
      expect(badWidgetId.isError).toBe(true);

      const tooLow = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: { title: '过矮', html: '<div>ok</div>', maxHeight: 149 },
      });
      expect(tooLow.isError).toBe(true);

      const tooHigh = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: { title: '过高', html: '<div>ok</div>', maxHeight: 801 },
      });
      expect(tooHigh.isError).toBe(true);
    } finally {
      await pair.close();
    }
  });

  it('readSafeWidgetFile 与 MCP 工具安全读取 .html/.htm/.svg，拒绝相对路径、非白名单、超 5 MiB 与符号链接逃逸', async () => {
    const htmlFile = path.join(filesDir, 'chart.HTML');
    const htmFile = path.join(filesDir, 'page.htm');
    const svgFile = path.join(filesDir, 'diagram.svg');
    const txtFile = path.join(filesDir, 'secret.txt');
    const envFile = path.join(filesDir, '.env');
    const bigFile = path.join(filesDir, 'oversized.html');
    const exactMaxFile = path.join(filesDir, 'exact-max.html');
    const dirNamedHtml = path.join(filesDir, 'folder.html');
    const escapeHtmlLink = path.join(filesDir, 'escape-to-txt.html');
    const escapeEnvLink = path.join(filesDir, 'escape-to-env.svg');
    const validLink = path.join(filesDir, 'alias.html');

    await fs.writeFile(htmlFile, '<div>HTML_OK</div>', 'utf8');
    await fs.writeFile(htmFile, '<div>HTM_OK</div>', 'utf8');
    await fs.writeFile(svgFile, '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>', 'utf8');
    await fs.writeFile(txtFile, 'SECRET_TXT_CONTENT', 'utf8');
    await fs.writeFile(envFile, 'API_KEY=SECRET', 'utf8');
    await fs.writeFile(bigFile, Buffer.alloc(MAX_WIDGET_FILE_BYTES + 1, 0x61));
    await fs.writeFile(exactMaxFile, Buffer.alloc(MAX_WIDGET_FILE_BYTES, 0x61));
    await fs.mkdir(dirNamedHtml, { recursive: true });
    await fs.symlink(txtFile, escapeHtmlLink, 'file');
    await fs.symlink(envFile, escapeEnvLink, 'file');
    await fs.symlink(htmlFile, validLink, 'file');

    // 直接单测 readSafeWidgetFile
    await expect(readSafeWidgetFile('')).rejects.toThrow(/绝对路径|为空/);
    await expect(readSafeWidgetFile('relative/chart.html')).rejects.toThrow(/绝对路径/);
    await expect(readSafeWidgetFile(`${htmlFile}\0.html`)).rejects.toThrow(/空字节|非法/);
    await expect(readSafeWidgetFile(filesDir)).rejects.toThrow(/普通文件/);
    await expect(readSafeWidgetFile(dirNamedHtml)).rejects.toThrow(/普通文件/);
    await expect(readSafeWidgetFile(path.join(filesDir, 'missing.html'))).rejects.toThrow(/不存在/);
    await expect(readSafeWidgetFile(txtFile)).rejects.toThrow(/扩展名|\.html/);
    await expect(readSafeWidgetFile(envFile)).rejects.toThrow(/扩展名|\.html/);
    await expect(readSafeWidgetFile(bigFile)).rejects.toThrow(/5 MiB|上限|大小/);
    await expect(readSafeWidgetFile(escapeHtmlLink)).rejects.toThrow(/扩展名|\.html/);
    await expect(readSafeWidgetFile(escapeEnvLink)).rejects.toThrow(/扩展名|\.html/);

    const okMax = await readSafeWidgetFile(exactMaxFile);
    expect(okMax.byteLength).toBe(MAX_WIDGET_FILE_BYTES);

    const okSvg = await readSafeWidgetFile(svgFile);
    expect(okSvg.content).toContain('<svg');
    const okLink = await readSafeWidgetFile(validLink);
    expect(okLink.content).toBe('<div>HTML_OK</div>');

    // 通过 MCP InMemoryTransport 端到端测试 filePath
    const pair = await createConnectedPair(dataDir);
    try {
      for (const [title, filePath, expectedContent] of [
        ['HTML文件', htmlFile, '<div>HTML_OK</div>'],
        ['HTM文件', htmFile, '<div>HTM_OK</div>'],
        ['SVG文件', svgFile, '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'],
      ] as const) {
        const res = await pair.client.callTool({
          name: 'render_inline_widget',
          arguments: { title, filePath },
        });
        expect(res.isError).not.toBe(true);
        const handle = res.structuredContent as { widgetId: string };
        const got = await pair.client.callTool({
          name: 'app_get_widget',
          arguments: { widgetId: handle.widgetId },
        });
        expect((got.structuredContent as { chunk: string }).chunk).toBe(expectedContent);
      }

      for (const badPath of ['rel.html', txtFile, envFile, bigFile, escapeHtmlLink]) {
        const badRes = await pair.client.callTool({
          name: 'render_inline_widget',
          arguments: { title: '非法文件', filePath: badPath },
        });
        expect(badRes.isError).toBe(true);
      }
    } finally {
      await pair.close();
    }
  });

  it('app_get_widget 支持 512 KiB UTF-8 安全分块拉取且重启服务端后仍可完整读回', async () => {
    // 构造超过 1 MiB 的 HTML，故意在 512 KiB 边界附近放置 3 字节中文与 4 字节 Emoji
    const unitAscii = '<span>A</span>';
    const paddingCount = Math.floor((DEFAULT_CHUNK_BYTES - 10) / Buffer.byteLength(unitAscii, 'utf8'));
    const boundaryStr = '边界中文🚀测试';
    const largeHtml =
      `<!doctype html><html><body>` +
      unitAscii.repeat(paddingCount) +
      boundaryStr +
      unitAscii.repeat(paddingCount + 2000) +
      boundaryStr +
      `</body></html>`;

    expect(Buffer.byteLength(largeHtml, 'utf8')).toBeGreaterThan(DEFAULT_CHUNK_BYTES * 2);

    let savedWidgetId = '';
    const pair1 = await createConnectedPair(dataDir);
    try {
      const renderRes = await pair1.client.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '大体积图表',
          html: largeHtml,
        },
      });
      expect(renderRes.isError).not.toBe(true);
      savedWidgetId = (renderRes.structuredContent as { widgetId: string }).widgetId;
    } finally {
      await pair1.close();
    }

    // 模拟进程重启：新建独立 Server 实例指向同一 dataDir
    const pair2 = await createConnectedPair(dataDir);
    try {
      const assembledChunks: string[] = [];
      let chunkIndex = 0;
      let totalChunks = 1;

      while (true) {
        const chunkRes = await pair2.client.callTool({
          name: 'app_get_widget',
          arguments: { widgetId: savedWidgetId, chunkIndex },
        });
        expect(chunkRes.isError).not.toBe(true);

        const payload = chunkRes.structuredContent as {
          widgetId: string;
          title: string;
          surface: string;
          byteLength: number;
          chunkIndex: number;
          totalChunks: number;
          chunk: string;
          hasMore: boolean;
          createdAt: string;
          updatedAt: string;
        };

        expect(payload.widgetId).toBe(savedWidgetId);
        expect(payload.title).toBe('大体积图表');
        expect(payload.surface).toBe('inline');
        expect(payload.byteLength).toBe(Buffer.byteLength(largeHtml, 'utf8'));
        expect(payload.chunkIndex).toBe(chunkIndex);
        expect(payload.totalChunks).toBeGreaterThanOrEqual(3);
        expect(typeof payload.createdAt).toBe('string');
        expect(typeof payload.updatedAt).toBe('string');
        expect(Buffer.byteLength(payload.chunk, 'utf8')).toBeLessThanOrEqual(DEFAULT_CHUNK_BYTES);
        expect(payload.chunk).not.toContain('\uFFFD');

        totalChunks = payload.totalChunks;
        assembledChunks.push(payload.chunk);

        if (!payload.hasMore) {
          expect(chunkIndex).toBe(totalChunks - 1);
          break;
        }
        chunkIndex += 1;
      }

      expect(assembledChunks.join('')).toBe(largeHtml);

      // 越界 chunkIndex 与未知 widgetId 应报错
      const outOfRange = await pair2.client.callTool({
        name: 'app_get_widget',
        arguments: { widgetId: savedWidgetId, chunkIndex: totalChunks + 1 },
      });
      expect(outOfRange.isError).toBe(true);

      const missing = await pair2.client.callTool({
        name: 'app_get_widget',
        arguments: { widgetId: 'non-existent-id' },
      });
      expect(missing.isError).toBe(true);
    } finally {
      await pair2.close();
    }
  });

  it('WidgetStore 与 MCP Server 按 LRU 条数上限与总字节上限自动淘汰最旧记录及磁盘文件', async () => {
    // 1. 条数上限 LRU 测试：读取刷新访问顺序
    const pairCount = await createConnectedPair(dataDir, { maxWidgets: 3, maxTotalBytes: 10 * 1024 * 1024 });
    let w1Id = '';
    let w2Id = '';
    let w3Id = '';
    let w4Id = '';

    try {
      const r1 = await pairCount.client.callTool({
        name: 'render_inline_widget',
        arguments: { title: 'W1', html: '<div>1</div>', initialState: { n: 1 } },
      });
      w1Id = (r1.structuredContent as { widgetId: string }).widgetId;

      const r2 = await pairCount.client.callTool({
        name: 'render_inline_widget',
        arguments: { title: 'W2', html: '<div>2</div>', initialState: { n: 2 } },
      });
      w2Id = (r2.structuredContent as { widgetId: string }).widgetId;

      const r3 = await pairCount.client.callTool({
        name: 'render_inline_widget',
        arguments: { title: 'W3', html: '<div>3</div>' },
      });
      w3Id = (r3.structuredContent as { widgetId: string }).widgetId;

      // 读取 W1，使其成为最新访问，此时最旧应为 W2
      const readW1 = await pairCount.client.callTool({
        name: 'app_get_widget',
        arguments: { widgetId: w1Id },
      });
      expect(readW1.isError).not.toBe(true);

      // 写入 W4，触发淘汰 W2
      const r4 = await pairCount.client.callTool({
        name: 'render_inline_widget',
        arguments: { title: 'W4', html: '<div>4</div>' },
      });
      w4Id = (r4.structuredContent as { widgetId: string }).widgetId;

      const checkW2 = await pairCount.client.callTool({
        name: 'app_get_widget',
        arguments: { widgetId: w2Id },
      });
      expect(checkW2.isError).toBe(true);

      // W1、W3、W4 均保留
      for (const aliveId of [w1Id, w3Id, w4Id]) {
        const ok = await pairCount.client.callTool({
          name: 'app_get_widget',
          arguments: { widgetId: aliveId },
        });
        expect(ok.isError).not.toBe(true);
      }

      // 验证 W2 磁盘文件已被清理
      const widgetsDir = path.join(dataDir, 'widgets');
      await expect(fs.access(path.join(widgetsDir, `${w2Id}.html`))).rejects.toThrow();
      await expect(fs.access(path.join(widgetsDir, `${w2Id}.state.json`))).rejects.toThrow();
    } finally {
      await pairCount.close();
    }

    // 2. 总磁盘字节上限 LRU 测试
    const bytesDataDir = path.join(tmpRoot, 'bytes-data');
    const store = new WidgetStore({
      dataDir: bytesDataDir,
      maxWidgets: 100,
      maxTotalBytes: 1000,
    });

    const body400 = 'x'.repeat(400);
    const a = await store.saveWidget({ title: 'A', surface: 'inline', html: body400 });
    const b = await store.saveWidget({ title: 'B', surface: 'inline', html: body400 });
    const c = await store.saveWidget({ title: 'C', surface: 'inline', html: body400 });

    const remaining = await store.listWidgets();
    expect(remaining.map((w) => w.widgetId)).toEqual([c.widgetId, b.widgetId]);
    await expect(store.getWidgetChunk(a.widgetId, 0)).rejects.toThrow(/未找到|不存在/);
  });

  it('open_sidepane_canvas 支持空参、传新 html/filePath 落盘以及按 widgetId 读取已有 Widget', async () => {
    const pair = await createConnectedPair(dataDir);
    try {
      const emptyRes = await pair.client.callTool({
        name: 'open_sidepane_canvas',
        arguments: {},
      });
      expect(emptyRes.isError).not.toBe(true);
      expect(emptyRes.structuredContent).toMatchObject({
        surface: 'canvas',
        byteLength: 0,
        isDefaultView: true,
        hasInitialState: false,
      });

      const inlineRes = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: { title: '内联图', html: '<p>INLINE_FOR_CANVAS</p>' },
      });
      const inlineId = (inlineRes.structuredContent as { widgetId: string }).widgetId;

      const byIdRes = await pair.client.callTool({
        name: 'open_sidepane_canvas',
        arguments: { widgetId: inlineId },
      });
      expect(byIdRes.isError).not.toBe(true);
      expect(byIdRes.structuredContent).toMatchObject({
        widgetId: inlineId,
        title: '内联图',
        surface: 'canvas',
        isDefaultView: false,
      });
      expect(JSON.stringify(byIdRes)).not.toContain('INLINE_FOR_CANVAS');

      const canvasFile = path.join(filesDir, 'canvas.svg');
      await fs.writeFile(canvasFile, '<svg><rect width="10" height="10"/></svg>', 'utf8');
      const byFileRes = await pair.client.callTool({
        name: 'open_sidepane_canvas',
        arguments: { title: '侧栏SVG', filePath: canvasFile },
      });
      expect(byFileRes.isError).not.toBe(true);
      const fileWidgetId = (byFileRes.structuredContent as { widgetId: string }).widgetId;

      const chunk = await pair.client.callTool({
        name: 'app_get_widget',
        arguments: { widgetId: fileWidgetId },
      });
      expect((chunk.structuredContent as { chunk: string }).chunk).toContain('<svg>');
    } finally {
      await pair.close();
    }
  });
});
