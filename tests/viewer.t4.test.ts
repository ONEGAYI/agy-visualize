// @vitest-environment happy-dom
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AppBridge, type McpUiHostContext } from '@modelcontextprotocol/ext-apps/app-bridge';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVisualizeServer } from '../src/server/server.js';
import { buildStandaloneHtml, exportWidgetHtml } from '../src/viewer/export-html.js';
import {
  createViewerApp,
  type ViewerCanvasSyncOptions,
  type ViewerController,
} from '../src/viewer/main.js';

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

interface ConnectedViewerHarness {
  root: HTMLDivElement;
  hostBridge: AppBridge;
  controller: ViewerController;
  sentMessages: Array<{ role?: string; content?: unknown }>;
  close(): Promise<void>;
}

async function mountConnectedViewer(
  mcpClient: Client,
  options: {
    displayMode: 'inline' | 'fullscreen';
    theme?: 'light' | 'dark';
    canvasSyncOptions?: ViewerCanvasSyncOptions;
  },
): Promise<ConnectedViewerHarness> {
  const sentMessages: Array<{ role?: string; content?: unknown }> = [];
  const [hostTransport, viewerTransport] = InMemoryTransport.createLinkedPair();
  const hostBridge = new AppBridge(
    mcpClient,
    { name: 'mock-agy-host-t4', version: '1.0.0' },
    { serverTools: {}, openLinks: {}, message: { text: {} } },
    {
      hostContext: {
        theme: options.theme ?? 'dark',
        displayMode: options.displayMode,
        styles: {
          variables: {
            '--color-background-primary': '#0f172a',
            '--color-text-primary': '#f8fafc',
          } as NonNullable<NonNullable<McpUiHostContext['styles']>['variables']>,
        },
      },
    },
  );

  let initialized = false;
  hostBridge.oninitialized = () => {
    initialized = true;
  };
  hostBridge.onmessage = async (params) => {
    sentMessages.push({ role: params.role, content: params.content });
    return {};
  };

  const root = document.createElement('div');
  document.body.appendChild(root);

  await hostBridge.connect(hostTransport);
  const controller = await createViewerApp({
    root,
    transport: viewerTransport,
    canvasSyncOptions: options.canvasSyncOptions,
  });
  await waitForCondition(() => initialized);

  return {
    root,
    hostBridge,
    controller,
    sentMessages,
    async close() {
      await controller.destroy();
      await hostBridge.close();
      root.remove();
    },
  };
}

describe('T4 前端契约测试：双 Surface 工具栏、强制确认浮层、rAF 折叠恢复与纯前端导出', () => {
  let tmpRoot: string;
  let dataDir: string;

  beforeEach(async () => {
    configureHappyDomForIframeScripts();
    document.body.innerHTML = '';
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-visualize-viewer-t4-'));
    dataDir = path.join(tmpRoot, 'data');
    await fs.mkdir(dataDir, { recursive: true });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    await fs.rm(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 40 });
  });

  it('Inline 顶栏提供 >800px 溢出高亮、源码切换与一键复制，且侧栏不可见时必弹自绘确认浮层（严禁静默 ui/message 与 window.confirm）', async () => {
    const server = createVisualizeServer({ dataDir });
    const mcpClient = new Client({ name: 't4-viewer-client-1', version: '0.1.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    const confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => {
      throw new Error('严禁调用原生 window.confirm');
    });

    const clipboardWrite = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: clipboardWrite },
    });

    const inlineViewer = await mountConnectedViewer(mcpClient, {
      displayMode: 'inline',
      canvasSyncOptions: { pollIntervalMs: 60, gracePeriodMs: 250 },
    });

    try {
      const sampleHtml = '<div id="chart-demo">INLINE_SOURCE_SNIPPET</div>';
      const toolResult = await mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: { title: '销售趋势图', html: sampleHtml },
      });
      const widgetId = (toolResult.structuredContent as { widgetId: string }).widgetId;

      await inlineViewer.hostBridge.sendToolInput({
        arguments: { title: '销售趋势图', html: sampleHtml },
      });
      await inlineViewer.hostBridge.sendToolResult(
        toolResult as Parameters<AppBridge['sendToolResult']>[0],
      );

      await waitForCondition(() => inlineViewer.controller.getCurrentFrame() !== null);

      // 1. 触发 > 800px 高度溢出：高亮「在侧栏打开」按钮并附溢出提示
      const frame = inlineViewer.controller.getCurrentFrame()!;
      const openCanvasBtn = inlineViewer.root.querySelector(
        'button[data-action="open-in-canvas"]',
      ) as HTMLButtonElement;
      expect(openCanvasBtn).not.toBeNull();
      expect(openCanvasBtn.getAttribute('data-highlighted')).not.toBe('true');

      window.postMessage(
        { type: 'agy-viz:frame-resize', frameId: frame.frameId, height: 1120 },
        '*',
      );
      await waitForCondition(() => openCanvasBtn.getAttribute('data-highlighted') === 'true');
      expect(openCanvasBtn.textContent).toContain('在侧栏打开');
      expect(openCanvasBtn.title).toMatch(/800|溢出|侧栏/);

      // 2. 源码切换与一键复制
      const sourceBtn = inlineViewer.root.querySelector(
        'button[data-action="toggle-source"]',
      ) as HTMLButtonElement;
      const sourcePanel = inlineViewer.root.querySelector('[data-role="source-panel"]') as HTMLElement;
      expect(sourcePanel.hidden).toBe(true);
      sourceBtn.click();
      expect(sourcePanel.hidden).toBe(false);
      expect(sourcePanel.textContent).toContain('INLINE_SOURCE_SNIPPET');
      sourceBtn.click();
      expect(sourcePanel.hidden).toBe(true);

      const copyBtn = inlineViewer.root.querySelector(
        'button[data-action="copy-source"]',
      ) as HTMLButtonElement;
      copyBtn.click();
      await waitForCondition(() => copyBtn.textContent?.includes('已复制') === true);
      expect(clipboardWrite).toHaveBeenCalledWith(sampleHtml);
      expect(copyBtn.textContent).toContain('已复制');

      // 3. 侧栏不可见时点击「在侧栏打开」：必弹确认浮层，绝不静默发 ui/message
      openCanvasBtn.click();
      const overlay = inlineViewer.root.querySelector(
        '[data-role="dock-confirm-overlay"]',
      ) as HTMLElement;
      await waitForCondition(() => !overlay.hidden);

      expect(confirmSpy).not.toHaveBeenCalled();
      expect(inlineViewer.sentMessages).toHaveLength(0);
      expect(overlay.textContent).toContain('消耗一次模型调用');
      expect(overlay.querySelector('button[data-action="confirm-send-open-canvas"]')).not.toBeNull();
      expect(overlay.querySelector('button[data-action="preset-dock-only"]')).not.toBeNull();
      expect(overlay.querySelector('button[data-action="cancel-dock-confirm"]')).not.toBeNull();

      // 4. 点击「取消」：关闭浮层，零消息、零预设
      (overlay.querySelector('button[data-action="cancel-dock-confirm"]') as HTMLButtonElement).click();
      await waitForCondition(() => overlay.hidden);
      expect(inlineViewer.sentMessages).toHaveLength(0);
      const stateAfterCancel = await mcpClient.callTool({
        name: 'app_get_canvas_state',
        arguments: {},
      });
      expect(
        (stateAfterCancel.structuredContent as { pendingDockWidgetId: string | null })
          .pendingDockWidgetId,
      ).toBeNull();

      // 5. 选择「仅预设目标」：零模型消耗，预设 pendingDockWidgetId 并提示手动打开
      openCanvasBtn.click();
      await waitForCondition(() => !overlay.hidden);
      (overlay.querySelector('button[data-action="preset-dock-only"]') as HTMLButtonElement).click();
      await waitForCondition(() => overlay.hidden);
      expect(inlineViewer.sentMessages).toHaveLength(0);

      await waitForCondition(() => {
        const txt = inlineViewer.root.querySelector('.agy-viz-topbar')?.textContent ?? '';
        return txt.includes('插件 → Visualize');
      });
      const stateAfterPreset = await mcpClient.callTool({
        name: 'app_get_canvas_state',
        arguments: {},
      });
      expect(
        (stateAfterPreset.structuredContent as { pendingDockWidgetId: string | null })
          .pendingDockWidgetId,
      ).toBe(widgetId);

      // 6. 选择「确认发送并打开侧栏」：发出 ui/message 并收起为单行占位条
      openCanvasBtn.click();
      await waitForCondition(() => !overlay.hidden);
      (
        overlay.querySelector('button[data-action="confirm-send-open-canvas"]') as HTMLButtonElement
      ).click();

      await waitForCondition(() => inlineViewer.sentMessages.length === 1);
      expect(JSON.stringify(inlineViewer.sentMessages[0])).toContain('open_sidepane_canvas');
      expect(JSON.stringify(inlineViewer.sentMessages[0])).toContain(widgetId);

      const dockedBanner = inlineViewer.root.querySelector(
        '[data-role="docked-banner"]',
      ) as HTMLElement;
      await waitForCondition(() => !dockedBanner.hidden);
      expect(dockedBanner.textContent).toContain('销售趋势图');
      expect(dockedBanner.textContent).toContain('已在侧栏打开');
      expect(dockedBanner.querySelector('button[data-action="restore-inline"]')).not.toBeNull();

      // 宽限期超时后侧栏仍未打开，自动恢复完整显示
      await waitForCondition(() => dockedBanner.hidden, 2000);
      expect(inlineViewer.controller.chrome.frameHost.hidden).toBe(false);
    } finally {
      await inlineViewer.close();
      await mcpClient.close();
      await server.close();
    }
  });

  it('侧栏已可见时零模型秒切、Canvas 无缝切换、rAF 冻结/切换自动恢复内联、历史下拉切换', async () => {
    const server = createVisualizeServer({ dataDir });
    const mcpClient = new Client({ name: 't4-viewer-client-2', version: '0.1.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    // 可控 rAF 开关：模拟 AGY 侧栏折叠时冻结 requestAnimationFrame
    let rafFrozen = false;
    let nextRafId = 1;
    const rafTimers = new Map<number, ReturnType<typeof setTimeout>>();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      if (!rafFrozen) {
        const t = setTimeout(() => {
          rafTimers.delete(id);
          cb(performance.now());
        }, 5);
        rafTimers.set(id, t);
      }
      return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
      const t = rafTimers.get(id);
      if (t) {
        clearTimeout(t);
        rafTimers.delete(id);
      }
    });

    const inlineViewer = await mountConnectedViewer(mcpClient, {
      displayMode: 'inline',
      canvasSyncOptions: { pollIntervalMs: 50, gracePeriodMs: 300 },
    });
    const canvasViewer = await mountConnectedViewer(mcpClient, {
      displayMode: 'fullscreen',
      canvasSyncOptions: { heartbeatIntervalMs: 80, heartbeatRafTimeoutMs: 60 },
    });

    try {
      // 准备 2 个 Widget
      const w1Res = await mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '指标看板 A',
          html: '<div id="marker">WIDGET_A_BODY</div>',
        },
      });
      const w1Id = (w1Res.structuredContent as { widgetId: string }).widgetId;

      const w2Res = await mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '拓扑视图 B',
          html: '<div id="marker">WIDGET_B_BODY</div>',
        },
      });
      const w2Id = (w2Res.structuredContent as { widgetId: string }).widgetId;

      // 让 Inline 渲染 w1，Canvas 打开 w2
      await inlineViewer.hostBridge.sendToolInput({
        arguments: { title: '指标看板 A', html: '<div id="marker">WIDGET_A_BODY</div>' },
      });
      await inlineViewer.hostBridge.sendToolResult(
        w1Res as Parameters<AppBridge['sendToolResult']>[0],
      );

      const openCanvasW2 = await mcpClient.callTool({
        name: 'open_sidepane_canvas',
        arguments: { widgetId: w2Id },
      });
      await canvasViewer.hostBridge.sendToolResult(
        openCanvasW2 as Parameters<AppBridge['sendToolResult']>[0],
      );

      await waitForCondition(() => {
        const f = canvasViewer.root.querySelector('iframe');
        return f?.contentDocument?.getElementById('marker')?.textContent === 'WIDGET_B_BODY';
      });

      // 等待 Canvas 心跳上报 visible: true
      await waitForCondition(() => true);
      let canvasVisible = false;
      await waitForCondition(() => {
        void mcpClient
          .callTool({ name: 'app_get_canvas_state', arguments: {} })
          .then((res) => {
            canvasVisible = Boolean(
              (res.structuredContent as { visible?: boolean } | undefined)?.visible,
            );
          });
        return canvasVisible;
      });

      // 1. 侧栏已可见时，Inline 点击「在侧栏打开」：零弹窗、零 ui/message、立即收起、Canvas 无缝切换到 w1
      const openCanvasBtn = inlineViewer.root.querySelector(
        'button[data-action="open-in-canvas"]',
      ) as HTMLButtonElement;
      openCanvasBtn.click();

      const dockedBanner = inlineViewer.root.querySelector(
        '[data-role="docked-banner"]',
      ) as HTMLElement;
      await waitForCondition(() => !dockedBanner.hidden);
      expect(inlineViewer.sentMessages).toHaveLength(0);
      const confirmOverlay = inlineViewer.root.querySelector(
        '[data-role="dock-confirm-overlay"]',
      ) as HTMLElement;
      expect(confirmOverlay.hidden).toBe(true);

      // Canvas 在下一次心跳收到 pendingDockWidgetId=w1Id 后自动渲染 w1
      await waitForCondition(() => {
        const f = canvasViewer.root.querySelector('iframe');
        return f?.contentDocument?.getElementById('marker')?.textContent === 'WIDGET_A_BODY';
      });
      expect(canvasViewer.root.querySelector('.agy-viz-topbar')?.textContent).toContain('指标看板 A');

      // 2. 模拟宿主折叠侧栏冻结 rAF：Canvas 400ms(测试60ms)内 rAF 未触发即上报 visible: false -> Inline 自动恢复
      rafFrozen = true;
      await waitForCondition(() => dockedBanner.hidden, 2500);
      expect(inlineViewer.controller.chrome.frameHost.hidden).toBe(false);

      // 3. 解除 rAF 冻结，Canvas 重新上线后再次零模型停靠 Inline
      rafFrozen = false;
      canvasVisible = false;
      await waitForCondition(() => {
        void mcpClient
          .callTool({ name: 'app_get_canvas_state', arguments: {} })
          .then((res) => {
            canvasVisible = Boolean(
              (res.structuredContent as { visible?: boolean } | undefined)?.visible,
            );
          });
        return canvasVisible;
      });

      openCanvasBtn.click();
      await waitForCondition(() => !dockedBanner.hidden);

      // 4. 在 Canvas 顶栏历史下拉框切换回 w2Id：Canvas 渲染 w2，同时 Inline 检测到 activeWidgetId 变化自动恢复
      const historySelect = canvasViewer.root.querySelector(
        'select[data-role="history-select"]',
      ) as HTMLSelectElement;
      expect(historySelect).not.toBeNull();
      await waitForCondition(() =>
        Array.from(historySelect.options).some((opt) => opt.value === w2Id),
      );

      historySelect.value = w2Id;
      historySelect.dispatchEvent(new Event('change', { bubbles: true }));

      await waitForCondition(() => {
        const f = canvasViewer.root.querySelector('iframe');
        return f?.contentDocument?.getElementById('marker')?.textContent === 'WIDGET_B_BODY';
      });

      // Inline 轮询检测到 activeWidgetId !== w1Id，自动恢复完整显示
      await waitForCondition(() => dockedBanner.hidden, 2500);
      expect(inlineViewer.controller.chrome.frameHost.hidden).toBe(false);

      // 5. 再次停靠后点击手动「恢复内联显示」按钮立即恢复
      openCanvasBtn.click();
      await waitForCondition(() => !dockedBanner.hidden);
      const restoreBtn = dockedBanner.querySelector(
        'button[data-action="restore-inline"]',
      ) as HTMLButtonElement;
      restoreBtn.click();
      await waitForCondition(() => dockedBanner.hidden);
      expect(inlineViewer.controller.chrome.frameHost.hidden).toBe(false);
    } finally {
      for (const timer of rafTimers.values()) clearTimeout(timer);
      await inlineViewer.close();
      await canvasViewer.close();
      await mcpClient.close();
      await server.close();
    }
  });

  it('export-html 拼装含主题快照的独立 HTML，优先 Blob 下载并在下载受限时自动降级剪贴板', async () => {
    const themeState = {
      theme: 'dark' as const,
      variables: {
        '--color-background-primary': '#0b1120',
        '--color-text-primary': '#f8fafc',
      },
      fontsCss: '@font-face { font-family: "Demo"; }',
    };

    const standalone = buildStandaloneHtml({
      title: 'Q4 营收/利润报表',
      rawHtml: '<div class="kpi">¥128万</div><script>window.__exported = true;</script>',
      theme: themeState,
    });

    expect(standalone.toLowerCase()).toContain('<!doctype html>');
    expect(standalone).toContain('data-theme="dark"');
    expect(standalone).toContain('class="dark"');
    expect(standalone).toContain('--color-background-primary: #0b1120;');
    expect(standalone).toContain('--color-text-primary: #f8fafc;');
    expect(standalone).toContain('<div class="kpi">¥128万</div>');
    expect(standalone).not.toMatch(/\beval\s*\(|new\s+Function\b/);

    // 1. 正常路径：Blob + createObjectURL + 临时 <a download>
    const createdBlobs: Blob[] = [];
    const revokedUrls: string[] = [];
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const downloadRes = await exportWidgetHtml({
      title: 'Q4 营收/利润报表',
      rawHtml: '<div class="kpi">¥128万</div>',
      theme: themeState,
      revokeDelayMs: 25,
      urlApi: {
        createObjectURL(blob: Blob) {
          createdBlobs.push(blob);
          return 'blob:agy-viz-test-1';
        },
        revokeObjectURL(url: string) {
          revokedUrls.push(url);
        },
      },
    });

    expect(downloadRes.ok).toBe(true);
    expect(downloadRes.method).toBe('download');
    expect(downloadRes.filename).toBe('Q4-营收-利润报表.html');
    expect(createdBlobs).toHaveLength(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokedUrls).toEqual([]);
    await waitForCondition(() => revokedUrls.length === 1);
    expect(revokedUrls).toEqual(['blob:agy-viz-test-1']);

    // 2. 受限路径：createObjectURL 抛错 -> 降级剪贴板并给出明确反馈
    const copiedTexts: string[] = [];
    const fallbackRes = await exportWidgetHtml({
      title: '降级测试',
      rawHtml: '<section>FALLBACK_HTML</section>',
      theme: themeState,
      urlApi: {
        createObjectURL() {
          throw new Error('Blob download blocked by sandbox');
        },
        revokeObjectURL() {},
      },
      clipboard: {
        async writeText(text: string) {
          copiedTexts.push(text);
        },
      },
    });

    expect(fallbackRes.ok).toBe(true);
    expect(fallbackRes.method).toBe('clipboard');
    expect(fallbackRes.feedback).toBe('下载受限，已复制独立 HTML 到剪贴板');
    expect(copiedTexts).toHaveLength(1);
    expect(copiedTexts[0]).toContain('FALLBACK_HTML');
    expect(copiedTexts[0]).toContain('--color-background-primary: #0b1120;');
  });

  it('Inline 常态展开零轮询、Canvas pagehide 立即上报离线，且点击顶栏导出受限时在顶栏展示剪贴板降级提示', async () => {
    const server = createVisualizeServer({ dataDir });
    const mcpClient = new Client({ name: 't4-viewer-client-3', version: '0.1.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    const callToolSpy = vi.spyOn(mcpClient, 'callTool');
    const clipboardWrite = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: clipboardWrite },
    });
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      throw new Error('sandbox blocks blob url');
    });

    const inlineViewer = await mountConnectedViewer(mcpClient, {
      displayMode: 'inline',
      canvasSyncOptions: { pollIntervalMs: 40 },
    });
    const canvasViewer = await mountConnectedViewer(mcpClient, {
      displayMode: 'fullscreen',
      canvasSyncOptions: { heartbeatIntervalMs: 5000, heartbeatRafTimeoutMs: 200 },
    });

    try {
      const renderRes = await mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: { title: '零轮询测试图', html: '<div id="z">ZERO_POLL</div>' },
      });
      const widgetId = (renderRes.structuredContent as { widgetId: string }).widgetId;

      await inlineViewer.hostBridge.sendToolInput({
        arguments: { title: '零轮询测试图', html: '<div id="z">ZERO_POLL</div>' },
      });
      await inlineViewer.hostBridge.sendToolResult(
        renderRes as Parameters<AppBridge['sendToolResult']>[0],
      );
      await waitForCondition(() => inlineViewer.controller.getCurrentFrame() !== null);

      // 1. 常态展开状态下等待多个轮询周期，严禁发出 app_get_canvas_state
      callToolSpy.mockClear();
      await new Promise((resolve) => setTimeout(resolve, 160));
      const statePollsWhileExpanded = callToolSpy.mock.calls.filter(
        ([req]) => (req as { name?: string }).name === 'app_get_canvas_state',
      );
      expect(statePollsWhileExpanded).toHaveLength(0);

      // 2. 点击顶栏「导出」按钮：Blob 受限时自动降级剪贴板并在顶栏展示反馈
      const exportBtn = inlineViewer.root.querySelector(
        'button[data-action="export-html"]',
      ) as HTMLButtonElement;
      exportBtn.click();
      await waitForCondition(() => clipboardWrite.mock.calls.length === 1);
      expect(clipboardWrite.mock.calls[0]?.[0]).toContain('ZERO_POLL');
      await waitForCondition(() =>
        (inlineViewer.root.querySelector('.agy-viz-topbar')?.textContent ?? '').includes(
          '下载受限，已复制独立 HTML 到剪贴板',
        ),
      );

      // 3. Canvas 上线后触发 pagehide 立即上报 visible: false
      const openCanvasRes = await mcpClient.callTool({
        name: 'open_sidepane_canvas',
        arguments: { widgetId },
      });
      await canvasViewer.hostBridge.sendToolResult(
        openCanvasRes as Parameters<AppBridge['sendToolResult']>[0],
      );

      let canvasVisible = false;
      await waitForCondition(() => {
        void mcpClient
          .callTool({ name: 'app_get_canvas_state', arguments: {} })
          .then((res) => {
            canvasVisible = Boolean(
              (res.structuredContent as { visible?: boolean } | undefined)?.visible,
            );
          });
        return canvasVisible;
      });

      window.dispatchEvent(new Event('pagehide'));
      await waitForCondition(() => {
        void mcpClient
          .callTool({ name: 'app_get_canvas_state', arguments: {} })
          .then((res) => {
            canvasVisible = Boolean(
              (res.structuredContent as { visible?: boolean } | undefined)?.visible,
            );
          });
        return !canvasVisible;
      });
      expect(canvasVisible).toBe(false);
    } finally {
      await inlineViewer.close();
      await canvasViewer.close();
      await mcpClient.close();
      await server.close();
    }
  });

  it('Canvas 模式外层定高 100vh 且 frame-host 为 flex 容器，保证子 iframe 撑满整个侧栏高度而非退化为 240px', async () => {
    const server = createVisualizeServer({ dataDir });
    const mcpClient = new Client({ name: 't4-viewer-client-4', version: '0.1.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    const canvasViewer = await mountConnectedViewer(mcpClient, {
      displayMode: 'fullscreen',
      canvasSyncOptions: { heartbeatIntervalMs: 5000, heartbeatRafTimeoutMs: 200 },
    });
    try {
      const openCanvasRes = await mcpClient.callTool({
        name: 'open_sidepane_canvas',
        arguments: {
          title: '全高布局回归验证',
          html: '<div id="tall" style="height:900px">TALL_CANVAS</div>',
        },
      });
      await canvasViewer.hostBridge.sendToolResult(
        openCanvasRes as Parameters<AppBridge['sendToolResult']>[0],
      );

      await waitForCondition(() => Boolean(canvasViewer.root.querySelector('iframe')));
      const chromeStyle = document.getElementById('agy-viz-chrome-styles')?.textContent ?? '';
      expect(chromeStyle).toMatch(
        /\.agy-viz-viewer\[data-surface="canvas"\]\s*\{[^}]*(?:^|[\s;])height:\s*100vh/,
      );
      expect(chromeStyle).toMatch(
        /\.agy-viz-frame-host\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column/,
      );
      const iframe = canvasViewer.root.querySelector('iframe') as HTMLIFrameElement;
      expect(iframe.style.flex).toContain('1');
      expect(iframe.style.height).toBe('100%');
    } finally {
      await canvasViewer.close();
      await mcpClient.close();
      await server.close();
    }
  });
});
