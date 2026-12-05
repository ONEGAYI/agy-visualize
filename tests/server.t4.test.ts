import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CanvasPresenceTracker,
  DEFAULT_CANVAS_PRESENCE_TTL_MS,
} from '../src/server/canvas-tools.js';
import { VIEWER_RESOURCE_URI, createVisualizeServer } from '../src/server/server.js';
import type { WidgetSummary } from '../src/server/types.js';

async function createConnectedPair(
  dataDir: string,
  extraOptions?: {
    now?: () => number;
    canvasPresenceTtlMs?: number;
    maxWidgets?: number;
    maxTotalBytes?: number;
  },
) {
  const server = createVisualizeServer({
    dataDir,
    ...extraOptions,
  });
  const client = new Client({ name: 't4-test-client', version: '0.1.0' });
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

describe('T4 服务端契约测试：open_sidepane_canvas、Presence 追踪与 4 个 app-only 同步工具', () => {
  let tmpRoot: string;
  let dataDir: string;
  let filesDir: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-visualize-t4-'));
    dataDir = path.join(tmpRoot, 'data');
    filesDir = path.join(tmpRoot, 'files');
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(filesDir, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('CanvasPresenceTracker 精确处理 3500ms 心跳 TTL 过期与 pendingDockWidgetId 推送/消费', () => {
    let nowMs = 10_000;
    const tracker = new CanvasPresenceTracker({ now: () => nowMs });

    expect(DEFAULT_CANVAS_PRESENCE_TTL_MS).toBe(3500);
    expect(tracker.isVisible()).toBe(false);
    expect(tracker.getSnapshot()).toEqual({
      activeWidgetId: null,
      visible: false,
      pendingDockWidgetId: null,
    });

    // 侧栏离线时停靠：仅预设 pendingDockWidgetId，不立即停靠
    const offlineDock = tracker.dockWidget('w-preset');
    expect(offlineDock).toEqual({
      widgetId: 'w-preset',
      canvasVisible: false,
      dockedImmediately: false,
    });
    expect(tracker.getSnapshot()).toEqual({
      activeWidgetId: null,
      visible: false,
      pendingDockWidgetId: 'w-preset',
    });

    // 侧栏上报 visible: false 不消费 pendingDockWidgetId
    const offlineHeartbeat = tracker.recordHeartbeat({ activeWidgetId: null, visible: false });
    expect(offlineHeartbeat).toEqual({
      activeWidgetId: null,
      visible: false,
      pendingDockWidgetId: null,
    });
    expect(tracker.getSnapshot().pendingDockWidgetId).toBe('w-preset');

    // 侧栏首次上报 visible: true（此时未切至 w-preset），带回 pendingDockWidgetId 并清空队列
    const hb1 = tracker.recordHeartbeat({ activeWidgetId: 'w-old', visible: true });
    expect(hb1).toEqual({
      activeWidgetId: 'w-preset',
      visible: true,
      pendingDockWidgetId: 'w-preset',
    });
    expect(tracker.isVisible()).toBe(true);
    expect(tracker.getSnapshot().pendingDockWidgetId).toBeNull();

    // TTL 边界：3500ms 内仍在线，3501ms 自动过期为不可见
    nowMs += 3500;
    expect(tracker.isVisible()).toBe(true);
    nowMs += 1;
    expect(tracker.isVisible()).toBe(false);
    expect(tracker.getSnapshot().visible).toBe(false);

    // 重新上线并测试在线秒切
    const hb2 = tracker.recordHeartbeat({ activeWidgetId: 'w-preset', visible: true });
    expect(hb2.visible).toBe(true);
    expect(hb2.pendingDockWidgetId).toBeNull();

    const onlineDock = tracker.dockWidget('w-next');
    expect(onlineDock).toEqual({
      widgetId: 'w-next',
      canvasVisible: true,
      dockedImmediately: true,
    });
    expect(tracker.getSnapshot()).toEqual({
      activeWidgetId: 'w-next',
      visible: true,
      pendingDockWidgetId: 'w-next',
    });

    // Canvas 下一次心跳报告仍在旧 widget，收到 w-next 推送并清空队列
    const hb3 = tracker.recordHeartbeat({ activeWidgetId: 'w-preset', visible: true });
    expect(hb3).toEqual({
      activeWidgetId: 'w-next',
      visible: true,
      pendingDockWidgetId: 'w-next',
    });
    expect(tracker.getSnapshot().pendingDockWidgetId).toBeNull();

    // 上报 visible: false 立刻变为不可见
    tracker.recordHeartbeat({ activeWidgetId: 'w-next', visible: false });
    expect(tracker.isVisible()).toBe(false);
  });

  it('tools/list 严格满足双 Surface 隔离与 4 个 app-only 工具可见性元数据', async () => {
    const pair = await createConnectedPair(dataDir);
    try {
      const { tools } = await pair.client.listTools();
      const byName = new Map(tools.map((t) => [t.name, t]));

      // render_inline_widget 严禁声明 aux_pane 入口
      const inlineTool = byName.get('render_inline_widget');
      expect(inlineTool).toBeDefined();
      expect(inlineTool?._meta).toMatchObject({
        ui: {
          resourceUri: VIEWER_RESOURCE_URI,
          visibility: ['model', 'app'],
        },
      });
      expect(inlineTool?._meta?.['com.google.antigravity/ui']).toBeUndefined();

      // open_sidepane_canvas 声明 aux_pane(Visualize)、全参数可选、readOnlyHint: true
      const canvasTool = byName.get('open_sidepane_canvas');
      expect(canvasTool).toBeDefined();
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

      // 4 个 T4 新增私有工具均为 visibility: ['app'] 且不绑定 resourceUri / aux_pane
      for (const appToolName of [
        'app_list_widgets',
        'app_canvas_presence',
        'app_get_canvas_state',
        'app_dock_to_canvas',
      ]) {
        const tool = byName.get(appToolName);
        expect(tool, `缺少工具 ${appToolName}`).toBeDefined();
        expect(tool?._meta).toMatchObject({
          ui: { visibility: ['app'] },
        });
        expect((tool?._meta?.ui as Record<string, unknown> | undefined)?.resourceUri).toBeUndefined();
        expect(tool?._meta?.['com.google.antigravity/ui']).toBeUndefined();
      }
    } finally {
      await pair.close();
    }
  });

  it('open_sidepane_canvas 完整支持空参（空存储/最近记录/优先消费 pendingDock）、按 widgetId 展开及传新内容刷新并附最多 20 条 recentWidgets', async () => {
    const pair = await createConnectedPair(dataDir);
    try {
      // 1. 存储为空时调用空参 {} 返回默认欢迎态
      const emptyCanvas = await pair.client.callTool({
        name: 'open_sidepane_canvas',
        arguments: {},
      });
      expect(emptyCanvas.isError).not.toBe(true);
      expect(emptyCanvas.structuredContent).toMatchObject({
        surface: 'canvas',
        byteLength: 0,
        hasInitialState: false,
        isDefaultView: true,
        recentWidgets: [],
      });

      // 2. 通过 render_inline_widget 创建 2 个内联 Widget
      const inline1 = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: { title: '内联折线图', html: '<div>INLINE_ONE_SECRET</div>' },
      });
      const id1 = (inline1.structuredContent as { widgetId: string }).widgetId;

      const inline2 = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: { title: '内联柱状图', html: '<div>INLINE_TWO_SECRET</div>' },
      });
      const id2 = (inline2.structuredContent as { widgetId: string }).widgetId;

      // 3. 存储非空且无 pendingDock 时，空参 {} 打开最近一条 Widget（id2）
      const recentCanvas = await pair.client.callTool({
        name: 'open_sidepane_canvas',
        arguments: {},
      });
      expect(recentCanvas.isError).not.toBe(true);
      expect(recentCanvas.structuredContent).toMatchObject({
        widgetId: id2,
        title: '内联柱状图',
        surface: 'canvas',
        isDefaultView: false,
      });
      expect(JSON.stringify(recentCanvas)).not.toContain('INLINE_TWO_SECRET');

      // 4. 预设停靠 id1（此时侧栏未在线），空参 {} 应优先消费 pendingDockWidgetId 打开 id1
      const presetRes = await pair.client.callTool({
        name: 'app_dock_to_canvas',
        arguments: { widgetId: id1 },
      });
      expect(presetRes.isError).not.toBe(true);
      expect(presetRes.structuredContent).toEqual({
        widgetId: id1,
        canvasVisible: false,
        dockedImmediately: false,
      });

      const pendingOpen = await pair.client.callTool({
        name: 'open_sidepane_canvas',
        arguments: {},
      });
      expect(pendingOpen.isError).not.toBe(true);
      expect(pendingOpen.structuredContent).toMatchObject({
        widgetId: id1,
        title: '内联折线图',
        surface: 'canvas',
        isDefaultView: false,
      });

      // pendingDock 已被消费清空，activeWidgetId 更新为 id1
      const stateAfterConsume = await pair.client.callTool({
        name: 'app_get_canvas_state',
        arguments: {},
      });
      expect(stateAfterConsume.structuredContent).toMatchObject({
        activeWidgetId: id1,
        pendingDockWidgetId: null,
      });

      // 5. 传 widgetId 展开已有内联 Widget，不存在则返回 isError: true
      const byId = await pair.client.callTool({
        name: 'open_sidepane_canvas',
        arguments: { widgetId: id2 },
      });
      expect(byId.isError).not.toBe(true);
      expect(byId.structuredContent).toMatchObject({
        widgetId: id2,
        title: '内联柱状图',
        surface: 'canvas',
        isDefaultView: false,
      });

      const missingById = await pair.client.callTool({
        name: 'open_sidepane_canvas',
        arguments: { widgetId: 'does-not-exist-404' },
      });
      expect(missingById.isError).toBe(true);

      // 6. 写入超过 20 个 Widget，验证传新 html/filePath 保存后清除 pendingDock 且 recentWidgets 最多 20 条
      await pair.client.callTool({
        name: 'app_dock_to_canvas',
        arguments: { widgetId: id1 },
      });
      for (let i = 0; i < 21; i += 1) {
        await pair.client.callTool({
          name: 'render_inline_widget',
          arguments: { title: `批量图表 ${i}`, html: `<p>chart-${i}</p>` },
        });
      }

      const canvasFile = path.join(filesDir, 'dashboard.html');
      await fs.writeFile(canvasFile, '<main>CANVAS_FILE_SECRET</main>', 'utf8');
      const freshCanvas = await pair.client.callTool({
        name: 'open_sidepane_canvas',
        arguments: { title: '全屏看板', filePath: canvasFile },
      });
      expect(freshCanvas.isError).not.toBe(true);
      const freshPayload = freshCanvas.structuredContent as {
        widgetId: string;
        title: string;
        surface: string;
        isDefaultView: boolean;
        recentWidgets: WidgetSummary[];
      };
      expect(freshPayload.title).toBe('全屏看板');
      expect(freshPayload.surface).toBe('canvas');
      expect(freshPayload.isDefaultView).toBe(false);
      expect(Array.isArray(freshPayload.recentWidgets)).toBe(true);
      expect(freshPayload.recentWidgets).toHaveLength(20);
      expect(freshPayload.recentWidgets[0]?.widgetId).toBe(freshPayload.widgetId);
      expect(JSON.stringify(freshCanvas)).not.toContain('CANVAS_FILE_SECRET');

      const stateAfterFresh = await pair.client.callTool({
        name: 'app_get_canvas_state',
        arguments: {},
      });
      expect(stateAfterFresh.structuredContent).toMatchObject({
        activeWidgetId: freshPayload.widgetId,
        pendingDockWidgetId: null,
      });
    } finally {
      await pair.close();
    }
  });

  it('app_list_widgets 按 lastAccessedAt 倒序返回摘要与 canvasState，app_canvas_presence 校验 TTL 与 dock 校验', async () => {
    let nowMs = 50_000;
    const pair = await createConnectedPair(dataDir, { now: () => nowMs });
    try {
      const r1 = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: { title: '图 A', html: '<div>A</div>' },
      });
      const idA = (r1.structuredContent as { widgetId: string }).widgetId;

      await new Promise((resolve) => setTimeout(resolve, 10));
      const r2 = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: { title: '图 B', html: '<div>B</div>' },
      });
      const idB = (r2.structuredContent as { widgetId: string }).widgetId;

      await new Promise((resolve) => setTimeout(resolve, 10));
      const r3 = await pair.client.callTool({
        name: 'render_inline_widget',
        arguments: { title: '图 C', html: '<div>C</div>' },
      });
      const idC = (r3.structuredContent as { widgetId: string }).widgetId;

      // 访问 idA 使其 lastAccessedAt 成为最新
      await new Promise((resolve) => setTimeout(resolve, 10));
      await pair.client.callTool({
        name: 'app_get_widget',
        arguments: { widgetId: idA },
      });

      // 上报 Canvas 心跳
      const hb = await pair.client.callTool({
        name: 'app_canvas_presence',
        arguments: { activeWidgetId: idB, visible: true },
      });
      expect(hb.isError).not.toBe(true);
      expect(hb.structuredContent).toEqual({
        activeWidgetId: idB,
        visible: true,
        pendingDockWidgetId: null,
      });

      // app_list_widgets 返回按 lastAccessedAt 倒序：[idA, idC, idB]
      const listed = await pair.client.callTool({
        name: 'app_list_widgets',
        arguments: { limit: 2 },
      });
      expect(listed.isError).not.toBe(true);
      const listPayload = listed.structuredContent as {
        widgets: WidgetSummary[];
        total: number;
        canvasState: { activeWidgetId: string | null; visible: boolean; pendingDockWidgetId: string | null };
      };
      expect(listPayload.total).toBe(3);
      expect(listPayload.widgets.map((w) => w.widgetId)).toEqual([idA, idC]);
      expect(listPayload.canvasState).toEqual({
        activeWidgetId: idB,
        visible: true,
        pendingDockWidgetId: null,
      });

      // 在线时 dock 到 idC：返回 dockedImmediately: true，下一次心跳推送 idC
      const dockOnline = await pair.client.callTool({
        name: 'app_dock_to_canvas',
        arguments: { widgetId: idC },
      });
      expect(dockOnline.isError).not.toBe(true);
      expect(dockOnline.structuredContent).toEqual({
        widgetId: idC,
        canvasVisible: true,
        dockedImmediately: true,
      });

      const hbPush = await pair.client.callTool({
        name: 'app_canvas_presence',
        arguments: { activeWidgetId: idB, visible: true },
      });
      expect(hbPush.structuredContent).toEqual({
        activeWidgetId: idC,
        visible: true,
        pendingDockWidgetId: idC,
      });

      // 超过 3500ms TTL 后自动过期为 visible: false
      nowMs += 3600;
      const expiredState = await pair.client.callTool({
        name: 'app_get_canvas_state',
        arguments: {},
      });
      expect(expiredState.structuredContent).toEqual({
        activeWidgetId: idC,
        visible: false,
        pendingDockWidgetId: null,
      });

      // app_dock_to_canvas 对不存在的 widgetId 返回 isError: true
      const badDock = await pair.client.callTool({
        name: 'app_dock_to_canvas',
        arguments: { widgetId: 'missing-widget-id' },
      });
      expect(badDock.isError).toBe(true);
    } finally {
      await pair.close();
    }
  });
});
