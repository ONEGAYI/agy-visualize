// @vitest-environment happy-dom
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AppBridge, type McpUiHostContext } from '@modelcontextprotocol/ext-apps/app-bridge';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createVisualizeServer } from '../src/server/server.js';
import { DEFAULT_CHUNK_BYTES } from '../src/server/types.js';
import { createViewerChrome } from '../src/viewer/chrome.js';
import { normalizeWidgetHtml } from '../src/viewer/html-normalizer.js';
import { createViewerApp } from '../src/viewer/main.js';
import { mountWidgetFrame } from '../src/viewer/widget-frame.js';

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

async function waitForHappyDom(): Promise<void> {
  const happy = (window as unknown as { happyDOM?: { waitUntilComplete?: () => Promise<void> } })
    .happyDOM;
  if (happy?.waitUntilComplete) {
    await happy.waitUntilComplete();
  }
  await new Promise((resolve) => setTimeout(resolve, 15));
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('等待异步渲染条件超时');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('T2 契约测试：Viewer 渲染引擎、iframe srcdoc 隔离与 SEP-1865 Mock-Host 集成', () => {
  let tmpRoot: string;
  let dataDir: string;

  beforeEach(async () => {
    configureHappyDomForIframeScripts();
    document.body.innerHTML = '';
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-visualize-viewer-t2-'));
    dataDir = path.join(tmpRoot, 'data');
    await fs.mkdir(dataDir, { recursive: true });
  });

  afterEach(async () => {
    document.body.innerHTML = '';
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('html-normalizer 自动兼容局部片段、独立 SVG 与完整 <!DOCTYPE html> 文档，且零 eval/new Function', () => {
    const fragmentDoc = normalizeWidgetHtml('<div class="card">Hello</div><script>window.x=1;</script>', {
      frameId: 'f-frag',
    });
    expect(fragmentDoc.toLowerCase()).toContain('<!doctype html>');
    expect(fragmentDoc).toContain('<div class="card">Hello</div>');
    expect(fragmentDoc).toContain('window.x=1;');
    expect(fragmentDoc).not.toMatch(/\beval\s*\(|new\s+Function\b/);

    const svgSource =
      '<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"><rect width="120" height="60"/></svg>';
    const svgDoc = normalizeWidgetHtml(svgSource, { frameId: 'f-svg' });
    expect(svgDoc).toContain('<svg');
    expect(svgDoc).toContain('viewBox="0 0 120 60"');
    expect(svgDoc).not.toContain('<?xml');

    const fullHtml = `<!DOCTYPE html>
<html lang="zh-CN" class="custom-html">
  <head>
    <meta charset="UTF-8" />
    <style>.kpi { color: rgb(16, 185, 129); }</style>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex/dist/katex.min.css" />
    <script>window.__headStep = 1;</script>
  </head>
  <body class="custom-body" data-widget="kpi">
    <div class="kpi">99%</div>
    <script>window.__bodyStep = 2;</script>
  </body>
</html>`;
    const fullDoc = normalizeWidgetHtml(fullHtml, { frameId: 'f-full' });
    expect(fullDoc).toContain('lang="zh-CN"');
    expect(fullDoc).toContain('custom-html');
    expect(fullDoc).toContain('class="custom-body"');
    expect(fullDoc).toContain('data-widget="kpi"');
    expect(fullDoc).toContain('.kpi { color: rgb(16, 185, 129); }');
    expect(fullDoc).toContain('https://cdn.jsdelivr.net/npm/katex/dist/katex.min.css');
    expect(fullDoc).toContain('window.__headStep = 1;');
    expect(fullDoc).toContain('window.__bodyStep = 2;');
    expect(fullDoc).not.toMatch(/\beval\s*\(|new\s+Function\b/);
  });

  it('chrome 提供固定外边框与紧凑顶栏骨架，widget-frame 顺序执行多段脚本、先注入钩子、隔离重绘并展示错误横幅', async () => {
    const viewerRoot = document.createElement('div');
    document.body.appendChild(viewerRoot);

    const chrome = createViewerChrome(viewerRoot, {
      title: '交互式指标卡',
      surface: 'inline',
    });

    expect(viewerRoot.querySelector('.agy-viz-viewer')).not.toBeNull();
    expect(viewerRoot.querySelector('.agy-viz-topbar')?.textContent).toContain('交互式指标卡');
    expect(chrome.actionsSlot).toBeDefined();
    expect(chrome.errorSlot).toBeDefined();

    // 1. 测试多段 script 顺序执行 + onBeforeUserScripts / onThemeUpdate 同步前置注入
    const frame1 = mountWidgetFrame({
      container: chrome.frameHost,
      html: `
        <!doctype html>
        <html>
          <head><script>window.__seq = ['head'];</script></head>
          <body>
            <div id="marker"></div>
            <script>window.__seq.push('body1');</script>
            <script>
              window.__seq.push('body2');
              window.__sawBridge = Boolean(window.agyViz && window.agyViz.widgetId === 'w-hook');
              window.__sawThemeVar = document.documentElement.style.getPropertyValue('--color-text-primary');
              document.getElementById('marker').textContent = window.__seq.join('->');
            </script>
          </body>
        </html>
      `,
      surface: 'inline',
      maxHeight: 400,
      hooks: {
        onThemeUpdate: (frameDoc) => {
          frameDoc.documentElement.style.setProperty('--color-text-primary', '#0f172a');
        },
        onBeforeUserScripts: (frameWin) => {
          (frameWin as unknown as { agyViz?: { widgetId: string } }).agyViz = {
            widgetId: 'w-hook',
          };
        },
      },
      onError: (err) => chrome.showError(err),
    });

    await waitForHappyDom();

    const win1 = frame1.iframe.contentWindow as unknown as {
      __seq?: string[];
      __sawBridge?: boolean;
      __sawThemeVar?: string;
    };
    expect(win1.__seq).toEqual(['head', 'body1', 'body2']);
    expect(win1.__sawBridge).toBe(true);
    expect(win1.__sawThemeVar).toBe('#0f172a');
    expect(frame1.iframe.contentDocument?.getElementById('marker')?.textContent).toBe(
      'head->body1->body2',
    );
    expect(chrome.errorSlot.hidden).toBe(true);

    // 2. 重绘新 Widget 时销毁旧 iframe（清除 JS 域残留）并捕获运行时错误展示可展开报错横幅
    const frame2 = mountWidgetFrame({
      container: chrome.frameHost,
      html: `
        <div id="broken">内容</div>
        <script>
          window.__leaked = window.__seq ? 'LEAKED' : 'CLEAN';
          throw new Error('自定义图表脚本异常 42');
        </script>
      `,
      surface: 'inline',
      maxHeight: 350,
      onError: (err) => chrome.showError(err),
    });

    await waitForHappyDom();

    expect(chrome.frameHost.querySelectorAll('iframe')).toHaveLength(1);
    const win2 = frame2.iframe.contentWindow as unknown as { __leaked?: string };
    expect(win2.__leaked).toBe('CLEAN');

    await waitForCondition(() => !chrome.errorSlot.hidden);
    expect(chrome.errorSlot.textContent).toContain('自定义图表脚本异常 42');

    // 验证可展开/收起错误详情
    const toggleBtn = chrome.errorSlot.querySelector('button[data-action="toggle-error-details"]') as
      | HTMLButtonElement
      | null;
    expect(toggleBtn).not.toBeNull();
    const detailsEl = chrome.errorSlot.querySelector('[data-role="error-details"]') as HTMLElement;
    expect(detailsEl.hidden).toBe(true);
    toggleBtn?.click();
    expect(detailsEl.hidden).toBe(false);
    toggleBtn?.click();
    expect(detailsEl.hidden).toBe(true);

    // 3. 验证子 iframe 上报高度与 Inline maxHeight 限制
    window.postMessage(
      {
        type: 'agy-viz:frame-resize',
        frameId: frame2.frameId,
        height: 1200,
      },
      '*',
    );
    await waitForCondition(() => frame2.iframe.style.height === '350px');
    expect(frame2.iframe.style.height).toBe('350px');

    // 4. 验证 unhandledrejection 异步错误同样触发错误横幅
    const frame3 = mountWidgetFrame({
      container: chrome.frameHost,
      html: `<div>async</div>`,
      surface: 'inline',
      onError: (err) => chrome.showError(err),
    });
    chrome.clearError();
    window.postMessage(
      {
        type: 'agy-viz:frame-error',
        frameId: frame3.frameId,
        error: { kind: 'promise', message: '未捕获的异步拒绝' },
      },
      '*',
    );
    await waitForCondition(() => !chrome.errorSlot.hidden);
    expect(chrome.errorSlot.textContent).toContain('异步脚本异常');
    expect(chrome.errorSlot.textContent).toContain('未捕获的异步拒绝');
    frame3.destroy();
  });

  it('Viewer + SEP-1865 AppBridge Mock-Host 端到端联动：同步主题并自动拉取 >512 KiB 多分块 Widget 渲染', async () => {
    const server = createVisualizeServer({ dataDir });
    const mcpClient = new Client({ name: 'mock-host-mcp-client', version: '0.1.0' });
    const [mcpClientTransport, mcpServerTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(mcpServerTransport), mcpClient.connect(mcpClientTransport)]);

    // 构建超过 512 KiB 的测试 HTML（含中文及主题 CSS 变量读取）
    const filler = '<span class="item">数据节点</span>'.repeat(24000);
    const largeWidgetHtml = `<!doctype html>
<html>
  <body>
    <div id="summary" data-count="1">正在加载</div>
    <div id="payload">${filler}</div>
    <script>
      document.getElementById('summary').textContent =
        'RENDERED_OK:' + document.querySelectorAll('.item').length +
        ':theme=' + document.documentElement.getAttribute('data-theme') +
        ':var=' + document.documentElement.style.getPropertyValue('--color-background-primary');
    </script>
  </body>
</html>`;
    expect(Buffer.byteLength(largeWidgetHtml, 'utf8')).toBeGreaterThan(DEFAULT_CHUNK_BYTES);

    const toolResult = await mcpClient.callTool({
      name: 'render_inline_widget',
      arguments: {
        title: '大数据分块可视化',
        html: largeWidgetHtml,
        maxHeight: 600,
      },
    });
    expect(toolResult.isError).not.toBe(true);
    expect(JSON.stringify(toolResult)).not.toContain('RENDERED_OK');

    const [hostBridgeTransport, viewerAppTransport] = InMemoryTransport.createLinkedPair();
    const hostBridge = new AppBridge(
      mcpClient,
      { name: 'mock-agy-host', version: '1.0.0' },
      { serverTools: {}, openLinks: {} },
      {
        hostContext: {
          theme: 'dark',
          displayMode: 'inline',
          styles: {
            variables: {
              '--color-background-primary': '#0b1120',
              '--color-text-primary': '#f8fafc',
            } as NonNullable<NonNullable<McpUiHostContext['styles']>['variables']>,
          },
        },
      },
    );

    let hostInitialized = false;
    hostBridge.oninitialized = () => {
      hostInitialized = true;
    };

    const viewerRoot = document.createElement('div');
    viewerRoot.id = 'agy-viewer-root';
    document.body.appendChild(viewerRoot);

    await hostBridge.connect(hostBridgeTransport);
    const controller = await createViewerApp({
      root: viewerRoot,
      transport: viewerAppTransport,
    });

    try {
      await waitForCondition(() => hostInitialized);

      // 模拟宿主先发送不含 html 原文的 tool-input（如 filePath 模式），再发送轻量 Handle result
      await hostBridge.sendToolInput({
        arguments: {
          title: '大数据分块可视化',
          filePath: 'D:\\mock\\big.html',
        },
      });
      await hostBridge.sendToolResult(toolResult as Parameters<AppBridge['sendToolResult']>[0]);

      await waitForCondition(() => {
        const iframe = viewerRoot.querySelector('iframe');
        const txt = iframe?.contentDocument?.getElementById('summary')?.textContent ?? '';
        return txt.startsWith('RENDERED_OK:');
      });

      const iframe = viewerRoot.querySelector('iframe') as HTMLIFrameElement;
      expect(iframe).not.toBeNull();
      expect(viewerRoot.querySelector('.agy-viz-topbar')?.textContent).toContain('大数据分块可视化');

      const summaryText = iframe.contentDocument?.getElementById('summary')?.textContent ?? '';
      expect(summaryText).toBe('RENDERED_OK:24000:theme=dark:var=#0b1120');

      // 测试宿主切换为亮色主题时实时同步到外层与子 iframe
      hostBridge.setHostContext({
        theme: 'light',
        displayMode: 'inline',
        styles: {
          variables: {
            '--color-background-primary': '#ffffff',
            '--color-text-primary': '#0f172a',
          } as NonNullable<NonNullable<McpUiHostContext['styles']>['variables']>,
        },
      });

      await waitForCondition(
        () => iframe.contentDocument?.documentElement.getAttribute('data-theme') === 'light',
      );
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
      expect(
        iframe.contentDocument?.documentElement.style.getPropertyValue('--color-background-primary'),
      ).toBe('#ffffff');

      // 测试 ontoolinput 带 inline html 时即刻响应渲染且紧随其后的 ontoolresult 不重复重载脚本
      const inlineArgs = {
        title: '即刻内联图',
        html: '<div id="once">0</div><script>window.__runCount = (window.__runCount || 0) + 1; document.getElementById("once").textContent = String(window.__runCount);</script>',
      };
      const inlineRes = await mcpClient.callTool({
        name: 'render_inline_widget',
        arguments: inlineArgs,
      });
      await hostBridge.sendToolInput({ arguments: inlineArgs });
      await waitForCondition(() => {
        const f = viewerRoot.querySelector('iframe');
        return f?.contentDocument?.getElementById('once')?.textContent === '1';
      });
      await hostBridge.sendToolResult(inlineRes as Parameters<AppBridge['sendToolResult']>[0]);
      await waitForHappyDom();
      const afterIframe = viewerRoot.querySelector('iframe') as HTMLIFrameElement;
      expect(afterIframe.contentDocument?.getElementById('once')?.textContent).toBe('1');
      expect(viewerRoot.querySelector('.agy-viz-topbar')?.textContent).toContain('即刻内联图');
    } finally {
      await controller.destroy();
      await hostBridge.close();
      await mcpClient.close();
      await server.close();
    }
  });
});
