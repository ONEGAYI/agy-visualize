import {
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
  type McpUiStyleVariableKey,
  type McpUiTheme,
} from '@modelcontextprotocol/ext-apps';

export const SEP_1865_VARIABLE_KEYS = [
  '--color-background-primary',
  '--color-background-secondary',
  '--color-background-tertiary',
  '--color-background-inverse',
  '--color-background-ghost',
  '--color-background-info',
  '--color-background-danger',
  '--color-background-success',
  '--color-background-warning',
  '--color-background-disabled',
  '--color-text-primary',
  '--color-text-secondary',
  '--color-text-tertiary',
  '--color-text-inverse',
  '--color-text-ghost',
  '--color-text-info',
  '--color-text-danger',
  '--color-text-success',
  '--color-text-warning',
  '--color-text-disabled',
  '--color-border-primary',
  '--color-border-secondary',
  '--color-border-tertiary',
  '--color-border-inverse',
  '--color-border-ghost',
  '--color-border-info',
  '--color-border-danger',
  '--color-border-success',
  '--color-border-warning',
  '--color-border-disabled',
  '--color-ring-primary',
  '--color-ring-secondary',
  '--color-ring-inverse',
  '--color-ring-info',
  '--color-ring-danger',
  '--color-ring-success',
  '--color-ring-warning',
  '--font-sans',
  '--font-mono',
  '--font-weight-normal',
  '--font-weight-medium',
  '--font-weight-semibold',
  '--font-weight-bold',
  '--font-text-xs-size',
  '--font-text-sm-size',
  '--font-text-md-size',
  '--font-text-lg-size',
  '--font-heading-xs-size',
  '--font-heading-sm-size',
  '--font-heading-md-size',
  '--font-heading-lg-size',
  '--font-heading-xl-size',
  '--font-heading-2xl-size',
  '--font-heading-3xl-size',
  '--font-text-xs-line-height',
  '--font-text-sm-line-height',
  '--font-text-md-line-height',
  '--font-text-lg-line-height',
  '--font-heading-xs-line-height',
  '--font-heading-sm-line-height',
  '--font-heading-md-line-height',
  '--font-heading-lg-line-height',
  '--font-heading-xl-line-height',
  '--font-heading-2xl-line-height',
  '--font-heading-3xl-line-height',
  '--border-radius-xs',
  '--border-radius-sm',
  '--border-radius-md',
  '--border-radius-lg',
  '--border-radius-xl',
  '--border-radius-full',
  '--border-width-regular',
  '--shadow-hairline',
  '--shadow-sm',
  '--shadow-md',
  '--shadow-lg',
] as const satisfies readonly McpUiStyleVariableKey[];

const SHARED_TYPOGRAPHY_AND_LAYOUT_DEFAULTS: Record<string, string> = {
  '--font-sans':
    '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
  '--font-mono': 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  '--font-weight-normal': '400',
  '--font-weight-medium': '500',
  '--font-weight-semibold': '600',
  '--font-weight-bold': '700',
  '--font-text-xs-size': '12px',
  '--font-text-sm-size': '13px',
  '--font-text-md-size': '14px',
  '--font-text-lg-size': '16px',
  '--font-heading-xs-size': '13px',
  '--font-heading-sm-size': '14px',
  '--font-heading-md-size': '16px',
  '--font-heading-lg-size': '18px',
  '--font-heading-xl-size': '20px',
  '--font-heading-2xl-size': '24px',
  '--font-heading-3xl-size': '30px',
  '--font-text-xs-line-height': '1.4',
  '--font-text-sm-line-height': '1.45',
  '--font-text-md-line-height': '1.5',
  '--font-text-lg-line-height': '1.55',
  '--font-heading-xs-line-height': '1.35',
  '--font-heading-sm-line-height': '1.35',
  '--font-heading-md-line-height': '1.35',
  '--font-heading-lg-line-height': '1.3',
  '--font-heading-xl-line-height': '1.25',
  '--font-heading-2xl-line-height': '1.2',
  '--font-heading-3xl-line-height': '1.15',
  '--border-radius-xs': '4px',
  '--border-radius-sm': '6px',
  '--border-radius-md': '8px',
  '--border-radius-lg': '10px',
  '--border-radius-xl': '14px',
  '--border-radius-full': '9999px',
  '--border-width-regular': '1px',
};

const LIGHT_COLOR_DEFAULTS: Record<string, string> = {
  '--color-background-primary': '#ffffff',
  '--color-background-secondary': '#f8fafc',
  '--color-background-tertiary': '#f1f5f9',
  '--color-background-inverse': '#0f172a',
  '--color-background-ghost': 'rgba(15, 23, 42, 0.04)',
  '--color-background-info': 'rgba(37, 99, 235, 0.1)',
  '--color-background-danger': 'rgba(220, 38, 38, 0.1)',
  '--color-background-success': 'rgba(22, 163, 74, 0.1)',
  '--color-background-warning': 'rgba(217, 119, 6, 0.1)',
  '--color-background-disabled': '#f1f5f9',
  '--color-text-primary': '#0f172a',
  '--color-text-secondary': '#475569',
  '--color-text-tertiary': '#64748b',
  '--color-text-inverse': '#ffffff',
  '--color-text-ghost': '#475569',
  '--color-text-info': '#2563eb',
  '--color-text-danger': '#dc2626',
  '--color-text-success': '#16a34a',
  '--color-text-warning': '#d97706',
  '--color-text-disabled': '#94a3b8',
  '--color-border-primary': '#cbd5e1',
  '--color-border-secondary': '#e2e8f0',
  '--color-border-tertiary': '#f1f5f9',
  '--color-border-inverse': '#334155',
  '--color-border-ghost': 'rgba(15, 23, 42, 0.12)',
  '--color-border-info': 'rgba(37, 99, 235, 0.35)',
  '--color-border-danger': 'rgba(220, 38, 38, 0.35)',
  '--color-border-success': 'rgba(22, 163, 74, 0.35)',
  '--color-border-warning': 'rgba(217, 119, 6, 0.35)',
  '--color-border-disabled': '#e2e8f0',
  '--color-ring-primary': '#2563eb',
  '--color-ring-secondary': '#64748b',
  '--color-ring-inverse': '#94a3b8',
  '--color-ring-info': '#2563eb',
  '--color-ring-danger': '#dc2626',
  '--color-ring-success': '#16a34a',
  '--color-ring-warning': '#d97706',
  '--shadow-hairline': '0 1px 1px rgba(15, 23, 42, 0.04)',
  '--shadow-sm': '0 1px 2px rgba(15, 23, 42, 0.06)',
  '--shadow-md': '0 4px 12px rgba(15, 23, 42, 0.08)',
  '--shadow-lg': '0 10px 24px rgba(15, 23, 42, 0.12)',
  '--chart-1': '#2563eb',
  '--chart-2': '#059669',
  '--chart-3': '#d97706',
  '--chart-4': '#7c3aed',
  '--chart-5': '#db2777',
  '--chart-6': '#0891b2',
  '--code-foreground': '#1e293b',
};

const DARK_COLOR_DEFAULTS: Record<string, string> = {
  '--color-background-primary': '#0f172a',
  '--color-background-secondary': '#1e293b',
  '--color-background-tertiary': '#334155',
  '--color-background-inverse': '#f8fafc',
  '--color-background-ghost': 'rgba(248, 250, 252, 0.06)',
  '--color-background-info': 'rgba(96, 165, 250, 0.15)',
  '--color-background-danger': 'rgba(248, 113, 113, 0.15)',
  '--color-background-success': 'rgba(74, 222, 128, 0.15)',
  '--color-background-warning': 'rgba(251, 191, 36, 0.15)',
  '--color-background-disabled': '#1e293b',
  '--color-text-primary': '#f8fafc',
  '--color-text-secondary': '#cbd5e1',
  '--color-text-tertiary': '#94a3b8',
  '--color-text-inverse': '#0f172a',
  '--color-text-ghost': '#cbd5e1',
  '--color-text-info': '#60a5fa',
  '--color-text-danger': '#f87171',
  '--color-text-success': '#4ade80',
  '--color-text-warning': '#fbbf24',
  '--color-text-disabled': '#64748b',
  '--color-border-primary': '#334155',
  '--color-border-secondary': '#1e293b',
  '--color-border-tertiary': '#0f172a',
  '--color-border-inverse': '#cbd5e1',
  '--color-border-ghost': 'rgba(248, 250, 252, 0.14)',
  '--color-border-info': 'rgba(96, 165, 250, 0.4)',
  '--color-border-danger': 'rgba(248, 113, 113, 0.4)',
  '--color-border-success': 'rgba(74, 222, 128, 0.4)',
  '--color-border-warning': 'rgba(251, 191, 36, 0.4)',
  '--color-border-disabled': '#334155',
  '--color-ring-primary': '#60a5fa',
  '--color-ring-secondary': '#94a3b8',
  '--color-ring-inverse': '#475569',
  '--color-ring-info': '#60a5fa',
  '--color-ring-danger': '#f87171',
  '--color-ring-success': '#4ade80',
  '--color-ring-warning': '#fbbf24',
  '--shadow-hairline': '0 1px 1px rgba(0, 0, 0, 0.25)',
  '--shadow-sm': '0 1px 2px rgba(0, 0, 0, 0.35)',
  '--shadow-md': '0 4px 12px rgba(0, 0, 0, 0.45)',
  '--shadow-lg': '0 10px 24px rgba(0, 0, 0, 0.55)',
  '--chart-1': '#60a5fa',
  '--chart-2': '#34d399',
  '--chart-3': '#fbbf24',
  '--chart-4': '#a78bfa',
  '--chart-5': '#f472b6',
  '--chart-6': '#22d3ee',
  '--code-foreground': '#e2e8f0',
};

const SEMANTIC_COLOR_VAR_KEYS = new Set<string>([
  '--background',
  '--content',
  '--card',
  '--sidebar',
  '--popover',
  '--muted',
  '--card-border',
  '--border',
  '--ring',
  '--foreground',
  '--muted-foreground',
  '--placeholder',
  '--code-foreground',
  '--primary',
  '--primary-foreground',
  '--secondary',
  '--secondary-foreground',
  '--accent',
  '--link',
  '--success',
  '--warning',
  '--error',
  '--destructive',
  '--chart-1',
  '--chart-2',
  '--chart-3',
  '--chart-4',
  '--chart-5',
  '--chart-6',
  '--viz-series-1',
  '--viz-series-2',
  '--viz-series-3',
  '--viz-series-4',
  '--viz-series-5',
  '--viz-series-6',
]);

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

function pickFirst(
  host: Record<string, string | undefined>,
  fallback: Record<string, string>,
  ...keys: string[]
): string | undefined {
  for (const key of keys) {
    const val = host[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val;
    }
  }
  for (const key of keys) {
    const val = fallback[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val;
    }
  }
  return undefined;
}

function isColorOverrideKey(key: string): boolean {
  return key.startsWith('--color-') || key.startsWith('--shadow-') || SEMANTIC_COLOR_VAR_KEYS.has(key);
}

/**
 * 构建完整双向主题变量集合：
 * 1) 保留宿主显式传入的 CSS 变量；
 * 2) 补齐 76 个 SEP-1865 标准变量在 light/dark 下的高对比度 fallback；
 * 3) 完成 SEP-1865 `--color-*` 与 AGY `generative_ui` / shadcn / Codex 语义变量的双向映射。
 */
export function buildBidirectionalThemeVariables(
  theme: McpUiTheme,
  hostVariables: Record<string, string | undefined> = {},
): Record<string, string> {
  const baseDefaults: Record<string, string> = {
    ...SHARED_TYPOGRAPHY_AND_LAYOUT_DEFAULTS,
    ...(theme === 'dark' ? DARK_COLOR_DEFAULTS : LIGHT_COLOR_DEFAULTS),
  };

  const resolved: Record<string, string> = {};

  // 先写入宿主透传的自定义变量，确保任何非标准扩展变量同样可用
  for (const [key, value] of Object.entries(hostVariables)) {
    if (key.startsWith('--') && typeof value === 'string' && value.trim().length > 0) {
      resolved[key] = value;
    }
  }

  // 双向解析 SEP-1865 核心颜色变量（若仅提供 shadcn 语义变量，则反向补全 --color-*）
  const sepBgPrimary = pickFirst(
    hostVariables,
    baseDefaults,
    '--color-background-primary',
    '--background',
    '--content',
  );
  const sepBgSecondary = pickFirst(
    hostVariables,
    baseDefaults,
    '--color-background-secondary',
    '--card',
    '--popover',
    '--sidebar',
  );
  const sepBgTertiary = pickFirst(
    hostVariables,
    baseDefaults,
    '--color-background-tertiary',
    '--muted',
    '--secondary',
  );
  const sepTextPrimary = pickFirst(
    hostVariables,
    baseDefaults,
    '--color-text-primary',
    '--foreground',
    '--secondary-foreground',
  );
  const sepTextSecondary = pickFirst(
    hostVariables,
    baseDefaults,
    '--color-text-secondary',
    '--muted-foreground',
  );
  const sepTextTertiary = pickFirst(
    hostVariables,
    baseDefaults,
    '--color-text-tertiary',
    '--placeholder',
  );
  const sepTextInverse = pickFirst(
    hostVariables,
    baseDefaults,
    '--color-text-inverse',
    '--primary-foreground',
  );
  const sepBorderPrimary = pickFirst(
    hostVariables,
    baseDefaults,
    '--color-border-primary',
    '--border',
  );
  const sepBorderSecondary = pickFirst(
    hostVariables,
    baseDefaults,
    '--color-border-secondary',
    '--card-border',
    '--border',
  );
  const sepRingPrimary = pickFirst(
    hostVariables,
    baseDefaults,
    '--color-ring-primary',
    '--ring',
    '--color-ring-info',
  );
  const sepTextInfo = pickFirst(
    hostVariables,
    baseDefaults,
    '--color-text-info',
    '--primary',
    '--link',
    '--color-ring-info',
  );
  const sepTextSuccess = pickFirst(
    hostVariables,
    baseDefaults,
    '--color-text-success',
    '--success',
  );
  const sepTextWarning = pickFirst(
    hostVariables,
    baseDefaults,
    '--color-text-warning',
    '--warning',
  );
  const sepTextDanger = pickFirst(
    hostVariables,
    baseDefaults,
    '--color-text-danger',
    '--error',
    '--destructive',
  );

  const sepOverrides: Record<string, string | undefined> = {
    '--color-background-primary': sepBgPrimary,
    '--color-background-secondary': sepBgSecondary,
    '--color-background-tertiary': sepBgTertiary,
    '--color-text-primary': sepTextPrimary,
    '--color-text-secondary': sepTextSecondary,
    '--color-text-tertiary': sepTextTertiary,
    '--color-text-inverse': sepTextInverse,
    '--color-border-primary': sepBorderPrimary,
    '--color-border-secondary': sepBorderSecondary,
    '--color-ring-primary': sepRingPrimary,
    '--color-text-info': sepTextInfo,
    '--color-text-success': sepTextSuccess,
    '--color-text-warning': sepTextWarning,
    '--color-text-danger': sepTextDanger,
  };

  for (const sepKey of SEP_1865_VARIABLE_KEYS) {
    const val = sepOverrides[sepKey] ?? pickFirst(hostVariables, baseDefaults, sepKey);
    if (val) {
      resolved[sepKey] = val;
    }
  }

  // 正向映射至 AGY generative_ui 与 shadcn/Codex 语义变量
  const background = pickFirst(hostVariables, resolved, '--background', '--color-background-primary');
  const content = pickFirst(hostVariables, resolved, '--content', '--background', '--color-background-primary');
  const card = pickFirst(
    hostVariables,
    resolved,
    '--card',
    '--color-background-secondary',
    '--color-background-primary',
  );
  const sidebar = pickFirst(
    hostVariables,
    resolved,
    '--sidebar',
    '--color-background-secondary',
    '--card',
  );
  const popover = pickFirst(
    hostVariables,
    resolved,
    '--popover',
    '--color-background-secondary',
    '--card',
  );
  const muted = pickFirst(
    hostVariables,
    resolved,
    '--muted',
    '--color-background-tertiary',
    '--color-background-secondary',
  );

  const border = pickFirst(hostVariables, resolved, '--border', '--color-border-primary');
  const cardBorder = pickFirst(
    hostVariables,
    resolved,
    '--card-border',
    '--color-border-secondary',
    '--color-border-primary',
  );
  const ring = pickFirst(hostVariables, resolved, '--ring', '--color-ring-primary', '--color-ring-info');

  const foreground = pickFirst(hostVariables, resolved, '--foreground', '--color-text-primary');
  const mutedForeground = pickFirst(
    hostVariables,
    resolved,
    '--muted-foreground',
    '--color-text-secondary',
  );
  const placeholder = pickFirst(
    hostVariables,
    resolved,
    '--placeholder',
    '--color-text-tertiary',
    '--color-text-secondary',
  );
  const codeForeground =
    pickFirst(hostVariables, baseDefaults, '--code-foreground', '--color-text-primary') ??
    foreground;

  const primary = pickFirst(
    hostVariables,
    resolved,
    '--primary',
    '--color-text-info',
    '--color-ring-info',
    '--color-ring-primary',
  );
  const primaryForeground = pickFirst(
    hostVariables,
    resolved,
    '--primary-foreground',
    '--color-text-inverse',
  );
  const secondary = pickFirst(
    hostVariables,
    resolved,
    '--secondary',
    '--color-background-tertiary',
    '--color-background-secondary',
  );
  const secondaryForeground = pickFirst(
    hostVariables,
    resolved,
    '--secondary-foreground',
    '--color-text-primary',
  );
  const accent = pickFirst(
    hostVariables,
    resolved,
    '--accent',
    '--primary',
    '--color-text-info',
    '--color-ring-primary',
  );
  const link = pickFirst(hostVariables, resolved, '--link', '--color-text-info', '--primary');
  const success = pickFirst(hostVariables, resolved, '--success', '--color-text-success');
  const warning = pickFirst(hostVariables, resolved, '--warning', '--color-text-warning');
  const error = pickFirst(hostVariables, resolved, '--error', '--destructive', '--color-text-danger');
  const destructive = pickFirst(
    hostVariables,
    resolved,
    '--destructive',
    '--error',
    '--color-text-danger',
  );

  const semanticEntries: Record<string, string | undefined> = {
    '--background': background,
    '--content': content,
    '--card': card,
    '--sidebar': sidebar,
    '--popover': popover,
    '--muted': muted,
    '--border': border,
    '--card-border': cardBorder,
    '--ring': ring,
    '--foreground': foreground,
    '--muted-foreground': mutedForeground,
    '--placeholder': placeholder,
    '--code-foreground': codeForeground,
    '--primary': primary,
    '--primary-foreground': primaryForeground,
    '--secondary': secondary,
    '--secondary-foreground': secondaryForeground,
    '--accent': accent,
    '--link': link,
    '--success': success,
    '--warning': warning,
    '--error': error,
    '--destructive': destructive,
  };

  for (const [key, value] of Object.entries(semanticEntries)) {
    if (value) {
      resolved[key] = value;
    }
  }

  for (let i = 1; i <= 6; i += 1) {
    const chartKey = `--chart-${i}`;
    const vizKey = `--viz-series-${i}`;
    const seriesColor = pickFirst(hostVariables, baseDefaults, chartKey, vizKey);
    if (seriesColor) {
      resolved[chartKey] = seriesColor;
      resolved[vizKey] = seriesColor;
    }
  }

  return resolved;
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
  const EventCtor =
    win && typeof win.CustomEvent === 'function'
      ? win.CustomEvent
      : typeof CustomEvent === 'function'
        ? CustomEvent
        : null;
  if (!EventCtor) return;

  targetDoc.dispatchEvent(new EventCtor('themechange', { detail: { theme } }));
  if (win) {
    win.dispatchEvent(new EventCtor('themechange', { detail: { theme } }));
  }
}

/**
 * 创建主题同步控制器：
 * 将宿主 theme 与 SEP-1865 CSS 变量双向映射至 AGY generative_ui / shadcn / Codex 语义变量，
 * 同步更新外层 Viewer 与同源 srcdoc 子 iframe 并派发 themechange 事件。
 */
export function createThemeController(initialTheme: McpUiTheme = 'light'): ThemeController {
  let hostVariables: Record<string, string | undefined> = {};
  const state: ThemeState = {
    theme: initialTheme,
    variables: buildBidirectionalThemeVariables(initialTheme, hostVariables),
    fontsCss: undefined,
  };
  const listeners = new Set<ThemeChangeListener>();
  const lastDispatchedThemeByDoc = new WeakMap<Document, McpUiTheme>();

  const applyToDocument = (targetDoc: Document): void => {
    const prevTheme = lastDispatchedThemeByDoc.get(targetDoc);
    applyThemeAttributesAndClasses(targetDoc, state.theme);
    applyVariablesToRoot(targetDoc.documentElement, state.variables);
    applyFontsToDocument(targetDoc, state.fontsCss);
    if (prevTheme !== state.theme) {
      lastDispatchedThemeByDoc.set(targetDoc, state.theme);
      emitThemeChangeEvent(targetDoc, state.theme);
    }
  };

  const applyToHostDocument = (themeChanged: boolean): void => {
    if (typeof document === 'undefined') return;
    applyDocumentTheme(state.theme);
    applyThemeAttributesAndClasses(document, state.theme);
    applyHostStyleVariables(
      state.variables as Parameters<typeof applyHostStyleVariables>[0],
    );
    applyVariablesToRoot(document.documentElement, state.variables);
    if (state.fontsCss) {
      applyHostFonts(state.fontsCss);
    }
    if (themeChanged) {
      lastDispatchedThemeByDoc.set(document, state.theme);
      emitThemeChangeEvent(document, state.theme);
    }
  };

  // 初始化时即向当前宿主文档注入初始双向主题变量（含 fallback）
  applyToHostDocument(false);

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

      const prevTheme = state.theme;
      const nextTheme =
        ctx.theme === 'light' || ctx.theme === 'dark' ? ctx.theme : state.theme;
      const themeChanged = nextTheme !== prevTheme;
      const incomingVars = ctx.styles?.variables as Record<string, string | undefined> | undefined;

      if (themeChanged && !incomingVars) {
        // 宿主仅切换亮暗模式而未重复下发变量时，清除旧主题残留色值以启用新主题 fallback
        for (const key of Object.keys(hostVariables)) {
          if (isColorOverrideKey(key)) {
            delete hostVariables[key];
          }
        }
      }

      if (incomingVars) {
        hostVariables = {
          ...hostVariables,
          ...incomingVars,
        };
      }

      state.theme = nextTheme;
      state.variables = buildBidirectionalThemeVariables(state.theme, hostVariables);

      if (ctx.styles?.css?.fonts) {
        state.fontsCss = ctx.styles.css.fonts;
      }

      applyToHostDocument(themeChanged);

      const snapshot = this.getState();
      for (const listener of Array.from(listeners)) {
        try {
          listener(snapshot);
        } catch {
          // 隔离单个主题回调抛错，避免阻断后续监听器与宿主主题同步
        }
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
