// @vitest-environment happy-dom
import { attachOfflineLibsToFrame } from '../src/viewer/offline-libs.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AppBridge, type McpUiHostContext } from '@modelcontextprotocol/ext-apps/app-bridge';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createVisualizeServer } from '../src/server/server.js';
import { createViewerApp } from '../src/viewer/main.js';
import { mountWidgetFrame } from '../src/viewer/widget-frame.js';
import { SEP_1865_VARIABLE_KEYS, createThemeController } from '../src/viewer/theme.js';

function configureHappyDom(): void {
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

  // happy-dom 无真实文本排版引擎，补充 SVG 测量兜底以实测 Mermaid 完整渲染管线
  const svgProto = (window as unknown as { SVGElement?: { prototype?: Record<string, unknown> } })
    .SVGElement?.prototype;
  if (svgProto) {
    svgProto.getBBox = () => ({ x: 0, y: 0, width: 100, height: 24 });
    svgProto.getComputedTextLength = () => 64;
  }
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 4000,
  describeFailure?: () => string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      const detail = describeFailure ? `: ${describeFailure()}` : '';
      throw new Error(`等待异步渲染或状态同步超时${detail}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

function createMockCanvasContext(canvas: HTMLCanvasElement) {
  return {
    canvas,
    save() {},
    restore() {},
    scale() {},
    translate() {},
    rotate() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    rect() {},
    fillRect() {},
    strokeRect() {},
    clearRect() {},
    fill() {},
    stroke() {},
    measureText: () => ({ width: 20 }),
    fillText() {},
    strokeText() {},
    setTransform() {},
    resetTransform() {},
    clip() {},
    setLineDash() {},
    getLineDash: () => [],
    quadraticCurveTo() {},
    bezierCurveTo() {},
    drawImage() {},
    createLinearGradient: () => ({ addColorStop() {} }),
  };
}

function installUnsafeEvalTrap(): () => void {
  const origGlobalEval = globalThis.eval;
  const origGlobalFunction = globalThis.Function;
  const origWinEval = window.eval;
  const origWinFunction = window.Function;

  const trapEval = () => {
    throw new Error('CSP_BLOCKED_UNSAFE_EVAL: eval() is forbidden');
  };
  const trapFunction = new Proxy(origGlobalFunction, {
    construct() {
      throw new Error('CSP_BLOCKED_UNSAFE_EVAL: new Function() is forbidden');
    },
    apply() {
      throw new Error('CSP_BLOCKED_UNSAFE_EVAL: Function() is forbidden');
    },
  });

  (globalThis as { eval: unknown }).eval = trapEval;
  (globalThis as { Function: unknown }).Function = trapFunction;
  (window as unknown as { eval: unknown }).eval = trapEval;
  (window as unknown as { Function: unknown }).Function = trapFunction;

  return () => {
    (globalThis as { eval: unknown }).eval = origGlobalEval;
    (globalThis as { Function: unknown }).Function = origGlobalFunction;
    (window as unknown as { eval: unknown }).eval = origWinEval;
    (window as unknown as { Function: unknown }).Function = origWinFunction;
  };
}

describe('T5 契约测试：5 大离线库零 unsafe-eval 运行时与双向主题映射', () => {
  let tmpRoot: string;
  let dataDir: string;

  beforeEach(async () => {
    configureHappyDom();
    document.body.innerHTML = '';
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-visualize-viewer-t5-'));
    dataDir = path.join(tmpRoot, 'data');
    await fs.mkdir(dataDir, { recursive: true });
  });

  afterEach(async () => {
    document.body.innerHTML = '';
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('严禁 eval / new Function 条件下完成 5 大离线库注入、Tailwind 增量样式生成与自动渲染', async () => {
    const restoreTrap = installUnsafeEvalTrap();
    try {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const themeCtrl = createThemeController('light');
      themeCtrl.updateFromHostContext({
        theme: 'light',
        styles: {
          variables: {
            '--color-background-primary': '#ffffff',
            '--color-background-secondary': '#f8fafc',
            '--color-text-primary': '#0f172a',
            '--color-border-primary': '#cbd5e1',
          } as NonNullable<NonNullable<McpUiHostContext['styles']>['variables']>,
        },
      });

      const widgetHtml = `
        <div id="root" class="flex grid-cols-2 sm:grid-cols-3 md:flex-row dark:bg-slate-800 hover:opacity-80 bg-[var(--card)] text-[var(--foreground)] border-b border-[var(--card-border)]">
          <i id="icon-act" data-lucide="activity"></i>
          <span id="math-inline" data-katex="E = mc^2"></span>
          <div id="math-class" class="katex-expr">\\frac{1}{2}</div>
          <div id="mmd-auto" class="mermaid">graph TD
A[Start] --&gt; B[End]</div>
          <pre id="mmd-pie" class="mermaid">pie
"Yes": 70
"No": 30</pre>
          <canvas id="chart-canvas" width="300" height="150"></canvas>
        </div>
        <script>
          window.__hasChart = typeof window.Chart === 'function';
          window.__hasMermaid = Boolean(window.mermaid && typeof window.mermaid.initialize === 'function' && typeof window.mermaid.render === 'function');
          window.__hasLucide = Boolean(window.lucide && typeof window.lucide.createIcons === 'function' && window.lucide.icons);
          window.__hasKatex = Boolean(window.katex && typeof window.katex.renderToString === 'function' && typeof window.katex.render === 'function');
          window.__manualKatex = window.katex.renderToString('x^2 + y^2 = z^2');
        </script>
      `;

      const frame = mountWidgetFrame({
        container,
        html: widgetHtml,
        surface: 'inline',
        maxHeight: 600,
        hooks: {
          onThemeUpdate: (frameDoc) => {
            themeCtrl.applyToDocument(frameDoc);
          },
          onBeforeUserScripts: (frameWin, frameDoc) => {
            // 同步为子 iframe 内 happy-dom SVGElement 提供测量桩并封锁子域 eval / Function
            const fSvgProto = (
              frameWin as unknown as { SVGElement?: { prototype?: Record<string, unknown> } }
            ).SVGElement?.prototype;
            if (fSvgProto) {
              fSvgProto.getBBox = () => ({ x: 0, y: 0, width: 100, height: 24 });
              fSvgProto.getComputedTextLength = () => 64;
            }
            (frameWin as unknown as { eval: unknown }).eval = () => {
              throw new Error('FRAME_CSP_BLOCKED_EVAL');
            };
            (frameWin as unknown as { Function: unknown }).Function = new Proxy(
              Function,
              {
                construct() {
                  throw new Error('FRAME_CSP_BLOCKED_NEW_FUNCTION');
                },
                apply() {
                  throw new Error('FRAME_CSP_BLOCKED_FUNCTION');
                },
              },
            );
            attachOfflineLibsToFrame(frameWin, frameDoc, themeCtrl.getState());
          },
        },
      });

      const fWin = frame.iframe.contentWindow as unknown as {
        __hasChart?: boolean;
        __hasMermaid?: boolean;
        __hasLucide?: boolean;
        __hasKatex?: boolean;
        __manualKatex?: string;
        Chart?: new (
          ctx: unknown,
          config: unknown,
        ) => { ctx: unknown; canvas: HTMLCanvasElement | null; config: { type: string }; destroy(): void };
        mermaid?: {
          initialize(opts: Record<string, unknown>): void;
          render(id: string, text: string): Promise<{ svg: string }>;
          run(opts?: Record<string, unknown>): Promise<void>;
        };
        katex?: {
          render(expr: string, el: HTMLElement, opts?: Record<string, unknown>): void;
          renderToString(expr: string, opts?: Record<string, unknown>): string;
        };
      };
      const fDoc = frame.iframe.contentDocument!;

      // 1. 等待 Tailwind、KaTeX CSS/公式、Lucide、Mermaid 自动渲染完成
      await waitForCondition(
        () => {
          const tw = fDoc.head?.querySelector('style[data-agy-viz-tailwind="true"]')?.textContent ?? '';
          const hasSvgIcon = Boolean(fDoc.querySelector('#root svg.lucide-activity'));
          const hasAutoKatex = Boolean(fDoc.querySelector('#math-inline .katex'));
          const hasClassKatex = Boolean(fDoc.querySelector('#math-class .katex'));
          const hasMermaidSvg = Boolean(fDoc.querySelector('#mmd-auto svg'));
          const hasPieSvg = Boolean(fDoc.querySelector('#mmd-pie svg'));
          return (
            tw.includes('.flex') &&
            tw.includes('grid-cols-2') &&
            hasSvgIcon &&
            hasAutoKatex &&
            hasClassKatex &&
            hasMermaidSvg &&
            hasPieSvg
          );
        },
        4000,
        () =>
          JSON.stringify({
            twLen: (fDoc.head?.querySelector('style[data-agy-viz-tailwind="true"]')?.textContent ?? '').length,
            hasSvgIcon: Boolean(fDoc.querySelector('#root svg.lucide-activity')),
            hasAutoKatex: Boolean(fDoc.querySelector('#math-inline .katex')),
            hasClassKatex: Boolean(fDoc.querySelector('#math-class .katex')),
            hasMermaidSvg: Boolean(fDoc.querySelector('#mmd-auto svg')),
            hasPieSvg: Boolean(fDoc.querySelector('#mmd-pie svg')),
            mmdHtml: fDoc.querySelector('#mmd-auto')?.outerHTML,
            pieHtml: fDoc.querySelector('#mmd-pie')?.outerHTML,
          }),
      );

      expect(fWin.__hasChart).toBe(true);
      expect(fWin.__hasMermaid).toBe(true);
      expect(fWin.__hasLucide).toBe(true);
      expect(fWin.__hasKatex).toBe(true);
      expect(fWin.__manualKatex).toContain('katex');

      // 2. 验证 Tailwind 响应式、dark、hover 与任意值方括号 CSS 规则生成
      const twStyle = fDoc.head.querySelector('style[data-agy-viz-tailwind="true"]')?.textContent ?? '';
      expect(twStyle).toContain('.flex{display:flex;}');
      expect(twStyle).toContain('grid-cols-2');
      expect(twStyle).toContain('@media (min-width: 640px)');
      expect(twStyle).toContain('@media (min-width: 768px)');
      expect(twStyle).toContain('.dark .dark\\:bg-slate-800');
      expect(twStyle).toContain('.hover\\:opacity-80:hover');
      expect(twStyle).toContain('background-color:var(--card)');
      expect(twStyle).toContain('color:var(--foreground)');
      expect(twStyle).toContain('border-color:var(--card-border)');

      // 3. 验证 DOM 增量变更触发 Tailwind 与 Lucide 自动补齐
      const dynamicDiv = fDoc.createElement('div');
      dynamicDiv.id = 'tw-dynamic';
      dynamicDiv.className = 'p-4 rounded-lg text-[var(--primary)]';
      dynamicDiv.innerHTML = '<i data-lucide="zap"></i><span id="dyn-katex" data-katex="a^2"></span>';
      fDoc.body.appendChild(dynamicDiv);

      await waitForCondition(() => {
        const css = fDoc.head.querySelector('style[data-agy-viz-tailwind="true"]')?.textContent ?? '';
        return (
          css.includes('.p-4') &&
          css.includes('color:var(--primary)') &&
          Boolean(dynamicDiv.querySelector('svg.lucide-zap')) &&
          Boolean(dynamicDiv.querySelector('#dyn-katex .katex'))
        );
      });

      // 4. 验证 KaTeX CSS 注入及手动 katex.render
      const katexStyle = fDoc.head.querySelector('style[data-agy-viz-katex="true"]')?.textContent ?? '';
      expect(katexStyle).toContain('.katex');
      const manualTarget = fDoc.createElement('div');
      fDoc.body.appendChild(manualTarget);
      fWin.katex!.render('\\sum_{i=1}^n i', manualTarget);
      expect(manualTarget.querySelector('.katex')).not.toBeNull();

      // 5. 验证 Chart.js 实例化与真实绘制路径（零 eval）
      const canvas = fDoc.getElementById('chart-canvas') as HTMLCanvasElement;
      const mockCtx = createMockCanvasContext(canvas);
      (canvas as unknown as { getContext: (id: string) => unknown }).getContext = (id: string) =>
        id === '2d' ? mockCtx : null;
      const chart = new fWin.Chart!(canvas, {
        type: 'bar',
        data: { labels: ['Q1', 'Q2'], datasets: [{ label: 'Revenue', data: [12, 19] }] },
        options: { animation: false, responsive: false },
      });
      expect(chart.ctx).toBe(mockCtx);
      expect(chart.canvas).toBe(canvas);
      expect(chart.config.type).toBe('bar');
      chart.destroy();

      // 6. 验证 Mermaid 手动 initialize + render + run（零 eval）
      fWin.mermaid!.initialize({ startOnLoad: false, securityLevel: 'loose', theme: 'default' });
      const rendered = await fWin.mermaid!.render('manual-mmd', 'graph LR\nX[Alpha] --> Y[Beta]');
      expect(rendered.svg).toContain('<svg');

      const manualRunDiv = fDoc.createElement('div');
      manualRunDiv.className = 'custom-mmd';
      manualRunDiv.textContent = 'graph LR\nM1[One] --> M2[Two]';
      fDoc.body.appendChild(manualRunDiv);
      await fWin.mermaid!.run({ querySelector: '.custom-mmd' });
      expect(manualRunDiv.querySelector('svg')).not.toBeNull();

      frame.destroy();
    } finally {
      restoreTrap();
    }
  });

  it('Mock-Host 端到端联动：76 个 SEP-1865 变量与 generative_ui/shadcn 双向映射、light↔dark 切换与 themechange 事件', async () => {
    const restoreTrap = installUnsafeEvalTrap();
    const server = createVisualizeServer({ dataDir });
    const mcpClient = new Client({ name: 't5-mock-host-mcp', version: '0.1.0' });
    const [mcpClientTransport, mcpServerTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(mcpServerTransport), mcpClient.connect(mcpClientTransport)]);

    const widgetHtml = `
      <div id="themed" class="bg-[var(--card)] text-[var(--foreground)] border border-[var(--card-border)] p-3">
        <i data-lucide="bar-chart-2"></i>
        <span data-katex="\\alpha + \\beta"></span>
      </div>
      <script>
        window.__themeEvents = [];
        window.addEventListener('themechange', function (e) {
          window.__themeEvents.push({ target: 'window', theme: e.detail && e.detail.theme });
        });
        document.addEventListener('themechange', function (e) {
          window.__themeEvents.push({ target: 'document', theme: e.detail && e.detail.theme });
        });
      </script>
    `;

    const toolRes = await mcpClient.callTool({
      name: 'render_inline_widget',
      arguments: { title: '双向主题与离线库', html: widgetHtml },
    });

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
              '--color-background-secondary': '#111827',
              '--color-background-tertiary': '#1e293b',
              '--color-text-primary': '#f8fafc',
              '--color-text-secondary': '#94a3b8',
              '--color-border-primary': '#334155',
              '--color-border-secondary': '#1f2937',
              '--color-text-info': '#60a5fa',
              '--color-text-danger': '#f87171',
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
      await hostBridge.sendToolInput({ arguments: { title: '双向主题与离线库', html: widgetHtml } });
      await hostBridge.sendToolResult(toolRes as Parameters<AppBridge['sendToolResult']>[0]);

      await waitForCondition(() => {
        const f = viewerRoot.querySelector('iframe');
        return Boolean(f?.contentDocument?.querySelector('svg.lucide-bar-chart-2'));
      });

      const iframe = viewerRoot.querySelector('iframe') as HTMLIFrameElement;
      const fWin = iframe.contentWindow as unknown as {
        __themeEvents?: Array<{ target: string; theme: string }>;
        mermaid?: { mermaidAPI?: { getConfig?: () => { theme?: string } } };
      };
      const fDoc = iframe.contentDocument!;
      const fRoot = fDoc.documentElement;
      const outerRoot = document.documentElement;

      expect(fWin.mermaid?.mermaidAPI?.getConfig?.().theme).toBe('dark');

      // 1. 校验 76 个 SEP-1865 变量清单完整覆盖，且 dark 模式映射准确
      expect(SEP_1865_VARIABLE_KEYS).toHaveLength(76);
      for (const root of [outerRoot, fRoot]) {
        expect(root.getAttribute('data-theme')).toBe('dark');
        expect(root.classList.contains('dark')).toBe(true);
        expect(root.classList.contains('light')).toBe(false);
        expect(root.style.colorScheme).toBe('dark');

        for (const sepKey of SEP_1865_VARIABLE_KEYS) {
          expect(root.style.getPropertyValue(sepKey)).not.toBe('');
        }

        expect(root.style.getPropertyValue('--background')).toBe('#0b1120');
        expect(root.style.getPropertyValue('--content')).toBe('#0b1120');
        expect(root.style.getPropertyValue('--card')).toBe('#111827');
        expect(root.style.getPropertyValue('--sidebar')).toBe('#111827');
        expect(root.style.getPropertyValue('--popover')).toBe('#111827');
        expect(root.style.getPropertyValue('--muted')).toBe('#1e293b');
        expect(root.style.getPropertyValue('--border')).toBe('#334155');
        expect(root.style.getPropertyValue('--card-border')).toBe('#1f2937');
        expect(root.style.getPropertyValue('--ring')).not.toBe('');
        expect(root.style.getPropertyValue('--foreground')).toBe('#f8fafc');
        expect(root.style.getPropertyValue('--muted-foreground')).toBe('#94a3b8');
        expect(root.style.getPropertyValue('--placeholder')).not.toBe('');
        expect(root.style.getPropertyValue('--code-foreground')).not.toBe('');
        expect(root.style.getPropertyValue('--primary')).toBe('#60a5fa');
        expect(root.style.getPropertyValue('--primary-foreground')).not.toBe('');
        expect(root.style.getPropertyValue('--secondary')).not.toBe('');
        expect(root.style.getPropertyValue('--secondary-foreground')).toBe('#f8fafc');
        expect(root.style.getPropertyValue('--accent')).not.toBe('');
        expect(root.style.getPropertyValue('--link')).toBe('#60a5fa');
        expect(root.style.getPropertyValue('--success')).not.toBe('');
        expect(root.style.getPropertyValue('--warning')).not.toBe('');
        expect(root.style.getPropertyValue('--error')).toBe('#f87171');
        expect(root.style.getPropertyValue('--destructive')).toBe('#f87171');

        for (let i = 1; i <= 6; i += 1) {
          const chartColor = root.style.getPropertyValue(`--chart-${i}`);
          const vizColor = root.style.getPropertyValue(`--viz-series-${i}`);
          expect(chartColor).not.toBe('');
          expect(vizColor).toBe(chartColor);
        }
      }

      const darkChart1 = fRoot.style.getPropertyValue('--chart-1');

      // 2. 实时切换为 light 主题
      fWin.__themeEvents = [];
      hostBridge.setHostContext({
        theme: 'light',
        displayMode: 'inline',
        styles: {
          variables: {
            '--color-background-primary': '#ffffff',
            '--color-background-secondary': '#f1f5f9',
            '--color-text-primary': '#0f172a',
            '--color-border-primary': '#cbd5e1',
          } as NonNullable<NonNullable<McpUiHostContext['styles']>['variables']>,
        },
      });

      await waitForCondition(() => fRoot.getAttribute('data-theme') === 'light');

      expect(outerRoot.classList.contains('light')).toBe(true);
      expect(outerRoot.classList.contains('dark')).toBe(false);
      expect(fRoot.classList.contains('light')).toBe(true);
      expect(fRoot.classList.contains('dark')).toBe(false);
      expect(fRoot.style.colorScheme).toBe('light');

      expect(fRoot.style.getPropertyValue('--color-background-primary')).toBe('#ffffff');
      expect(fRoot.style.getPropertyValue('--background')).toBe('#ffffff');
      expect(fRoot.style.getPropertyValue('--card')).toBe('#f1f5f9');
      expect(fRoot.style.getPropertyValue('--foreground')).toBe('#0f172a');
      expect(fRoot.style.getPropertyValue('--border')).toBe('#cbd5e1');
      expect(fRoot.style.getPropertyValue('--chart-1')).not.toBe(darkChart1);
      expect(fWin.__themeEvents).toEqual([
        { target: 'document', theme: 'light' },
        { target: 'window', theme: 'light' },
      ]);
      expect(fWin.mermaid?.mermaidAPI?.getConfig?.().theme).toBe('default');

      // 3. 仅传 theme: 'dark'（不重复下发 variables）切回暗色，fallback 亦须随主题切换
      fWin.__themeEvents = [];
      hostBridge.setHostContext({ theme: 'dark', displayMode: 'inline' });
      await waitForCondition(() => fRoot.getAttribute('data-theme') === 'dark');

      expect(fRoot.style.getPropertyValue('--background')).not.toBe('#ffffff');
      expect(fRoot.style.getPropertyValue('--foreground')).not.toBe('#0f172a');
      expect(fRoot.style.getPropertyValue('--chart-1')).toBe(darkChart1);
      expect(fWin.__themeEvents).toEqual([
        { target: 'document', theme: 'dark' },
        { target: 'window', theme: 'dark' },
      ]);
      expect(fWin.mermaid?.mermaidAPI?.getConfig?.().theme).toBe('dark');

      // 4. 反向映射验证：当仅传入 shadcn 变量时自动反哺 --color-*
      const reverseCtrl = createThemeController('light');
      reverseCtrl.updateFromHostContext({
        theme: 'light',
        styles: {
          variables: {
            '--background': '#fafafa',
            '--card': '#f5f5f5',
            '--foreground': '#171717',
            '--border': '#d4d4d4',
          } as unknown as NonNullable<NonNullable<McpUiHostContext['styles']>['variables']>,
        },
      });
      const reverseState = reverseCtrl.getState();
      expect(reverseState.variables['--color-background-primary']).toBe('#fafafa');
      expect(reverseState.variables['--color-background-secondary']).toBe('#f5f5f5');
      expect(reverseState.variables['--color-text-primary']).toBe('#171717');
      expect(reverseState.variables['--color-border-primary']).toBe('#d4d4d4');
    } finally {
      restoreTrap();
      await controller.destroy();
      await hostBridge.close();
      await mcpClient.close();
      await server.close();
    }
  });
});
