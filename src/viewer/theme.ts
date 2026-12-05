import {
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
  type McpUiTheme,
} from '@modelcontextprotocol/ext-apps';

export interface ThemeState {
  theme: McpUiTheme;
  variables: Record<string, string | undefined>;
  fontsCss?: string;
}

export type ThemeChangeListener = (state: ThemeState) => void;

export interface ThemeController {
  getState(): ThemeState;
  updateFromHostContext(ctx?: McpUiHostContext | null): ThemeState;
  applyToDocument(targetDoc: Document): void;
  subscribe(listener: ThemeChangeListener): () => void;
}

function applyThemeAttributesAndClasses(targetDoc: Document, theme: McpUiTheme): void {
  const root = targetDoc.documentElement;
  if (!root) return;
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;
  root.classList.toggle('dark', theme === 'dark');
  root.classList.toggle('light', theme === 'light');
}

function applyVariablesToRoot(
  root: HTMLElement | null | undefined,
  variables: Record<string, string | undefined>,
): void {
  if (!root) return;
  for (const [key, value] of Object.entries(variables)) {
    if (typeof value === 'string' && key.startsWith('--')) {
      root.style.setProperty(key, value);
    }
  }
}

function applyFontsToDocument(targetDoc: Document, fontsCss?: string): void {
  if (!fontsCss || !targetDoc.head) return;
  let styleEl = targetDoc.head.querySelector('style[data-agy-viz-fonts="true"]') as
    | HTMLStyleElement
    | null;
  if (!styleEl) {
    styleEl = targetDoc.createElement('style');
    styleEl.setAttribute('data-agy-viz-fonts', 'true');
    targetDoc.head.appendChild(styleEl);
  }
  if (styleEl.textContent !== fontsCss) {
    styleEl.textContent = fontsCss;
  }
}

function emitThemeChangeEvent(targetDoc: Document, theme: McpUiTheme): void {
  const win = targetDoc.defaultView;
  if (!win || typeof win.CustomEvent !== 'function') return;
  const event = new win.CustomEvent('themechange', { detail: { theme } });
  targetDoc.dispatchEvent(event);
  win.dispatchEvent(event);
}

/**
 * 创建主题同步控制器：透传宿主 theme 与 SEP-1865 CSS 变量至外层 Viewer 与同源 srcdoc 子 iframe。
 * （后续 T5 将在此模块扩展 generative_ui 双向语义变量别名映射。）
 */
export function createThemeController(initialTheme: McpUiTheme = 'light'): ThemeController {
  const state: ThemeState = {
    theme: initialTheme,
    variables: {},
    fontsCss: undefined,
  };
  const listeners = new Set<ThemeChangeListener>();

  const applyToDocument = (targetDoc: Document): void => {
    applyThemeAttributesAndClasses(targetDoc, state.theme);
    applyVariablesToRoot(targetDoc.documentElement, state.variables);
    applyFontsToDocument(targetDoc, state.fontsCss);
    emitThemeChangeEvent(targetDoc, state.theme);
  };

  const applyToHostDocument = (): void => {
    if (typeof document === 'undefined') return;
    applyDocumentTheme(state.theme);
    applyThemeAttributesAndClasses(document, state.theme);
    if (Object.keys(state.variables).length > 0) {
      applyHostStyleVariables(
        state.variables as Parameters<typeof applyHostStyleVariables>[0],
      );
      applyVariablesToRoot(document.documentElement, state.variables);
    }
    if (state.fontsCss) {
      applyHostFonts(state.fontsCss);
    }
  };

  return {
    getState(): ThemeState {
      return {
        theme: state.theme,
        variables: { ...state.variables },
        fontsCss: state.fontsCss,
      };
    },

    updateFromHostContext(ctx?: McpUiHostContext | null): ThemeState {
      if (!ctx) return this.getState();

      if (ctx.theme === 'light' || ctx.theme === 'dark') {
        state.theme = ctx.theme;
      }

      if (ctx.styles?.variables) {
        state.variables = {
          ...state.variables,
          ...(ctx.styles.variables as Record<string, string | undefined>),
        };
      }

      if (ctx.styles?.css?.fonts) {
        state.fontsCss = ctx.styles.css.fonts;
      }

      applyToHostDocument();

      const snapshot = this.getState();
      for (const listener of listeners) {
        listener(snapshot);
      }
      return snapshot;
    },

    applyToDocument,

    subscribe(listener: ThemeChangeListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
