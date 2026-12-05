// @vitest-environment happy-dom
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  AppBridge,
  type McpUiHostCapabilities,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps/app-bridge';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVisualizeServer } from '../src/server/server.js';
import type { AgyVizBridge } from '../src/viewer/bridge.js';
import { createViewerChrome } from '../src/viewer/chrome.js';
import { exportWidgetHtml } from '../src/viewer/export-html.js';
import { createViewerApp, type ViewerCanvasSyncOptions, type ViewerController } from '../src/viewer/main.js';
import { createThemeController } from '../src/viewer/theme.js';

function configureHappyDomForIframeScripts(): void {
  const happySettings = (
    window as unknown as { happyDOM?: { settings?: Record<string, unknown> } }
  ).happyDOM?.settings;
  if (happySettings) {
    happySettings.enableJavaScriptEvaluation = true;
    happySettings.enableIframePageLoading = true;
    happySettings.disableErrorCapturing = false;
    happySettings.handleDisabledFileLoadingAsSuccess = true;
    happySettings.suppressInsecureJavaScriptEnvironmentWarning = true;
  }
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('等待异步条件超时');
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

interface RecordedRequest {
  method: string;
  params?: Record<string, unknown>;
}

interface TestViewerHarness {
  root: HTMLDivElement;
  hostBridge: AppBridge;
  controller: ViewerController;
  recordedRequests: RecordedRequest[];
  sizeNotifications: Array<{ width?: number; height?: number }>;
  close(): Promise<void>;
}

async function mountTestViewer(
  mcpClient: Client,
  options: {
    displayMode: 'inline' | 'fullscreen';
    theme?: 'light' | 'dark';
    hostCapabilities?: McpUiHostCapabilities;
    canvasSyncOptions?: ViewerCanvasSyncOptions;
  },
): Promise<TestViewerHarness> {
  const [hostTransport, viewerTransport] = InMemoryTransport.createLinkedPair();
  const recordedRequests: RecordedRequest[] = [];
  const sizeNotifications: Array<{ width?: number; height?: number }> = [];

  const origSend = viewerTransport.send.bind(viewerTransport);
  viewerTransport.send = async (
    message: JSONRPCMessage,
    sendOpts?: Parameters<typeof origSend>[1],
  ) => {
    if ('method' in message && typeof message.method === 'string') {
      const params = (message as { params?: Record<string, unknown> }).params;
      recordedRequests.push({ method: message.method, params });
      if (message.method === 'ui/notifications/size-changed' && params) {
        sizeNotifications.push({
          width: typeof params.width === 'number' ? params.width : undefined,
          height: typeof params.height === 'number' ? params.height : undefined,
        });
      }
    }
    return origSend(message, sendOpts);
  };

  const hostBridge = new AppBridge(
    mcpClient,
    { name: 'review-fix-host', version: '1.0.0' },
    options.hostCapabilities ?? {
      serverTools: {},
      openLinks: {},
      message: { text: {} },
      updateModelContext: { text: {} },
    },
    {
      hostContext: {
        theme: options.theme ?? 'dark',
        displayMode: options.displayMode,
      } as McpUiHostContext,
    },
  );

  let initialized = false;
  hostBridge.oninitialized = () => {
    initialized = true;
  };
  hostBridge.onmessage = async () => ({ isError: false });

  const root = document.createElement('div');
  root.id = 'agy-viewer-root';
  document.body.appendChild(root);

  await hostBridge.connect(hostTransport);
  const controller = await createViewerApp({
    root,
    transport: viewerTransport,
    autoResize: false,
    canvasSyncOptions: options.canvasSyncOptions,
  });
  await waitForCondition(() => initialized);

  return {
    root,
    hostBridge,
    controller,
    recordedRequests,
    sizeNotifications,
    async close() {
      await controller.destroy();
      await hostBridge.close();
      root.remove();
    },
  };
}

describe('Code Review 回归测试（Bug 1–5、Spec 遗漏与术语规范）', () => {
  let tmpRoot: string;
  let dataDir: string;

  beforeEach(async () => {
    configureHappyDomForIframeScripts();
    document.body.innerHTML = '';
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-visualize-review-fixes-'));
    dataDir = path.join(tmpRoot, 'data');
    await fs.mkdir(dataDir, { recursive: true });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 40 });
  });

  it('Bug 1：open_sidepane_canvas 直传 html 时在 ontoolresult 必须按 canvas 权威表面与真实 widgetId 重挂，不能卡死在 inline 限高', async () => {
    const server = createVisualizeServer({ dataDir });
    const mcpClient = new Client({ name: 'review-fix-bug1', version: '0.1.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    const viewer = await mountTestViewer(mcpClient, {
      displayMode: 'fullscreen',
      canvasSyncOptions: { heartbeatIntervalMs: 5000 },
    });

    try {
      const canvasHtml = `<!doctype html>
<html>
  <body>
    <div id="probe"></div>
    <script>
      window.__syncBoot = {
        surface: window.agyViz && window.agyViz.surface,
        widgetId: window.agyViz && window.agyViz.widgetId,
      };
      document.getElementById('probe').textContent =
        window.__syncBoot.surface + ':' + window.__syncBoot.widgetId;
    </script>
  </body>
</html>`;

      const toolResult = await mcpClient.callTool({
        name: 'open_sidepane_canvas',
        arguments: {
          title: '全高架构画布',
          html: canvasHtml,
        },
      });
      const widgetId = (toolResult.structuredContent as { widgetId: string }).widgetId;

      // 模拟宿主先派发 ontoolinput（此时 Viewer 尚不知 surface 为 canvas 与真实 widgetId），随后派发 ontoolresult
      await viewer.hostBridge.sendToolInput({
        arguments: {
          title: '全高架构画布',
          html: canvasHtml,
        },
      });
      await viewer.hostBridge.sendToolResult(
        toolResult as Parameters<AppBridge['sendToolResult']>[0],
      );

      await waitForCondition(() => {
        const iframe = viewer.root.querySelector('iframe');
        return iframe?.contentDocument?.getElementById('probe')?.textContent === `canvas:${widgetId}`;
      });

      const iframe = viewer.root.querySelector('iframe') as HTMLIFrameElement;
      const frameWin = iframe.contentWindow as unknown as Window & {
        agyViz?: AgyVizBridge;
        __syncBoot?: { surface: string; widgetId: string };
      };

      expect(frameWin.__syncBoot).toEqual({
        surface: 'canvas',
        widgetId,
      });
      expect(frameWin.agyViz?.surface).toBe('canvas');
      expect(frameWin.agyViz?.widgetId).toBe(widgetId);
      expect(iframe.style.height).toBe('100%');

      // 发送 > 800px 的 resize 消息，Canvas 模式下不得被锁死在 inline 限高像素值
      const frame = viewer.controller.getCurrentFrame()!;
      window.postMessage(
        { type: 'agy-viz:frame-resize', frameId: frame.frameId, height: 1400 },
        '*',
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(iframe.style.height).toBe('100%');
    } finally {
      await viewer.close();
      await mcpClient.close();
      await server.close();
    }
  });

  it('Bug 2：历史切换与停靠切换至无状态 Widget 时必须清空前一个 Widget 的状态与描述，杜绝串台', async () => {
    const server = createVisualizeServer({ dataDir });
    const mcpClient = new Client({ name: 'review-fix-bug2', version: '0.1.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    const viewer = await mountTestViewer(mcpClient, {
      displayMode: 'fullscreen',
      canvasSyncOptions: { heartbeatIntervalMs: 80, heartbeatRafTimeoutMs: 40 },
    });

    try {
      const htmlA = `<!doctype html><html><body><div id="out"></div><script>
        window.__seenState = window.agyViz.initialState;
        document.getElementById('out').textContent = 'A:' + JSON.stringify(window.agyViz.initialState);
      </script></body></html>`;
      const htmlB = `<!doctype html><html><body><div id="out"></div><script>
        window.__seenState = window.agyViz.initialState;
        document.getElementById('out').textContent = 'B:' + String(window.agyViz.initialState);
      </script></body></html>`;
      const htmlC = `<!doctype html><html><body><div id="out"></div><script>
        window.__seenState = window.agyViz.initialState;
        document.getElementById('out').textContent = 'C:' + String(window.agyViz.initialState);
      </script></body></html>`;

      // 先创建无状态的 Widget B 与 Widget C，再在侧栏打开带状态与描述的 Widget A
      const resB = await mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: { title: '无状态图表 B', html: htmlB },
      });
      const idB = (resB.structuredContent as { widgetId: string }).widgetId;

      const resC = await mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: { title: '无状态停靠 C', html: htmlC },
      });
      const idC = (resC.structuredContent as { widgetId: string }).widgetId;

      const resA = await mcpClient.callTool({
        name: 'open_sidepane_canvas',
        arguments: {
          title: '有状态看板 A',
          description: '专属描述 A',
          html: htmlA,
          initialState: { secretTab: 'alpha', count: 42 },
        },
      });
      const idA = (resA.structuredContent as { widgetId: string }).widgetId;

      await viewer.hostBridge.sendToolInput({
        arguments: {
          title: '有状态看板 A',
          description: '专属描述 A',
          html: htmlA,
          initialState: { secretTab: 'alpha', count: 42 },
        },
      });
      await viewer.hostBridge.sendToolResult(resA as Parameters<AppBridge['sendToolResult']>[0]);

      await waitForCondition(() => {
        const iframe = viewer.root.querySelector('iframe');
        return Boolean(iframe?.contentDocument?.getElementById('out')?.textContent?.startsWith('A:'));
      });
      const titleEl = viewer.root.querySelector('.agy-viz-title') as HTMLElement;
      expect(titleEl.title).toBe('专属描述 A');

      // 1. 通过历史下拉切换到无状态、无描述的 Widget B
      const selectEl = viewer.root.querySelector(
        'select[data-role="history-select"]',
      ) as HTMLSelectElement;
      await waitForCondition(() =>
        Array.from(selectEl.options).some((opt) => opt.value === idB),
      );
      selectEl.value = idB;
      selectEl.dispatchEvent(new Event('change'));

      await waitForCondition(() => {
        const iframe = viewer.root.querySelector('iframe');
        return iframe?.contentDocument?.getElementById('out')?.textContent === 'B:undefined';
      });
      const frameWinB = viewer.root.querySelector('iframe')?.contentWindow as unknown as Window & {
        agyViz?: AgyVizBridge;
        __seenState?: unknown;
      };
      expect(frameWinB.__seenState).toBeUndefined();
      expect(frameWinB.agyViz?.initialState).toBeUndefined();
      expect(titleEl.getAttribute('title')).toBeNull();

      // 2. 切回 Widget A 拿到状态后，再通过 onDockRequest（服务端 app_dock_to_canvas）切到无状态的 Widget C
      selectEl.value = idA;
      selectEl.dispatchEvent(new Event('change'));
      await waitForCondition(() => {
        const iframe = viewer.root.querySelector('iframe');
        return Boolean(iframe?.contentDocument?.getElementById('out')?.textContent?.startsWith('A:'));
      });
      expect(titleEl.title).toBe('专属描述 A');

      // 标记侧栏心跳在线后发起 dock 到 C
      await mcpClient.callTool({
        name: 'app_canvas_presence',
        arguments: { activeWidgetId: idA, visible: true },
      });
      await mcpClient.callTool({
        name: 'app_dock_to_canvas',
        arguments: { widgetId: idC },
      });

      await waitForCondition(() => {
        const iframe = viewer.root.querySelector('iframe');
        return iframe?.contentDocument?.getElementById('out')?.textContent === 'C:undefined';
      });
      const frameWinC = viewer.root.querySelector('iframe')?.contentWindow as unknown as Window & {
        agyViz?: AgyVizBridge;
        __seenState?: unknown;
      };
      expect(frameWinC.__seenState).toBeUndefined();
      expect(frameWinC.agyViz?.initialState).toBeUndefined();
      expect(titleEl.getAttribute('title')).toBeNull();
    } finally {
      await viewer.close();
      await mcpClient.close();
      await server.close();
    }
  });

  it('Bug 3：主题广播隔离单回调异常、帧销毁/重挂退订旧监听，且 window.agyViz 不暴露内部 updateMeta/dispose', async () => {
    // 3a. themeController 广播异常隔离
    const themeCtrl = createThemeController('dark');
    const received: string[] = [];
    themeCtrl.subscribe(() => {
      throw new Error('模拟故障监听器');
    });
    themeCtrl.subscribe((state) => {
      received.push(state.theme);
    });
    expect(() => themeCtrl.updateFromHostContext({ theme: 'light' })).not.toThrow();
    expect(received).toEqual(['light']);

    // 3b. Viewer 重挂时退订旧 iframe 的 onThemeChange，且 window.agyViz 不含 updateMeta / dispose
    const server = createVisualizeServer({ dataDir });
    const mcpClient = new Client({ name: 'review-fix-bug3', version: '0.1.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    const viewer = await mountTestViewer(mcpClient, {
      displayMode: 'inline',
      theme: 'dark',
    });

    try {
      const html1 = `<!doctype html><html><body><div id="f1"></div><script>
        window.__receivedThemes = [];
        window.agyViz.onThemeChange(function(t) {
          window.__receivedThemes.push('frame1:' + t);
          throw new Error('frame1 回调抛错不应阻断后续帧');
        });
        document.getElementById('f1').textContent = 'READY1';
      </script></body></html>`;

      const res1 = await mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: { title: '主题帧 1', html: html1 },
      });
      await viewer.hostBridge.sendToolInput({
        arguments: { title: '主题帧 1', html: html1 },
      });
      await viewer.hostBridge.sendToolResult(res1 as Parameters<AppBridge['sendToolResult']>[0]);

      await waitForCondition(() => {
        const iframe = viewer.root.querySelector('iframe');
        return iframe?.contentDocument?.getElementById('f1')?.textContent === 'READY1';
      });

      const frame1Win = viewer.root.querySelector('iframe')?.contentWindow as unknown as Window & {
        agyViz?: AgyVizBridge & Record<string, unknown>;
        __receivedThemes?: string[];
      };
      const bridge1 = frame1Win?.agyViz;
      expect(bridge1).toBeDefined();
      expect('updateMeta' in bridge1!).toBe(false);
      expect('dispose' in bridge1!).toBe(false);
      expect(bridge1?.updateMeta).toBeUndefined();
      expect(bridge1?.dispose).toBeUndefined();

      const externalLog: string[] = [];
      bridge1!.onThemeChange((t) => {
        externalLog.push(`bridge1:${t}`);
      });

      // 重挂为新帧 html2
      const html2 = `<!doctype html><html><body><div id="f2"></div><script>
        window.__receivedThemes = [];
        window.agyViz.onThemeChange(function(t) {
          window.__receivedThemes.push('frame2:' + t);
        });
        document.getElementById('f2').textContent = 'READY2';
      </script></body></html>`;

      const res2 = await mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: { title: '主题帧 2', html: html2 },
      });
      await viewer.hostBridge.sendToolInput({
        arguments: { title: '主题帧 2', html: html2 },
      });
      await viewer.hostBridge.sendToolResult(res2 as Parameters<AppBridge['sendToolResult']>[0]);

      await waitForCondition(() => {
        const iframe = viewer.root.querySelector('iframe');
        return iframe?.contentDocument?.getElementById('f2')?.textContent === 'READY2';
      });

      const frame2Win = viewer.root.querySelector('iframe')?.contentWindow as unknown as Window & {
        agyViz?: AgyVizBridge;
        __receivedThemes?: string[];
      };
      frame2Win.agyViz!.onThemeChange((t) => {
        externalLog.push(`bridge2:${t}`);
      });

      // 切换主题：旧帧 frame1 与 bridge1 均已被 dispose 彻底退订，只有 frame2 / bridge2 收到
      viewer.controller.themeController.updateFromHostContext({ theme: 'light' });
      expect(frame1Win.__receivedThemes).toEqual([]);
      expect(frame2Win.__receivedThemes).toEqual(['frame2:light']);
      expect(externalLog).toEqual(['bridge2:light']);
    } finally {
      await viewer.close();
      await mcpClient.close();
      await server.close();
    }
  });

  it('Bug 4：短卡片（150-220px）弹出确认浮层时支持滚动并通知宿主撑高至 >=260px，关闭后恢复原高度', async () => {
    const server = createVisualizeServer({ dataDir });
    const mcpClient = new Client({ name: 'review-fix-bug4', version: '0.1.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    const viewer = await mountTestViewer(mcpClient, {
      displayMode: 'inline',
      canvasSyncOptions: { pollIntervalMs: 80, gracePeriodMs: 300 },
    });

    try {
      const shortHtml = '<div style="height:120px">SHORT_WIDGET</div>';
      const res = await mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: { title: '矮卡片', html: shortHtml, maxHeight: 200 },
      });
      await viewer.hostBridge.sendToolInput({
        arguments: { title: '矮卡片', html: shortHtml, maxHeight: 200 },
      });
      await viewer.hostBridge.sendToolResult(res as Parameters<AppBridge['sendToolResult']>[0]);
      await waitForCondition(() => viewer.controller.getCurrentFrame() !== null);

      const frame = viewer.controller.getCurrentFrame()!;
      // 模拟短卡片上报高度 150px（含顶栏总高约 150-186px）
      window.postMessage(
        { type: 'agy-viz:frame-resize', frameId: frame.frameId, height: 150 },
        '*',
      );
      await waitForCondition(() => viewer.sizeNotifications.length > 0);
      const originalInlineHeight =
        viewer.sizeNotifications[viewer.sizeNotifications.length - 1]!.height!;
      expect(originalInlineHeight).toBeLessThan(260);

      // 检查样式表包含 .agy-viz-modal-backdrop 的 overflow-y: auto
      const styleText = document.getElementById('agy-viz-chrome-styles')?.textContent ?? '';
      expect(styleText).toMatch(/\.agy-viz-modal-backdrop[\s\S]*overflow-y\s*:\s*auto/);

      // 点击「在侧栏打开」触发确认浮层
      const beforeOpenCount = viewer.sizeNotifications.length;
      const openBtn = viewer.root.querySelector(
        'button[data-action="open-in-canvas"]',
      ) as HTMLButtonElement;
      openBtn.click();

      const overlay = viewer.root.querySelector(
        '[data-role="dock-confirm-overlay"]',
      ) as HTMLElement;
      await waitForCondition(() => !overlay.hidden);
      expect(overlay.classList.contains('agy-viz-modal-backdrop')).toBe(true);

      await waitForCondition(() => viewer.sizeNotifications.length > beforeOpenCount);
      const expandedHeight =
        viewer.sizeNotifications[viewer.sizeNotifications.length - 1]!.height!;
      expect(expandedHeight).toBeGreaterThanOrEqual(260);

      // 取消关闭浮层后恢复原高度
      const beforeCancelCount = viewer.sizeNotifications.length;
      const cancelBtn = viewer.root.querySelector(
        'button[data-action="cancel-dock-confirm"]',
      ) as HTMLButtonElement;
      cancelBtn.click();

      await waitForCondition(() => overlay.hidden);
      await waitForCondition(() => viewer.sizeNotifications.length > beforeCancelCount);
      const restoredHeight =
        viewer.sizeNotifications[viewer.sizeNotifications.length - 1]!.height!;
      expect(restoredHeight).toBe(originalInlineHeight);
    } finally {
      await viewer.close();
      await mcpClient.close();
      await server.close();
    }
  });

  it('Bug 5 & Spec 遗漏：WidgetHandle 含 truncated:false、错误横幅有「查看源码」按钮、收起重置源码按钮文案、分块加载期间不误报 activeWidgetId:null', async () => {
    const server = createVisualizeServer({ dataDir });
    const mcpClient = new Client({ name: 'review-fix-bug5', version: '0.1.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    // 5a. WidgetHandle 均含 truncated: false
    const inlineRes = await mcpClient.callTool({
      name: 'render_inline_widget',
      arguments: { title: 'Handle 校验', html: '<div>HANDLE_OK</div>' },
    });
    expect(inlineRes.structuredContent).toMatchObject({
      surface: 'inline',
      truncated: false,
    });

    const canvasRes = await mcpClient.callTool({
      name: 'open_sidepane_canvas',
      arguments: { title: 'Canvas Handle 校验', html: '<div>CANVAS_OK</div>' },
    });
    expect(canvasRes.structuredContent).toMatchObject({
      surface: 'canvas',
      truncated: false,
    });

    // 5b. chrome 错误横幅包含「查看源码」按钮 + setDockedState(true) 复位源码按钮文案 + .agy-viz-viewer 规范类名
    const chromeRoot = document.createElement('div');
    document.body.appendChild(chromeRoot);
    const chrome = createViewerChrome(chromeRoot, { title: '错误与源码测试', surface: 'inline' });
    expect(chromeRoot.querySelector('.agy-viz-viewer')).not.toBeNull();
    expect(chromeRoot.querySelector('.agy-viz-shell')).toBeNull();

    chrome.setSourceCode('<div>SOURCE_FOR_ERROR</div>');
    chrome.showError({ kind: 'runtime', message: 'ReferenceError: x is not defined' });

    const viewSourceBtn = chrome.errorSlot.querySelector(
      'button[data-action="view-error-source"]',
    ) as HTMLButtonElement | null;
    expect(viewSourceBtn).not.toBeNull();
    expect(viewSourceBtn?.textContent).toContain('查看源码');
    expect(chrome.isSourceVisible()).toBe(false);

    viewSourceBtn!.click();
    expect(chrome.isSourceVisible()).toBe(true);

    const toggleSourceBtn = chromeRoot.querySelector(
      'button[data-action="toggle-source"]',
    ) as HTMLButtonElement;
    expect(toggleSourceBtn.textContent).toBe('收起源码');

    // 收起到侧栏后再恢复内联，按钮文案应已同步复位为「源码」
    chrome.setDockedState(true);
    chrome.setDockedState(false);
    expect(chrome.isSourceVisible()).toBe(false);
    expect(toggleSourceBtn.textContent).toBe('源码');
    expect(toggleSourceBtn.getAttribute('aria-pressed')).toBe('false');
    chrome.dispose();
    chromeRoot.remove();

    // 5c. 大文件分块拉取期间（currentRawHtml 尚未就绪但已有非 pending widgetId 且非默认欢迎页），心跳仍上报真实 activeWidgetId
    const slowViewer = await mountTestViewer(mcpClient, {
      displayMode: 'fullscreen',
      canvasSyncOptions: { heartbeatIntervalMs: 40, heartbeatRafTimeoutMs: 25 },
    });

    try {
      const targetWidgetId = (inlineRes.structuredContent as { widgetId: string }).widgetId;
      let releaseFetch!: () => void;
      const fetchBlocked = new Promise<void>((resolve) => {
        releaseFetch = resolve;
      });
      let fetchStarted = false;

      const origCallTool = slowViewer.controller.app.callServerTool.bind(slowViewer.controller.app);
      vi.spyOn(slowViewer.controller.app, 'callServerTool').mockImplementation(async (params) => {
        if (params.name === 'app_get_widget') {
          fetchStarted = true;
          await fetchBlocked;
        }
        return origCallTool(params);
      });

      const openByIdRes = await mcpClient.callTool({
        name: 'open_sidepane_canvas',
        arguments: { widgetId: targetWidgetId },
      });

      await slowViewer.hostBridge.sendToolInput({
        arguments: { widgetId: targetWidgetId },
      });
      await slowViewer.hostBridge.sendToolResult(
        openByIdRes as Parameters<AppBridge['sendToolResult']>[0],
      );

      await waitForCondition(() => fetchStarted);

      // 触发一次心跳并等待上报记录：拉取阻塞期间上报的 activeWidgetId 必须是 targetWidgetId 而非 null
      await waitForCondition(() =>
        slowViewer.recordedRequests.some(
          (r) =>
            r.method === 'tools/call' &&
            r.params?.name === 'app_canvas_presence' &&
            (r.params?.arguments as { activeWidgetId?: string | null } | undefined)
              ?.activeWidgetId === targetWidgetId,
        ),
      );

      // 不允许在拉取目标 Widget 期间上报 activeWidgetId: null（默认欢迎态除外）
      const presenceCallsDuringFetch = slowViewer.recordedRequests.filter(
        (r) => r.method === 'tools/call' && r.params?.name === 'app_canvas_presence',
      );
      expect(
        presenceCallsDuringFetch.some(
          (r) =>
            (r.params?.arguments as { activeWidgetId?: string | null } | undefined)
              ?.activeWidgetId === targetWidgetId,
        ),
      ).toBe(true);
      expect(
        presenceCallsDuringFetch.every(
          (r) =>
            (r.params?.arguments as { activeWidgetId?: string | null } | undefined)
              ?.activeWidgetId !== null,
        ),
      ).toBe(true);

      releaseFetch();
      await waitForCondition(() => slowViewer.controller.getCurrentFrame() !== null);

      // 5d. 默认欢迎态（isDefaultView: true）下心跳应上报 activeWidgetId: null，且句柄含 truncated: false
      const emptyDir = path.join(tmpRoot, 'empty-data');
      await fs.mkdir(emptyDir, { recursive: true });
      const emptyServer = createVisualizeServer({ dataDir: emptyDir });
      const emptyClient = new Client({ name: 'review-fix-bug5-empty', version: '0.1.0' });
      const [ecT, esT] = InMemoryTransport.createLinkedPair();
      await Promise.all([emptyServer.connect(esT), emptyClient.connect(ecT)]);
      const defaultViewer = await mountTestViewer(emptyClient, {
        displayMode: 'fullscreen',
        canvasSyncOptions: { heartbeatIntervalMs: 40, heartbeatRafTimeoutMs: 25 },
      });
      try {
        const defaultRes = await emptyClient.callTool({
          name: 'open_sidepane_canvas',
          arguments: {},
        });
        expect(defaultRes.structuredContent).toMatchObject({
          surface: 'canvas',
          isDefaultView: true,
          truncated: false,
        });
        await defaultViewer.hostBridge.sendToolResult(
          defaultRes as Parameters<AppBridge['sendToolResult']>[0],
        );
        await waitForCondition(() =>
          defaultViewer.recordedRequests.some(
            (r) =>
              r.method === 'tools/call' &&
              r.params?.name === 'app_canvas_presence' &&
              (r.params?.arguments as { activeWidgetId?: string | null } | undefined)
                ?.activeWidgetId === null,
          ),
        );
      } finally {
        await defaultViewer.close();
        await emptyClient.close();
        await emptyServer.close();
      }
    } finally {
      await slowViewer.close();
      await mcpClient.close();
      await server.close();
    }
  });

  it('R2-Bug 1：确认浮层主按钮使用高对比度 --primary / --primary-foreground 变量，浅色/暗色主题均清晰可读', () => {
    const lightTheme = createThemeController('light');
    lightTheme.updateFromHostContext({ theme: 'light' });
    const lightVars = lightTheme.getState().variables;
    expect(lightVars['--primary']).toBe('#2563eb');
    expect(lightVars['--primary-foreground']).toBe('#ffffff');

    const darkTheme = createThemeController('dark');
    darkTheme.updateFromHostContext({ theme: 'dark' });
    const darkVars = darkTheme.getState().variables;
    expect(darkVars['--primary']).toBe('#60a5fa');
    expect(darkVars['--primary-foreground']).toBe('#0f172a');

    const chromeRoot = document.createElement('div');
    document.body.appendChild(chromeRoot);
    const chrome = createViewerChrome(chromeRoot, { title: '主按钮对比度校验', surface: 'inline' });
    try {
      const styleText = document.getElementById('agy-viz-chrome-styles')?.textContent ?? '';
      const primaryRuleMatch = styleText.match(/\.agy-viz-btn-primary\s*\{([^}]*)\}/);
      expect(primaryRuleMatch).not.toBeNull();
      const primaryRule = primaryRuleMatch![1] ?? '';

      // 严禁继续使用极浅半透明 --color-background-info 作为主按钮背景
      expect(primaryRule).not.toContain('--color-background-info');
      expect(primaryRule).toMatch(/background\s*:\s*var\(--primary\s*,/);
      expect(primaryRule).toMatch(/color\s*:\s*var\(--primary-foreground\s*,/);
      expect(primaryRule).toMatch(/border-color\s*:\s*var\(--primary\s*,/);
    } finally {
      chrome.dispose();
      chromeRoot.remove();
    }
  });

  it('R2-Bug 2：无 initialState 但调用过 saveState 的 Widget，在权威重挂时仍完整恢复持久化状态并更新元数据', async () => {
    const server = createVisualizeServer({ dataDir });
    const mcpClient = new Client({ name: 'review-r2-bug2', version: '0.1.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    const viewer = await mountTestViewer(mcpClient, {
      displayMode: 'inline',
      canvasSyncOptions: { heartbeatIntervalMs: 5000 },
    });

    try {
      const htmlV1 = `<!doctype html><html><body><div id="v1"></div><script>
        document.getElementById('v1').textContent = String(window.agyViz.initialState);
      </script></body></html>`;

      // 1. 首次创建时不传 initialState（hasInitialState 初始为 false）
      const renderRes = await mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '无初始状态持久化卡片',
          html: htmlV1,
        },
      });
      const widgetId = (renderRes.structuredContent as { widgetId: string }).widgetId;
      expect((renderRes.structuredContent as { hasInitialState: boolean }).hasInitialState).toBe(false);

      await viewer.hostBridge.sendToolInput({
        arguments: { title: '无初始状态持久化卡片', html: htmlV1 },
      });
      await viewer.hostBridge.sendToolResult(renderRes as Parameters<AppBridge['sendToolResult']>[0]);
      await waitForCondition(() => {
        const f = viewer.root.querySelector('iframe');
        return f?.contentDocument?.getElementById('v1')?.textContent === 'undefined';
      });

      // 2. 通过 window.agyViz.saveState() 保存交互状态
      const bridge1 = (
        viewer.root.querySelector('iframe')?.contentWindow as unknown as { agyViz: AgyVizBridge }
      ).agyViz;
      const saveRes = await bridge1.saveState({ savedStep: 77, note: 'user-edited' });
      expect(saveRes).toMatchObject({ ok: true, widgetId });

      // 验证服务端记录元数据已同步更新（open_sidepane_canvas 重挂时 hasInitialState 一致）
      const htmlV2 = `<!doctype html><html><body><div id="v2"></div><script>
        window.__remountState = window.agyViz.initialState;
        document.getElementById('v2').textContent =
          window.agyViz.surface + ':' + JSON.stringify(window.agyViz.initialState);
      </script></body></html>`;
      const canvasRes = await mcpClient.callTool({
        name: 'open_sidepane_canvas',
        arguments: {
          widgetId,
          title: '侧栏重挂恢复状态',
          html: htmlV2,
        },
      });
      expect(canvasRes.structuredContent).toMatchObject({
        widgetId,
        surface: 'canvas',
        hasInitialState: true,
      });

      // 3a. 模拟 ontoolinput 尚未携带 widgetId（或权威 surface/widgetId 变化触发权威重挂）
      await viewer.hostBridge.sendToolInput({
        arguments: {
          title: '侧栏重挂恢复状态',
          html: htmlV2,
        },
      });
      // 同时验证即使 structuredContent 未标注 hasInitialState: true，权威重挂仍主动拉取持久化状态
      const resWithoutFlag = {
        ...canvasRes,
        structuredContent: {
          ...(canvasRes.structuredContent as Record<string, unknown>),
          hasInitialState: false,
        },
      };
      await viewer.hostBridge.sendToolResult(
        resWithoutFlag as Parameters<AppBridge['sendToolResult']>[0],
      );

      await waitForCondition(() => {
        const f = viewer.root.querySelector('iframe');
        const txt = f?.contentDocument?.getElementById('v2')?.textContent ?? '';
        return txt.startsWith('canvas:');
      });

      const frameWinV2 = viewer.root.querySelector('iframe')?.contentWindow as unknown as {
        agyViz?: AgyVizBridge;
        __remountState?: unknown;
      };
      expect(frameWinV2.__remountState).toEqual({ savedStep: 77, note: 'user-edited' });
      expect(frameWinV2.agyViz?.initialState).toEqual({ savedStep: 77, note: 'user-edited' });

      // 3b. 另设另一张无初始状态但 saveState 过的卡片，在 pendingInputMount 尚未结束时立即收到 ontoolresult 触发重挂，仍完整恢复
      const seed2Res = await mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: { title: '竞态重挂卡片', html: '<div>seed2</div>' },
      });
      const widgetId2 = (seed2Res.structuredContent as { widgetId: string }).widgetId;
      await mcpClient.callTool({
        name: 'app_save_state',
        arguments: { widgetId: widgetId2, state: { step: 88, source: 'pending-remount' } },
      });

      const htmlV3 = `<!doctype html><html><body><div id="v3"></div><script>
        window.__runsV3 = (window.__runsV3 || 0) + 1;
        document.getElementById('v3').textContent =
          window.agyViz.surface + ':' + window.__runsV3 + ':' + JSON.stringify(window.agyViz.initialState);
      </script></body></html>`;
      const canvas2Res = await mcpClient.callTool({
        name: 'open_sidepane_canvas',
        arguments: { widgetId: widgetId2, title: '竞态侧栏重挂', html: htmlV3 },
      });

      // 新建 inline Viewer 模拟在 pendingInputMount 未完成时收到权威 canvas result
      const viewer2 = await mountTestViewer(mcpClient, {
        displayMode: 'inline',
        canvasSyncOptions: { heartbeatIntervalMs: 5000 },
      });
      try {
        await viewer2.hostBridge.sendToolInput({
          arguments: { widgetId: widgetId2, title: '竞态侧栏重挂', html: htmlV3 },
        });
        await viewer2.hostBridge.sendToolResult(
          canvas2Res as Parameters<AppBridge['sendToolResult']>[0],
        );
        await waitForCondition(() => {
          const f = viewer2.root.querySelector('iframe');
          const txt = f?.contentDocument?.getElementById('v3')?.textContent ?? '';
          return txt.includes('pending-remount');
        });
        const frameV3 = viewer2.root.querySelector('iframe') as HTMLIFrameElement;
        expect(frameV3.contentDocument?.getElementById('v3')?.textContent).toBe(
          'canvas:1:{"step":88,"source":"pending-remount"}',
        );
      } finally {
        await viewer2.close();
      }
    } finally {
      await viewer.close();
      await mcpClient.close();
      await server.close();
    }
  });

  it('R2-Bug 3：ontoolresult({ isError: true }) 立即取消异步预挂载，防止错误横幅被晚到的 loadPersistedWidgetState 擦除', async () => {
    const server = createVisualizeServer({ dataDir });
    const mcpClient = new Client({ name: 'review-r2-bug3', version: '0.1.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    const viewer = await mountTestViewer(mcpClient, {
      displayMode: 'inline',
    });

    try {
      const seedRes = await mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '已有卡片',
          html: '<div id="seed">SEED</div>',
          initialState: { count: 1 },
        },
      });
      const widgetId = (seedRes.structuredContent as { widgetId: string }).widgetId;

      let releaseLoadState!: () => void;
      const loadStateBlocked = new Promise<void>((resolve) => {
        releaseLoadState = resolve;
      });
      let loadStateCalled = false;

      const origCallTool = viewer.controller.app.callServerTool.bind(viewer.controller.app);
      vi.spyOn(viewer.controller.app, 'callServerTool').mockImplementation(async (params) => {
        if (params.name === 'app_load_state') {
          loadStateCalled = true;
          await loadStateBlocked;
        }
        return origCallTool(params);
      });

      // 1. ontoolinput 带已知 widgetId 与 html 触发异步预加载 app_load_state
      await viewer.hostBridge.sendToolInput({
        arguments: {
          widgetId,
          title: '即将失败的重渲染',
          html: '<div id="ghost">GHOST_MOUNT_SHOULD_BE_CANCELLED</div>',
        },
      });
      await waitForCondition(() => loadStateCalled);

      // 2. 在 app_load_state 返回前，服务端先返回 isError: true
      await viewer.hostBridge.sendToolResult({
        isError: true,
        content: [{ type: 'text', text: '服务端拒绝：模拟执行出错' }],
      });
      await waitForCondition(() => !viewer.controller.chrome.errorSlot.hidden);
      expect(viewer.controller.chrome.errorSlot.textContent).toContain('服务端拒绝：模拟执行出错');

      // 3. 此时异步 app_load_state 才迟到返回，绝不能触发 mountSource 清除错误横幅
      releaseLoadState();
      await new Promise((resolve) => setTimeout(resolve, 60));

      expect(viewer.controller.chrome.errorSlot.hidden).toBe(false);
      expect(viewer.controller.chrome.errorSlot.textContent).toContain('服务端拒绝：模拟执行出错');
      const iframe = viewer.root.querySelector('iframe');
      expect(iframe?.contentDocument?.getElementById('ghost') ?? null).toBeNull();
    } finally {
      await viewer.close();
      await mcpClient.close();
      await server.close();
    }
  });

  it('R2-Bug 4：exportWidgetHtml 触发下载后延迟释放 Blob URL，避免同步 revokeObjectURL 竞态', async () => {
    vi.useFakeTimers();
    try {
      const revokedUrls: string[] = [];
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      const res = await exportWidgetHtml({
        title: '延迟撤销测试',
        rawHtml: '<div>EXPORT_BODY</div>',
        theme: { theme: 'light', variables: {} },
        urlApi: {
          createObjectURL: () => 'blob:agy-viz-delayed-1',
          revokeObjectURL: (url: string) => {
            revokedUrls.push(url);
          },
        },
      });

      expect(res.ok).toBe(true);
      expect(res.method).toBe('download');
      expect(clickSpy).toHaveBeenCalledTimes(1);
      // 刚返回时绝不能同步撤销
      expect(revokedUrls).toEqual([]);

      // 推进至接近默认 1000ms 前仍未释放
      vi.advanceTimersByTime(900);
      expect(revokedUrls).toEqual([]);

      // 到期后才释放
      vi.advanceTimersByTime(100);
      expect(revokedUrls).toEqual(['blob:agy-viz-delayed-1']);

      // 验证支持通过 revokeDelayMs 注入自定义延迟
      const customRevoked: string[] = [];
      await exportWidgetHtml({
        title: '自定义延时测试',
        rawHtml: '<div>EXPORT_CUSTOM</div>',
        theme: { theme: 'dark', variables: {} },
        revokeDelayMs: 250,
        urlApi: {
          createObjectURL: () => 'blob:agy-viz-delayed-2',
          revokeObjectURL: (url: string) => {
            customRevoked.push(url);
          },
        },
      });
      expect(customRevoked).toEqual([]);
      vi.advanceTimersByTime(249);
      expect(customRevoked).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(customRevoked).toEqual(['blob:agy-viz-delayed-2']);
    } finally {
      vi.useRealTimers();
    }
  });
});
