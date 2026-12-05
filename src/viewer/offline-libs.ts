import { createGenerator, type UnoGenerator } from '@unocss/core';
import presetWind3 from '@unocss/preset-wind3';
import Chart from 'chart.js/auto';
import katex from 'katex';
import katexCss from 'katex/dist/katex.min.css?inline';
import { createElement as lucideCreateElement, createIcons as lucideCreateIcons, icons as lucideIcons } from 'lucide';
import mermaid from 'mermaid';
import { config as configureZod } from 'zod/v4/core';
import type { ThemeState } from './theme.js';

// 禁用 Zod v4 的 new Function JIT 编译，确保严格满足 AGY 无 'unsafe-eval' 的 CSP
configureZod({ jitless: true });

const TAILWIND_STYLE_ATTR = 'data-agy-viz-tailwind';
const KATEX_STYLE_ATTR = 'data-agy-viz-katex';
const KATEX_TEST_FALLBACK_CSS =
  '.katex{font:normal 1.21em KaTeX_Main,Times New Roman,serif;line-height:1.2;text-indent:0}';
const RESOLVED_KATEX_CSS =
  katexCss && katexCss.includes('.katex') ? katexCss : KATEX_TEST_FALLBACK_CSS;
const BORDER_PREFLIGHT_CSS =
  ':where([class*="border"],[class*="divide-"],[class*="divide-"]>:not([hidden])~:not([hidden])){border-width:0;border-style:solid;border-color:var(--border,rgba(148,163,184,0.35));}';

let unoGeneratorPromise: Promise<UnoGenerator> | null = null;
let mermaidQueue: Promise<void> = Promise.resolve();
let mermaidRenderSeq = 0;

function getUnoGenerator(): Promise<UnoGenerator> {
  if (!unoGeneratorPromise) {
    unoGeneratorPromise = createGenerator({
      presets: [
        presetWind3({
          dark: 'class',
          preflight: 'on-demand',
        }),
      ],
    });
  }
  return unoGeneratorPromise;
}

/**
 * 预热离线 Tailwind 引擎，缩短首个 Widget 挂载后的首次扫描延迟。
 */
export function prewarmOfflineLibs(): Promise<void> {
  return getUnoGenerator().then(() => undefined);
}

function enqueueMermaidTask<T>(task: () => Promise<T>): Promise<T> {
  const next = mermaidQueue.then(task, task);
  mermaidQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function isElementNode(value: unknown): value is Element {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'nodeType' in value &&
      (value as { nodeType?: unknown }).nodeType === 1 &&
      'tagName' in value,
  );
}

function isNodeCollection(value: unknown): value is ArrayLike<Element> {
  return Boolean(
    value &&
      typeof value === 'object' &&
      !isElementNode(value) &&
      'length' in value &&
      typeof (value as { length?: unknown }).length === 'number',
  );
}

function collectClassTokens(doc: Document): Set<string> {
  const tokens = new Set<string>();
  const root = doc.documentElement;
  if (!root) return tokens;

  const elements = root.querySelectorAll('[class]');
  for (const el of Array.from(elements)) {
    const rawClass = el.getAttribute('class');
    if (!rawClass) continue;
    const parts = rawClass.trim().split(/\s+/);
    for (const part of parts) {
      if (part) {
        tokens.add(part);
      }
    }
  }
  return tokens;
}

function setsHaveSameItems(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function ensureHeadStyle(doc: Document, attrName: string): HTMLStyleElement | null {
  const head = doc.head ?? doc.documentElement;
  if (!head) return null;
  let styleEl = head.querySelector(`style[${attrName}="true"]`) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = doc.createElement('style');
    styleEl.setAttribute(attrName, 'true');
    head.appendChild(styleEl);
  }
  return styleEl;
}

function createFrameKatexProxy() {
  return {
    ...katex,
    version: katex.version,
    ParseError: katex.ParseError,
    SETTINGS_SCHEMA: (katex as unknown as { SETTINGS_SCHEMA?: unknown }).SETTINGS_SCHEMA,
    renderToString: (expression: string, options?: Parameters<typeof katex.renderToString>[1]) =>
      katex.renderToString(expression, options),
    render: (
      expression: string,
      baseNode: HTMLElement,
      options?: Parameters<typeof katex.renderToString>[1],
    ) => {
      // 使用 renderToString + innerHTML 避免跨 iframe Realm 的 document.createElement 与 quirks 检测差异
      baseNode.innerHTML = katex.renderToString(expression, options);
    },
  };
}

function createFrameLucideProxy(frameDoc: Document) {
  return {
    icons: lucideIcons,
    createElement: lucideCreateElement,
    createIcons: (options: Parameters<typeof lucideCreateIcons>[0] = {}) =>
      lucideCreateIcons({
        icons: lucideIcons,
        root: frameDoc,
        ...options,
      }),
  };
}

interface FrameMermaidState {
  config: Record<string, unknown>;
  userLockedTheme: boolean;
}

function resolveMermaidTheme(theme: ThemeState['theme']): 'dark' | 'default' {
  return theme === 'dark' ? 'dark' : 'default';
}

function createFrameMermaidProxy(
  frameDoc: Document,
  initialTheme: ThemeState['theme'],
) {
  const state: FrameMermaidState = {
    config: {
      startOnLoad: false,
      securityLevel: 'loose',
      theme: resolveMermaidTheme(initialTheme),
    },
    userLockedTheme: false,
  };

  const applyConfig = () => {
    mermaid.initialize(state.config);
  };

  const renderInFrame = async (
    id: string,
    text: string,
    svgContainingElement?: Element,
  ) => {
    return enqueueMermaidTask(async () => {
      applyConfig();
      const hostDoc = typeof document !== 'undefined' ? document : frameDoc;
      const hostBody = hostDoc.body ?? hostDoc.documentElement;
      const scratch = hostBody ? hostDoc.createElement('div') : undefined;
      if (scratch && hostBody) {
        scratch.setAttribute('aria-hidden', 'true');
        scratch.style.cssText =
          'position:fixed;left:-99999px;top:-99999px;visibility:hidden;pointer-events:none;';
        hostBody.appendChild(scratch);
      }
      let result: Awaited<ReturnType<typeof mermaid.render>>;
      try {
        // Mermaid 内部部分图种（如 flowchart）会通过全局 document 查询临时 SVG，故在宿主文档离屏容器渲染后再回填至子 iframe
        result = await mermaid.render(id, text, scratch);
      } finally {
        scratch?.remove();
      }
      if (svgContainingElement) {
        svgContainingElement.innerHTML = result.svg;
        result.bindFunctions?.(svgContainingElement);
      }
      return result;
    });
  };

  const runInFrame = async (
    options: {
      querySelector?: string;
      nodes?: Element | ArrayLike<Element> | Iterable<Element>;
      postRenderCallback?: (id: string) => unknown;
      suppressErrors?: boolean;
    } = {},
  ) => {
    let resolvedNodes: HTMLElement[];
    if (options.nodes) {
      if (isElementNode(options.nodes)) {
        resolvedNodes = [options.nodes as HTMLElement];
      } else if (isNodeCollection(options.nodes)) {
        resolvedNodes = Array.from(options.nodes) as HTMLElement[];
      } else {
        resolvedNodes = Array.from(options.nodes) as HTMLElement[];
      }
    } else {
      const selector = options.querySelector ?? '.mermaid';
      resolvedNodes = Array.from(frameDoc.querySelectorAll(selector)) as HTMLElement[];
    }
    if (resolvedNodes.length === 0) return;

    let firstError: unknown;
    for (const element of resolvedNodes) {
      if (element.getAttribute('data-processed') === 'true') {
        continue;
      }
      const source = (element.textContent ?? '').trim();
      if (!source) continue;
      element.setAttribute('data-processed', 'true');
      const diagramId = `agy-mmd-run-${++mermaidRenderSeq}`;
      try {
        const { svg, bindFunctions } = await renderInFrame(diagramId, source);
        element.innerHTML = svg;
        if (options.postRenderCallback) {
          await options.postRenderCallback(diagramId);
        }
        bindFunctions?.(element);
      } catch (err) {
        if (!firstError) {
          firstError = err;
        }
        if (!options.suppressErrors) {
          throw err;
        }
      }
    }
    if (firstError && !options.suppressErrors) {
      throw firstError;
    }
  };

  const proxy = {
    startOnLoad: false,
    mermaidAPI: mermaid.mermaidAPI,
    parse: mermaid.parse.bind(mermaid),
    parseError: mermaid.parseError,
    setParseErrorHandler: mermaid.setParseErrorHandler.bind(mermaid),
    registerExternalDiagrams: mermaid.registerExternalDiagrams?.bind(mermaid),
    registerLayoutLoaders: mermaid.registerLayoutLoaders?.bind(mermaid),
    initialize(userOptions: Record<string, unknown> = {}) {
      if (typeof userOptions.theme === 'string' && userOptions.theme.trim().length > 0) {
        state.userLockedTheme = true;
      }
      state.config = {
        ...state.config,
        ...userOptions,
        startOnLoad: userOptions.startOnLoad ?? false,
      };
      applyConfig();
    },
    render: renderInFrame,
    run: runInFrame,
    async init(
      config?: Record<string, unknown>,
      nodes?: string | Element | ArrayLike<Element>,
      callback?: (id: string) => unknown,
    ) {
      if (config) {
        proxy.initialize(config);
      }
      if (typeof nodes === 'string') {
        await runInFrame({ querySelector: nodes, postRenderCallback: callback });
      } else if (nodes) {
        await runInFrame({ nodes, postRenderCallback: callback });
      } else {
        await runInFrame({ querySelector: '.mermaid', postRenderCallback: callback });
      }
    },
    updateTheme(theme: ThemeState['theme']) {
      if (!state.userLockedTheme) {
        state.config = {
          ...state.config,
          theme: resolveMermaidTheme(theme),
        };
      }
      applyConfig();
    },
  };

  applyConfig();
  return proxy;
}

const attachedFrames = new WeakSet<Window>();

/**
 * 在同源 srcdoc iframe 用户脚本执行前注入 5 大离线核心库共享引用与自动渲染观察器：
 * - Tailwind 运行时（@unocss/core + @unocss/preset-wind3，严格零 eval）
 * - Chart.js（chart.js/auto）
 * - Mermaid（支持自动跟随亮暗主题与自动/手动渲染）
 * - Lucide（全量图标集 + 自动替换 [data-lucide]）
 * - KaTeX（离线样式仅保留 woff2 + 自动渲染 [data-katex] / .katex-expr）
 */
export function attachOfflineLibsToFrame(
  frameWindow: Window,
  frameDoc: Document,
  themeState: ThemeState,
): void {
  const typedWin = frameWindow as unknown as {
    Chart?: typeof Chart;
    mermaid?: ReturnType<typeof createFrameMermaidProxy>;
    lucide?: ReturnType<typeof createFrameLucideProxy>;
    katex?: ReturnType<typeof createFrameKatexProxy>;
  };

  // 1. 注入 KaTeX 离线 CSS 与 5 大全局库引用（确保在用户脚本执行前同步就绪）
  const katexStyle = ensureHeadStyle(frameDoc, KATEX_STYLE_ATTR);
  if (katexStyle && katexStyle.textContent !== RESOLVED_KATEX_CSS) {
    katexStyle.textContent = RESOLVED_KATEX_CSS;
  }
  ensureHeadStyle(frameDoc, TAILWIND_STYLE_ATTR);

  const frameKatex = createFrameKatexProxy();
  const frameLucide = createFrameLucideProxy(frameDoc);
  const frameMermaid = typedWin.mermaid ?? createFrameMermaidProxy(frameDoc, themeState.theme);

  typedWin.Chart = Chart;
  typedWin.katex = frameKatex;
  typedWin.lucide = frameLucide;
  typedWin.mermaid = frameMermaid;

  if (attachedFrames.has(frameWindow)) {
    frameMermaid.updateTheme(themeState.theme);
    return;
  }
  attachedFrames.add(frameWindow);

  let destroyed = false;
  let autoRenderDepth = 0;
  let lastTailwindTokens = new Set<string>();
  let passScheduled = false;
  let tailwindPassSeq = 0;

  const withAutoRenderGuard = (fn: () => void): void => {
    autoRenderDepth += 1;
    try {
      fn();
    } finally {
      autoRenderDepth -= 1;
    }
  };

  const refreshTailwind = async (): Promise<void> => {
    if (destroyed) return;
    const styleEl = ensureHeadStyle(frameDoc, TAILWIND_STYLE_ATTR);
    if (!styleEl) return;

    const tokens = collectClassTokens(frameDoc);
    if (setsHaveSameItems(tokens, lastTailwindTokens) && styleEl.textContent) {
      return;
    }

    const seq = ++tailwindPassSeq;
    const uno = await getUnoGenerator();
    if (destroyed || seq !== tailwindPassSeq) return;

    const result = await uno.generate(tokens, { minify: true, preflights: true });
    if (destroyed || seq !== tailwindPassSeq) return;

    lastTailwindTokens = tokens;
    const nextCss =
      tokens.size > 0 ? `${BORDER_PREFLIGHT_CSS}${result.css}` : BORDER_PREFLIGHT_CSS;
    if (styleEl.textContent !== nextCss) {
      withAutoRenderGuard(() => {
        styleEl.textContent = nextCss;
      });
    }
  };

  const renderPendingLucide = (): void => {
    if (destroyed || !frameDoc.body) return;
    const pending = frameDoc.querySelector('[data-lucide]:not(svg), [icon-name]:not(svg)');
    if (!pending) return;

    withAutoRenderGuard(() => {
      frameLucide.createIcons({
        icons: lucideIcons,
        root: frameDoc,
      });
    });
  };

  const renderPendingKatex = (): void => {
    if (destroyed || !frameDoc.body) return;
    const nodes = frameDoc.querySelectorAll('[data-katex], .katex-expr');
    if (nodes.length === 0) return;

    withAutoRenderGuard(() => {
      for (const node of Array.from(nodes)) {
        const el = node as HTMLElement;
        if (el.getAttribute('data-agy-katex-rendered') === 'true' || el.querySelector('.katex')) {
          continue;
        }
        const attrExpr = el.getAttribute('data-katex');
        const expr = (attrExpr && attrExpr.trim().length > 0 ? attrExpr : el.textContent ?? '').trim();
        if (!expr) continue;

        const displayMode =
          el.getAttribute('data-display') === 'true' ||
          el.getAttribute('data-display-mode') === 'true' ||
          el.getAttribute('data-katex-display') === 'true' ||
          el.classList.contains('katex-display');

        el.setAttribute('data-agy-katex-rendered', 'true');
        el.innerHTML = frameKatex.renderToString(expr, {
          displayMode,
          throwOnError: false,
        });
      }
    });
  };

  const renderPendingMermaid = async (rerenderExistingAuto = false): Promise<void> => {
    if (destroyed || !frameDoc.body) return;
    const candidates = Array.from(frameDoc.querySelectorAll('div.mermaid, pre.mermaid')) as HTMLElement[];
    for (const el of candidates) {
      if (destroyed) return;
      const isAutoRendered = el.getAttribute('data-agy-mermaid-auto') === 'true';
      const alreadyProcessed = el.getAttribute('data-processed') === 'true' || Boolean(el.querySelector('svg'));
      if (alreadyProcessed && !(rerenderExistingAuto && isAutoRendered)) {
        continue;
      }
      const source = (el.getAttribute('data-agy-mermaid-source') ?? el.textContent ?? '').trim();
      if (!source) continue;

      el.setAttribute('data-agy-mermaid-source', source);
      el.setAttribute('data-agy-mermaid-auto', 'true');
      el.setAttribute('data-processed', 'true');

      const diagramId = `agy-mmd-${++mermaidRenderSeq}`;
      try {
        const { svg, bindFunctions } = await frameMermaid.render(diagramId, source);
        if (destroyed) return;
        withAutoRenderGuard(() => {
          el.innerHTML = svg;
          bindFunctions?.(el);
        });
      } catch (err) {
        el.setAttribute(
          'data-agy-mermaid-error',
          err instanceof Error ? err.message : String(err),
        );
      }
    }
  };

  const runPass = (): void => {
    passScheduled = false;
    if (destroyed) return;
    void refreshTailwind();
    renderPendingLucide();
    renderPendingKatex();
    void renderPendingMermaid();
  };

  const schedulePass = (): void => {
    if (destroyed || passScheduled) return;
    passScheduled = true;
    queueMicrotask(runPass);
  };

  const isInternalMutation = (record: MutationRecord): boolean => {
    const target = record.target;
    if (isElementNode(target)) {
      if (
        target.hasAttribute(TAILWIND_STYLE_ATTR) ||
        target.hasAttribute(KATEX_STYLE_ATTR) ||
        target.hasAttribute('data-agy-viz-fonts') ||
        target.hasAttribute('data-agy-viz-base')
      ) {
        return true;
      }
    }
    return false;
  };

  const ObserverCtor =
    (frameWindow as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver ??
    (typeof MutationObserver !== 'undefined' ? MutationObserver : null);

  let observer: MutationObserver | null = null;
  if (ObserverCtor && frameDoc.documentElement) {
    observer = new ObserverCtor((records) => {
      if (destroyed || autoRenderDepth > 0) return;
      if (records.every(isInternalMutation)) return;
      schedulePass();
    });
    observer.observe(frameDoc.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'data-lucide', 'data-katex'],
    });
  }

  const onThemeChange = (event: Event) => {
    const detail = (event as CustomEvent<{ theme?: ThemeState['theme'] }>).detail;
    const nextTheme = detail?.theme === 'dark' ? 'dark' : 'light';
    frameMermaid.updateTheme(nextTheme);
    void renderPendingMermaid(true);
  };

  frameDoc.addEventListener('themechange', onThemeChange);
  if (frameDoc.readyState === 'loading') {
    frameDoc.addEventListener('DOMContentLoaded', schedulePass);
  } else {
    schedulePass();
  }
  frameWindow.addEventListener('load', schedulePass);
  frameWindow.addEventListener('pagehide', () => {
    destroyed = true;
    observer?.disconnect();
    observer = null;
    frameDoc.removeEventListener('themechange', onThemeChange);
  });
}
