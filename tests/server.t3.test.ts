import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createVisualizeServer } from '../src/server/server.js';
import { MAX_WIDGET_STATE_BYTES } from '../src/server/types.js';

async function createConnectedPair(dataDir: string) {
  const server = createVisualizeServer({ dataDir });
  const client = new Client({ name: 't3-server-test-client', version: '0.1.0' });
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

describe('T3 契约测试：服务端 Widget State 持久化、256 KiB 门禁与安全工具边界', () => {
  let tmpRoot: string;
  let dataDir: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-visualize-t3-server-'));
    dataDir = path.join(tmpRoot, 'data');
    await fs.mkdir(dataDir, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('app_save_state 与 app_load_state 仅对 app 可见，且服务端不存在命令执行或任意写文件工具', async () => {
    const pair = await createConnectedPair(dataDir);
    try {
      const { tools } = await pair.client.listTools();
      const byName = new Map(tools.map((t) => [t.name, t]));

      const saveTool = byName.get('app_save_state');
      expect(saveTool).toBeDefined();
      expect(saveTool?._meta).toMatchObject({
        ui: { visibility: ['app'] },
      });
      expect((saveTool?._meta?.ui as Record<string, unknown> | undefined)?.resourceUri).toBeUndefined();
      expect(saveTool?._meta?.['com.google.antigravity/ui']).toBeUndefined();
      expect(saveTool?.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      });

      const loadTool = byName.get('app_load_state');
      expect(loadTool).toBeDefined();
      expect(loadTool?._meta).toMatchObject({
        ui: { visibility: ['app'] },
      });
      expect((loadTool?._meta?.ui as Record<string, unknown> | undefined)?.resourceUri).toBeUndefined();
      expect(loadTool?._meta?.['com.google.antigravity/ui']).toBeUndefined();
      expect(loadTool?.annotations).toMatchObject({
        readOnlyHint: true,
        openWorldHint: false,
      });

      // 模型可见工具严格受控，不存在任何 shell 执行或任意本地文件写入工具
      const modelVisibleTools = tools
        .filter((t) => {
          const visibility = (t._meta?.ui as { visibility?: string[] } | undefined)?.visibility;
          return !visibility || visibility.includes('model');
        })
        .map((t) => t.name)
        .sort();
      expect(modelVisibleTools).toEqual(['open_sidepane_canvas', 'render_inline_widget']);

      const forbiddenPattern = /(exec|shell|bash|cmd|spawn|run_command|write_file|delete_file|fs_write)/i;
      for (const tool of tools) {
        expect(tool.name).not.toMatch(forbiddenPattern);
        expect(tool.description ?? '').not.toMatch(/任意.*写.*文件|执行.*shell|运行.*命令/i);
      }
    } finally {
      await pair.close();
    }
  });

  it('app_save_state 与 app_load_state 原子落盘并支持跨 Server 重启持久化', async () => {
    let widgetId = '';
    const pair1 = await createConnectedPair(dataDir);
    try {
      const renderRes = await pair1.client.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '状态持久化图表',
          html: '<div id="app">chart</div>',
        },
      });
      expect(renderRes.isError).not.toBe(true);
      widgetId = (renderRes.structuredContent as { widgetId: string }).widgetId;

      // 初始无状态时返回 found: false, state: null, stateByteLength: 0
      const emptyLoad = await pair1.client.callTool({
        name: 'app_load_state',
        arguments: { widgetId },
      });
      expect(emptyLoad.isError).not.toBe(true);
      expect(emptyLoad.structuredContent).toEqual({
        widgetId,
        found: false,
        state: null,
        stateByteLength: 0,
      });

      const savedPayload = {
        selectedRegion: '华东',
        zoom: 1.5,
        filters: ['Q1', 'Q4'],
        nested: { showLabels: true, count: 42 },
      };

      const saveRes = await pair1.client.callTool({
        name: 'app_save_state',
        arguments: {
          widgetId,
          state: savedPayload,
        },
      });
      expect(saveRes.isError).not.toBe(true);
      const saveStructured = saveRes.structuredContent as {
        widgetId: string;
        stateByteLength: number;
        updatedAt: string;
      };
      expect(saveStructured.widgetId).toBe(widgetId);
      expect(saveStructured.stateByteLength).toBeGreaterThan(20);
      expect(saveStructured.stateByteLength).toBeLessThanOrEqual(MAX_WIDGET_STATE_BYTES);
      expect(Number.isNaN(Date.parse(saveStructured.updatedAt))).toBe(false);
    } finally {
      await pair1.close();
    }

    // 模拟进程重启：新建独立 Server 实例指向同一 dataDir
    const pair2 = await createConnectedPair(dataDir);
    try {
      const loadRes = await pair2.client.callTool({
        name: 'app_load_state',
        arguments: { widgetId },
      });
      expect(loadRes.isError).not.toBe(true);
      const loaded = loadRes.structuredContent as {
        widgetId: string;
        found: boolean;
        state: unknown;
        stateByteLength: number;
      };
      expect(loaded.widgetId).toBe(widgetId);
      expect(loaded.found).toBe(true);
      expect(loaded.state).toEqual({
        selectedRegion: '华东',
        zoom: 1.5,
        filters: ['Q1', 'Q4'],
        nested: { showLabels: true, count: 42 },
      });
      expect(loaded.stateByteLength).toBeGreaterThan(20);

      // 未知 widgetId 与路径穿越 widgetId 返回清晰错误
      const missingRes = await pair2.client.callTool({
        name: 'app_load_state',
        arguments: { widgetId: 'does-not-exist-widget' },
      });
      expect(missingRes.isError).toBe(true);

      const badIdRes = await pair2.client.callTool({
        name: 'app_load_state',
        arguments: { widgetId: '../escape' },
      });
      expect(badIdRes.isError).toBe(true);

      const saveMissingRes = await pair2.client.callTool({
        name: 'app_save_state',
        arguments: { widgetId: 'does-not-exist-widget', state: { ok: true } },
      });
      expect(saveMissingRes.isError).toBe(true);
    } finally {
      await pair2.close();
    }
  });

  it('app_save_state 与 initialState 严格拒绝超过 256 KiB 的载荷且不破坏既有状态', async () => {
    const pair = await createConnectedPair(dataDir);
    try {
      const oversizedPayload = { blob: 'A'.repeat(MAX_WIDGET_STATE_BYTES + 100) };

      // render_inline_widget 拒绝超 256 KiB initialState
      const badInline = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '超大初始状态',
          html: '<div>test</div>',
          initialState: oversizedPayload,
        },
      });
      expect(badInline.isError).toBe(true);
      expect(JSON.stringify(badInline.content)).toMatch(/256 KiB|上限/);

      // open_sidepane_canvas 拒绝超 256 KiB initialState
      const badCanvas = await pair.client.callTool({
        name: 'open_sidepane_canvas',
        arguments: {
          title: '画布超大初始状态',
          html: '<div>canvas</div>',
          initialState: oversizedPayload,
        },
      });
      expect(badCanvas.isError).toBe(true);
      expect(JSON.stringify(badCanvas.content)).toMatch(/256 KiB|上限/);

      // 正常创建并先写入有效状态
      const okRender = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '边界体积测试',
          html: '<div>ok</div>',
          initialState: { version: 1 },
        },
      });
      expect(okRender.isError).not.toBe(true);
      const widgetId = (okRender.structuredContent as { widgetId: string }).widgetId;

      // 超过 256 KiB 的 app_save_state 应被拒绝
      const oversizedSave = await pair.client.callTool({
        name: 'app_save_state',
        arguments: {
          widgetId,
          state: oversizedPayload,
        },
      });
      expect(oversizedSave.isError).toBe(true);
      expect(JSON.stringify(oversizedSave.content)).toMatch(/256 KiB|上限/);

      // 既有有效状态保持完好
      const stillGood = await pair.client.callTool({
        name: 'app_load_state',
        arguments: { widgetId },
      });
      expect(stillGood.isError).not.toBe(true);
      expect((stillGood.structuredContent as { state: unknown }).state).toEqual({ version: 1 });

      // 恰好接近 256 KiB 边界以内的合法状态应允许落盘
      const nearLimit = { pad: 'B'.repeat(MAX_WIDGET_STATE_BYTES - 64) };
      const exactOkSave = await pair.client.callTool({
        name: 'app_save_state',
        arguments: {
          widgetId,
          state: nearLimit,
        },
      });
      expect(exactOkSave.isError).not.toBe(true);
      expect((exactOkSave.structuredContent as { stateByteLength: number }).stateByteLength).toBeLessThanOrEqual(
        MAX_WIDGET_STATE_BYTES,
      );
    } finally {
      await pair.close();
    }
  });

  it('同 widgetId 重渲染：传新 initialState 覆盖更新，未传 initialState 保留既有已保存状态', async () => {
    const pair = await createConnectedPair(dataDir);
    try {
      const fixedId = 'widget-state-preserve-01';

      // 1. 首次渲染传入 initialState
      const r1 = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: {
          widgetId: fixedId,
          title: 'v1',
          html: '<div>v1</div>',
          initialState: { step: 1, mode: 'overview' },
        },
      });
      expect(r1.isError).not.toBe(true);

      // 2. 用户交互后通过 app_save_state 更新状态
      const s1 = await pair.client.callTool({
        name: 'app_save_state',
        arguments: {
          widgetId: fixedId,
          state: { step: 2, mode: 'detail', userNote: '保留我' },
        },
      });
      expect(s1.isError).not.toBe(true);

      // 3. 以同一 widgetId 重渲染且未传 initialState → 必须保留 step: 2
      const r2 = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: {
          widgetId: fixedId,
          title: 'v2',
          html: '<div>v2</div>',
        },
      });
      expect(r2.isError).not.toBe(true);

      const l2 = await pair.client.callTool({
        name: 'app_load_state',
        arguments: { widgetId: fixedId },
      });
      expect(l2.isError).not.toBe(true);
      expect(l2.structuredContent).toMatchObject({
        widgetId: fixedId,
        found: true,
        state: { step: 2, mode: 'detail', userNote: '保留我' },
      });

      // 4. open_sidepane_canvas 同 widgetId 且传新 initialState → 覆盖更新
      const r3 = await pair.client.callTool({
        name: 'open_sidepane_canvas',
        arguments: {
          widgetId: fixedId,
          title: 'v3-canvas',
          html: '<div>v3</div>',
          initialState: { step: 3, reset: true },
        },
      });
      expect(r3.isError).not.toBe(true);

      const l3 = await pair.client.callTool({
        name: 'app_load_state',
        arguments: { widgetId: fixedId },
      });
      expect(l3.isError).not.toBe(true);
      expect(l3.structuredContent).toMatchObject({
        widgetId: fixedId,
        found: true,
        state: { step: 3, reset: true },
      });

      // 5. open_sidepane_canvas 仅传 widgetId + initialState（不传 html）同样校验并更新持久化状态
      const r4 = await pair.client.callTool({
        name: 'open_sidepane_canvas',
        arguments: {
          widgetId: fixedId,
          initialState: { step: 4, fromCanvasOnly: true },
        },
      });
      expect(r4.isError).not.toBe(true);
      expect((r4.structuredContent as { hasInitialState: boolean }).hasInitialState).toBe(true);

      const l4 = await pair.client.callTool({
        name: 'app_load_state',
        arguments: { widgetId: fixedId },
      });
      expect(l4.isError).not.toBe(true);
      expect(l4.structuredContent).toMatchObject({
        widgetId: fixedId,
        found: true,
        state: { step: 4, fromCanvasOnly: true },
      });
    } finally {
      await pair.close();
    }
  });
});
