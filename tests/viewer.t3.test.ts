// @vitest-environment happy-dom
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AppBridge, type McpUiHostCapabilities, type McpUiHostContext } from '@modelcontextprotocol/ext-apps/app-bridge';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createVisualizeServer } from '../src/server/server.js';
import { MAX_WIDGET_STATE_BYTES } from '../src/server/types.js';
import {
  localFilePathToFileUri,
  type AgyVizBridge,
} from '../src/viewer/bridge.js';
import { createViewerApp } from '../src/viewer/main.js';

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

async function waitForCondition(predicate: () => boolean, timeoutMs = 2500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('等待异步条件超时');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

interface RecordedRequest {
  method: string;
  params?: Record<string, unknown>;
}

interface MockHostHarness {
  mcpClient: Client;
  hostBridge: AppBridge;
  viewerRoot: HTMLDivElement;
  controller: Awaited<ReturnType<typeof createViewerApp>>;
  recordedRequests: RecordedRequest[];
  cleanup: () => Promise<void>;
}

async function setupViewerWithMockHost(options: {
  dataDir: string;
  hostCapabilities: McpUiHostCapabilities;
  hostContext?: McpUiHostContext;
  handleToggleAuxPane?: (params: Record<string, unknown>) => Promise<Record<string, unknown>>;
}): Promise<MockHostHarness> {
  const server = createVisualizeServer({ dataDir: options.dataDir });
  const mcpClient = new Client({ name: 't3-mock-host-mcp', version: '0.1.0' });
  const [mcpClientTransport, mcpServerTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(mcpServerTransport), mcpClient.connect(mcpClientTransport)]);

  const [hostBridgeTransport, viewerAppTransport] = InMemoryTransport.createLinkedPair();
  const recordedRequests: RecordedRequest[] = [];

  // 包装 viewerAppTransport.send 捕获 Viewer 发往宿主的精确原始 JSON-RPC 请求（保留 _meta 等扩展字段）
  const origSend = viewerAppTransport.send.bind(viewerAppTransport);
  viewerAppTransport.send = async (message: JSONRPCMessage, sendOpts?: Parameters<typeof origSend>[1]) => {
    if ('method' in message && typeof message.method === 'string') {
      recordedRequests.push({
        method: message.method,
        params: (message as { params?: Record<string, unknown> }).params,
      });
    }
    return origSend(message, sendOpts);
  };

  const hostBridge = new AppBridge(
    mcpClient,
    { name: 'mock-agy-host', version: '1.0.0' },
    options.hostCapabilities,
    {
      hostContext: options.hostContext ?? {
        theme: 'dark',
        displayMode: 'inline',
      },
    },
  );

  if (options.hostCapabilities.message) {
    hostBridge.onmessage = async () => ({ isError: false });
  }
  if (options.hostCapabilities.updateModelContext) {
    hostBridge.onupdatemodelcontext = async () => ({});
  }
  if (options.hostCapabilities.openLinks) {
    hostBridge.onopenlink = async () => ({ isError: false });
  }
  if (options.handleToggleAuxPane) {
    const ToggleAuxPaneRequestSchema = z.object({
      method: z.literal('com.google.antigravity/toggle-aux-pane'),
      params: z.record(z.string(), z.unknown()),
    });
    hostBridge.setRequestHandler(ToggleAuxPaneRequestSchema, async (req) => {
      return options.handleToggleAuxPane!(req.params);
    });
  }

  let initialized = false;
  hostBridge.oninitialized = () => {
    initialized = true;
  };

  const viewerRoot = document.createElement('div');
  viewerRoot.id = 'agy-viewer-root';
  document.body.appendChild(viewerRoot);

  await hostBridge.connect(hostBridgeTransport);
  const controller = await createViewerApp({
    root: viewerRoot,
    transport: viewerAppTransport,
    autoResize: false,
  });

  await waitForCondition(() => initialized);

  return {
    mcpClient,
    hostBridge,
    viewerRoot,
    controller,
    recordedRequests,
    async cleanup() {
      await controller.destroy();
      await hostBridge.close();
      await mcpClient.close();
      await server.close();
    },
  };
}

describe('T3 契约测试：window.agyViz 双向交互 Bridge、能力门控与脚本前置 State 注入', () => {
  let tmpRoot: string;
  let dataDir: string;

  beforeEach(async () => {
    configureHappyDomForIframeScripts();
    document.body.innerHTML = '';
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-visualize-viewer-t3-'));
    dataDir = path.join(tmpRoot, 'data');
    await fs.mkdir(dataDir, { recursive: true });
  });

  afterEach(async () => {
    document.body.innerHTML = '';
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('localFilePathToFileUri 正确转换 Windows/POSIX 绝对路径并拒绝相对路径与空字节', () => {
    expect(localFilePathToFileUri('C:\\Users\\Alice\\My Reports\\季度报告 2026.md')).toBe(
      'file:///C:/Users/Alice/My%20Reports/%E5%AD%A3%E5%BA%A6%E6%8A%A5%E5%91%8A%202026.md',
    );
    expect(localFilePathToFileUri('D:/code/agy visualize/src/index.ts')).toBe(
      'file:///D:/code/agy%20visualize/src/index.ts',
    );
    expect(localFilePathToFileUri('/Users/alice/docs/hello world/测试.ts')).toBe(
      'file:///Users/alice/docs/hello%20world/%E6%B5%8B%E8%AF%95.ts',
    );

    expect(() => localFilePathToFileUri('./relative.ts')).toThrow();
    expect(() => localFilePathToFileUri('src/index.ts')).toThrow();
    expect(() => localFilePathToFileUri('C:relative.ts')).toThrow();
    expect(() => localFilePathToFileUri('C:\\bad\0file.ts')).toThrow();
    expect(() => localFilePathToFileUri('')).toThrow();
  });

  it('全能力 Mock-Host：window.agyViz 全部方法发出精确 JSON-RPC 请求，且不注入 window.openai', async () => {
    const toggleCalls: Record<string, unknown>[] = [];
    const harness = await setupViewerWithMockHost({
      dataDir,
      hostCapabilities: {
        message: { text: {} },
        updateModelContext: { text: {} },
        openLinks: {},
        serverTools: {},
      },
      hostContext: {
        theme: 'dark',
        displayMode: 'inline',
      },
      handleToggleAuxPane: async (params) => {
        toggleCalls.push(params);
        return { isError: false };
      },
    });

    try {
      const widgetHtml = `<!doctype html>
<html>
  <body>
    <div id="boot"></div>
    <script>
      window.__bootSnapshot = {
        hasAgyViz: Boolean(window.agyViz),
        hasOpenAi: typeof window.openai !== 'undefined',
        initialState: window.agyViz && window.agyViz.initialState,
        surface: window.agyViz && window.agyViz.surface,
        theme: window.agyViz && window.agyViz.getTheme(),
        caps: window.agyViz && window.agyViz.capabilities
      };
      document.getElementById('boot').textContent = 'BOOT_DONE';
    </script>
  </body>
</html>`;

      const initialState = { selectedTab: 'revenue', year: 2026 };
      const toolResult = await harness.mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '全能力 Bridge 验证',
          html: widgetHtml,
          initialState,
        },
      });
      const widgetId = (toolResult.structuredContent as { widgetId: string }).widgetId;

      await harness.hostBridge.sendToolInput({
        arguments: {
          title: '全能力 Bridge 验证',
          html: widgetHtml,
          initialState,
        },
      });
      await harness.hostBridge.sendToolResult(
        toolResult as Parameters<AppBridge['sendToolResult']>[0],
      );

      await waitForCondition(() => {
        const iframe = harness.viewerRoot.querySelector('iframe');
        return iframe?.contentDocument?.getElementById('boot')?.textContent === 'BOOT_DONE';
      });

      const iframe = harness.viewerRoot.querySelector('iframe') as HTMLIFrameElement;
      const frameWin = iframe.contentWindow as unknown as Window & {
        agyViz?: AgyVizBridge;
        openai?: unknown;
        __bootSnapshot?: {
          hasAgyViz: boolean;
          hasOpenAi: boolean;
          initialState: unknown;
          surface: string;
          theme: string;
          caps: Record<string, boolean>;
        };
      };

      // 1. 脚本首次执行前已同步注入 window.agyViz 且未注入 window.openai
      expect(frameWin.__bootSnapshot?.hasAgyViz).toBe(true);
      expect(frameWin.__bootSnapshot?.hasOpenAi).toBe(false);
      expect(frameWin.openai).toBeUndefined();
      expect((window as unknown as { openai?: unknown }).openai).toBeUndefined();
      expect(frameWin.__bootSnapshot?.initialState).toEqual(initialState);
      expect(frameWin.__bootSnapshot?.surface).toBe('inline');
      expect(frameWin.__bootSnapshot?.theme).toBe('dark');
      expect(frameWin.__bootSnapshot?.caps).toEqual({
        sendPrompt: true,
        attachContext: true,
        saveState: true,
        loadState: true,
        openLink: true,
        openFile: true,
      });

      const bridge = frameWin.agyViz!;
      expect(bridge.widgetId).toBe(widgetId);

      // 2. sendPrompt（默认当前对话 & target: 'new'）
      const p1 = await bridge.sendPrompt('深入分析 Q4 增长原因');
      expect(p1).toMatchObject({ ok: true });
      const msgReq1 = harness.recordedRequests.find(
        (r) => r.method === 'ui/message' && JSON.stringify(r.params).includes('深入分析 Q4 增长原因'),
      );
      expect(msgReq1?.params).toEqual({
        role: 'user',
        content: [{ type: 'text', text: '深入分析 Q4 增长原因' }],
      });

      const p2 = await bridge.sendPrompt('在新对话中展开对比', { target: 'new' });
      expect(p2).toMatchObject({ ok: true });
      const msgReq2 = harness.recordedRequests.find(
        (r) => r.method === 'ui/message' && JSON.stringify(r.params).includes('在新对话中展开对比'),
      );
      expect(msgReq2?.params).toEqual({
        role: 'user',
        content: [{ type: 'text', text: '在新对话中展开对比' }],
        _meta: {
          'com.google.antigravity/message': { target: 'new' },
        },
      });

      // 3. attachContext（设置文本 & 空字符串清空）
      const c1 = await bridge.attachContext('当前筛选：华东区 + 2026Q4');
      expect(c1).toMatchObject({ ok: true });
      const ctxReq1 = harness.recordedRequests.find(
        (r) =>
          r.method === 'ui/update-model-context' &&
          JSON.stringify(r.params).includes('当前筛选：华东区 + 2026Q4'),
      );
      expect(ctxReq1?.params).toEqual({
        content: [{ type: 'text', text: '当前筛选：华东区 + 2026Q4' }],
      });

      const c2 = await bridge.attachContext('');
      expect(c2).toMatchObject({ ok: true });
      const ctxReqs = harness.recordedRequests.filter((r) => r.method === 'ui/update-model-context');
      expect(ctxReqs[ctxReqs.length - 1]?.params).toEqual({ content: [] });

      // 4. saveState & loadState（含超 256 KiB 前置拒绝与 initialState 内存同步更新）
      const saveOk = await bridge.saveState({ selectedTab: 'profit', pinned: [1, 2, 3] });
      expect(saveOk).toMatchObject({ ok: true, widgetId });
      expect(bridge.initialState).toEqual({ selectedTab: 'profit', pinned: [1, 2, 3] });

      const loaded = await bridge.loadState();
      expect(loaded).toMatchObject({
        ok: true,
        widgetId,
        found: true,
        state: { selectedTab: 'profit', pinned: [1, 2, 3] },
      });

      const callCountBeforeOversize = harness.recordedRequests.filter(
        (r) => r.method === 'tools/call' && r.params?.name === 'app_save_state',
      ).length;
      const oversizeRes = await bridge.saveState({ huge: 'x'.repeat(MAX_WIDGET_STATE_BYTES + 10) });
      expect(oversizeRes).toMatchObject({ ok: false });
      const callCountAfterOversize = harness.recordedRequests.filter(
        (r) => r.method === 'tools/call' && r.params?.name === 'app_save_state',
      ).length;
      expect(callCountAfterOversize).toBe(callCountBeforeOversize);

      // 5. openLink（仅允许 http:/https:，严格拦截危险协议）
      const linkOk = await bridge.openLink('https://example.com/report?id=42');
      expect(linkOk).toMatchObject({ ok: true });
      expect(
        harness.recordedRequests.some(
          (r) =>
            r.method === 'ui/open-link' &&
            r.params?.url === 'https://example.com/report?id=42',
        ),
      ).toBe(true);

      const openLinkCountBeforeBad = harness.recordedRequests.filter(
        (r) => r.method === 'ui/open-link',
      ).length;
      for (const badUrl of [
        'javascript:alert(1)',
        'file:///C:/Windows/System32/drivers/etc/hosts',
        'data:text/html,<script>alert(1)</script>',
        'not-a-url',
      ]) {
        const res = await bridge.openLink(badUrl);
        expect(res).toMatchObject({ ok: false });
      }
      expect(
        harness.recordedRequests.filter((r) => r.method === 'ui/open-link').length,
      ).toBe(openLinkCountBeforeBad);

      // 6. openFile（Windows 路径与中文空格编码 -> com.google.antigravity/toggle-aux-pane）
      const fileOk = await bridge.openFile('D:\\工作区\\My App\\说明 文档.md');
      expect(fileOk).toMatchObject({
        ok: true,
        uri: 'file:///D:/%E5%B7%A5%E4%BD%9C%E5%8C%BA/My%20App/%E8%AF%B4%E6%98%8E%20%E6%96%87%E6%A1%A3.md',
      });
      expect(toggleCalls).toEqual([
        {
          tabType: 'fileView',
          uri: 'file:///D:/%E5%B7%A5%E4%BD%9C%E5%8C%BA/My%20App/%E8%AF%B4%E6%98%8E%20%E6%96%87%E6%A1%A3.md',
        },
      ]);

      const badFileRes = await bridge.openFile('./relative/secret.txt');
      expect(badFileRes).toMatchObject({ ok: false });
      expect(toggleCalls).toHaveLength(1);

      // 7. getTheme 与 onThemeChange（含取消订阅）
      const observedThemes: string[] = [];
      const unsubscribe = bridge.onThemeChange((nextTheme) => {
        observedThemes.push(nextTheme);
      });

      harness.hostBridge.setHostContext({ theme: 'light', displayMode: 'inline' });
      await waitForCondition(() => observedThemes.length === 1);
      expect(observedThemes).toEqual(['light']);
      expect(bridge.getTheme()).toBe('light');

      unsubscribe();
      harness.hostBridge.setHostContext({ theme: 'dark', displayMode: 'inline' });
      await waitForCondition(() => bridge.getTheme() === 'dark');
      expect(observedThemes).toEqual(['light']);
    } finally {
      await harness.cleanup();
    }
  });

  it('缺失能力宿主与 toggle-aux-pane -32601 / isError 降级：安全返回 { ok: false } 且不抛未捕获异常', async () => {
    // 模拟受限宿主（例如 global 视图：缺少 message / updateModelContext / openLinks / serverTools，且未注册 toggle-aux-pane）
    const harness = await setupViewerWithMockHost({
      dataDir,
      hostCapabilities: {},
      hostContext: {
        theme: 'light',
        displayMode: 'inline',
      },
    });

    try {
      const html = '<div id="ready">READY</div>';
      const toolResult = await harness.mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: { title: '受限宿主降级测试', html },
      });

      await harness.hostBridge.sendToolInput({
        arguments: { title: '受限宿主降级测试', html },
      });
      await harness.hostBridge.sendToolResult(
        toolResult as Parameters<AppBridge['sendToolResult']>[0],
      );

      await waitForCondition(() => {
        const iframe = harness.viewerRoot.querySelector('iframe');
        return iframe?.contentDocument?.getElementById('ready')?.textContent === 'READY';
      });

      const iframe = harness.viewerRoot.querySelector('iframe') as HTMLIFrameElement;
      const bridge = (iframe.contentWindow as unknown as { agyViz: AgyVizBridge }).agyViz;

      expect(bridge.capabilities).toEqual({
        sendPrompt: false,
        attachContext: false,
        saveState: false,
        loadState: false,
        openLink: false,
        openFile: true,
      });

      const reqCountBefore = harness.recordedRequests.length;

      expect(await bridge.sendPrompt('测试降级')).toMatchObject({
        ok: false,
        unsupported: true,
      });
      expect(await bridge.attachContext('测试上下文')).toMatchObject({
        ok: false,
        unsupported: true,
      });
      expect(await bridge.saveState({ a: 1 })).toMatchObject({
        ok: false,
        unsupported: true,
      });
      expect(await bridge.loadState()).toMatchObject({
        ok: false,
        unsupported: true,
      });
      expect(await bridge.openLink('https://example.com')).toMatchObject({
        ok: false,
        unsupported: true,
      });

      // 上述缺失能力的调用均未发出任何 JSON-RPC 请求
      expect(harness.recordedRequests.length).toBe(reqCountBefore);

      // openFile 发向未实现 com.google.antigravity/toggle-aux-pane 的宿主，优雅捕获 -32601
      const openFileRes = await bridge.openFile('C:\\demo\\file.txt');
      expect(openFileRes).toMatchObject({
        ok: false,
        unsupported: true,
      });
      expect(bridge.capabilities.openFile).toBe(false);
    } finally {
      await harness.cleanup();
    }

    // 额外验证宿主返回 { isError: true } 时 openFile 同样安全降级
    const harnessErr = await setupViewerWithMockHost({
      dataDir,
      hostCapabilities: { openLinks: {} },
      handleToggleAuxPane: async () => ({ isError: true }),
    });
    try {
      const html = '<div id="ready2">READY2</div>';
      const toolResult = await harnessErr.mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: { title: 'openFile isError 测试', html },
      });
      await harnessErr.hostBridge.sendToolInput({
        arguments: { title: 'openFile isError 测试', html },
      });
      await harnessErr.hostBridge.sendToolResult(
        toolResult as Parameters<AppBridge['sendToolResult']>[0],
      );
      await waitForCondition(() => {
        const iframe = harnessErr.viewerRoot.querySelector('iframe');
        return iframe?.contentDocument?.getElementById('ready2')?.textContent === 'READY2';
      });
      const iframe = harnessErr.viewerRoot.querySelector('iframe') as HTMLIFrameElement;
      const bridge = (iframe.contentWindow as unknown as { agyViz: AgyVizBridge }).agyViz;

      const res = await bridge.openFile('/tmp/readme.md');
      expect(res).toMatchObject({ ok: false });
    } finally {
      await harnessErr.cleanup();
    }
  });

  it('重载已有 Widget 时在用户脚本首次执行前异步预加载 app_load_state 并同步暴露为 window.agyViz.initialState', async () => {
    const harness = await setupViewerWithMockHost({
      dataDir,
      hostCapabilities: {
        serverTools: {},
      },
    });

    try {
      const widgetHtml = `<!doctype html>
<html>
  <body>
    <div id="state-out"></div>
    <script>
      // 必须同步读取，不依赖任何异步回调
      document.getElementById('state-out').textContent = JSON.stringify(window.agyViz.initialState);
    </script>
  </body>
</html>`;

      // 1. 先落盘 Widget 并通过 app_save_state 写入持久化状态
      const createRes = await harness.mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: {
          title: '跨重载恢复测试',
          html: widgetHtml,
          initialState: { step: 1 },
        },
      });
      const widgetId = (createRes.structuredContent as { widgetId: string }).widgetId;

      await harness.mcpClient.callTool({
        name: 'app_save_state',
        arguments: {
          widgetId,
          state: { step: 99, filter: 'persisted-value' },
        },
      });

      // 2. 通过 open_sidepane_canvas({ widgetId }) 重载该 Widget（不传 html 与 initialState）
      const reopenRes = await harness.mcpClient.callTool({
        name: 'open_sidepane_canvas',
        arguments: { widgetId },
      });

      await harness.hostBridge.sendToolInput({
        arguments: { widgetId },
      });
      await harness.hostBridge.sendToolResult(
        reopenRes as Parameters<AppBridge['sendToolResult']>[0],
      );

      await waitForCondition(() => {
        const iframe = harness.viewerRoot.querySelector('iframe');
        const txt = iframe?.contentDocument?.getElementById('state-out')?.textContent ?? '';
        return txt.includes('persisted-value');
      });

      const iframe = harness.viewerRoot.querySelector('iframe') as HTMLIFrameElement;
      expect(
        JSON.parse(iframe.contentDocument?.getElementById('state-out')?.textContent ?? 'null'),
      ).toEqual({
        step: 99,
        filter: 'persisted-value',
      });

      // 3. 以同一 widgetId 传入新 inline html 但不传 initialState：仍在脚本首次执行前同步恢复既有持久化状态，且不重复执行脚本
      const rerenderHtml = `<!doctype html>
<html>
  <body>
    <div id="rerender-out"></div>
    <script>
      window.__runs = (window.__runs || 0) + 1;
      document.getElementById('rerender-out').textContent =
        JSON.stringify({ runs: window.__runs, state: window.agyViz.initialState });
    </script>
  </body>
</html>`;
      const rerenderRes = await harness.mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: {
          widgetId,
          title: '同 ID 重渲染保留状态',
          html: rerenderHtml,
        },
      });
      await harness.hostBridge.sendToolInput({
        arguments: {
          widgetId,
          title: '同 ID 重渲染保留状态',
          html: rerenderHtml,
        },
      });
      await harness.hostBridge.sendToolResult(
        rerenderRes as Parameters<AppBridge['sendToolResult']>[0],
      );

      await waitForCondition(() => {
        const f = harness.viewerRoot.querySelector('iframe');
        const txt = f?.contentDocument?.getElementById('rerender-out')?.textContent ?? '';
        return txt.includes('persisted-value');
      });

      const rerenderIframe = harness.viewerRoot.querySelector('iframe') as HTMLIFrameElement;
      expect(
        JSON.parse(
          rerenderIframe.contentDocument?.getElementById('rerender-out')?.textContent ?? 'null',
        ),
      ).toEqual({
        runs: 1,
        state: { step: 99, filter: 'persisted-value' },
      });
    } finally {
      await harness.cleanup();
    }
  });
});
