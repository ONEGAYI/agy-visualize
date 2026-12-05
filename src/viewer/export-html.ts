import type { ThemeState } from './theme.js';
import { stripLeadingXmlProlog } from './utils.js';

export const DEFAULT_REVOKE_OBJECT_URL_DELAY_MS = 1000;

export interface BuildStandaloneHtmlOptions {
  title: string;
  rawHtml: string;
  theme: ThemeState;
}

export interface ExportUrlApi {
  createObjectURL(blob: Blob): string;
  revokeObjectURL?(url: string): void;
}

export interface ExportClipboardApi {
  writeText(text: string): Promise<void>;
}

export interface ExportWidgetHtmlOptions {
  title: string;
  rawHtml: string;
  theme: ThemeState;
  doc?: Document;
  urlApi?: ExportUrlApi;
  clipboard?: ExportClipboardApi;
  revokeDelayMs?: number;
}

export interface ExportHtmlResult {
  ok: boolean;
  method: 'download' | 'clipboard' | 'failed';
  filename: string;
  html: string;
  feedback: string;
}

function escapeHtmlText(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * 将 Widget 标题规范化为跨平台安全下载文件名（以 .html 结尾）。
 */
export function sanitizeExportFilename(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');

  const base = (cleaned || 'agy-visualize-widget').slice(0, 64);
  return base.toLowerCase().endsWith('.html') ? base : `${base}.html`;
}

function buildThemeSnapshotStyle(theme: ThemeState, isStandaloneSvg: boolean): string {
  const varLines: string[] = [`  color-scheme: ${theme.theme};`];
  for (const [key, value] of Object.entries(theme.variables)) {
    if (typeof value === 'string' && key.startsWith('--')) {
      const safeVal = value.replace(/<\/style/gi, '<\\/style');
      varLines.push(`  ${key}: ${safeVal};`);
    }
  }

  const extraRules = [
    '*, *::before, *::after { box-sizing: border-box; }',
    'html, body { margin: 0; padding: 12px; background: var(--color-background-primary, transparent); color: var(--color-text-primary, inherit); font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif); font-size: 14px; line-height: 1.5; }',
  ];
  if (isStandaloneSvg) {
    extraRules.push('svg { max-width: 100%; height: auto; display: block; margin: 0 auto; }');
  }

  const fontsBlock = theme.fontsCss
    ? `\n<style data-agy-viz-export-fonts="true">\n${theme.fontsCss.replace(/<\/style/gi, '<\\/style')}\n</style>`
    : '';

  return `<style data-agy-viz-export-theme="true">\n:root {\n${varLines.join('\n')}\n}\n${extraRules.join('\n')}\n</style>${fontsBlock}`;
}

function injectThemeIntoHtmlTag(htmlTag: string, theme: 'light' | 'dark'): string {
  let updated = htmlTag;

  if (/\bdata-theme\s*=/i.test(updated)) {
    updated = updated.replace(/\bdata-theme\s*=\s*["'][^"']*["']/i, `data-theme="${theme}"`);
  } else {
    updated = updated.replace(/<html\b/i, `<html data-theme="${theme}"`);
  }

  const classMatch = updated.match(/\bclass\s*=\s*(["'])([^"']*)\1/i);
  if (classMatch) {
    const quote = classMatch[1] ?? '"';
    const existing = (classMatch[2] ?? '')
      .split(/\s+/)
      .filter((cls) => cls && cls !== 'light' && cls !== 'dark');
    existing.push(theme);
    updated = updated.replace(classMatch[0], `class=${quote}${existing.join(' ')}${quote}`);
  } else {
    updated = updated.replace(/<html\b/i, `<html class="${theme}"`);
  }

  return updated;
}

/**
 * 拼装包含宿主主题 CSS 变量快照、亮暗类与 Widget 原文的完整独立 .html 字符串。
 * 严格纯前端字符串构造，零 eval / new Function、零服务端写盘。
 */
export function buildStandaloneHtml(options: BuildStandaloneHtmlOptions): string {
  const title = options.title.trim() || 'AGY Visualize';
  const cleanedSource = stripLeadingXmlProlog(options.rawHtml);
  const trimmed = cleanedSource.trim();
  const isStandaloneSvg = /^<svg\b/i.test(trimmed);
  const themeStyle = buildThemeSnapshotStyle(options.theme, isStandaloneSvg);
  const safeTitle = escapeHtmlText(title);

  // 完整 HTML 文档：保留原文结构并在 <html>/<head> 注入主题类、变量快照与标题
  if (/<html\b/i.test(trimmed)) {
    let docStr = trimmed;
    if (!/^<!doctype\s+html/i.test(docStr)) {
      docStr = `<!doctype html>\n${docStr}`;
    }

    docStr = docStr.replace(/<html\b[^>]*>/i, (match) =>
      injectThemeIntoHtmlTag(match, options.theme.theme),
    );

    const hasTitle = /<title\b[^>]*>[\s\S]*?<\/title>/i.test(docStr);
    const hasCharset = /<meta\b[^>]*\bcharset=/i.test(docStr);
    const headInjectParts = [
      !hasCharset ? '<meta charset="UTF-8" />' : '',
      !hasTitle ? `<title>${safeTitle}</title>` : '',
      themeStyle,
    ].filter(Boolean);
    const headInjection = `\n${headInjectParts.join('\n')}\n`;

    if (/<head\b[^>]*>/i.test(docStr)) {
      docStr = docStr.replace(/<head\b[^>]*>/i, (match) => `${match}${headInjection}`);
    } else {
      docStr = docStr.replace(/<html\b[^>]*>/i, (match) => `${match}\n<head>${headInjection}</head>`);
    }

    return docStr;
  }

  // 局部 HTML 片段或独立 SVG：包裹为独立完整文档
  return `<!doctype html>
<html lang="zh-CN" data-theme="${options.theme.theme}" class="${options.theme.theme}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle}</title>
    ${themeStyle}
  </head>
  <body>
${cleanedSource}
  </body>
</html>`;
}

/**
 * 纯前端复制文本到剪贴板，优先使用 Clipboard API，兼容降级到 textarea + execCommand。
 */
export async function copyTextToClipboard(
  text: string,
  options?: { clipboard?: ExportClipboardApi; doc?: Document },
): Promise<boolean> {
  const clipboard =
    options?.clipboard ?? (typeof navigator !== 'undefined' ? navigator.clipboard : undefined);

  if (clipboard && typeof clipboard.writeText === 'function') {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // 继续尝试降级方案
    }
  }

  const doc = options?.doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!doc?.body || typeof doc.execCommand !== 'function') {
    return false;
  }

  const textarea = doc.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  doc.body.appendChild(textarea);
  try {
    textarea.select();
    return Boolean(doc.execCommand('copy'));
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

/**
 * 纯前端独立 HTML 导出：
 * 1. 优先创建 Blob + URL.createObjectURL + 临时 <a download> 触发浏览器下载；
 * 2. 若 Blob / createObjectURL / 下载受限抛错，自动降级为复制独立 HTML 到剪贴板并给出明确提示；
 * 绝不触发任何服务端写盘操作。
 */
export async function exportWidgetHtml(
  options: ExportWidgetHtmlOptions,
): Promise<ExportHtmlResult> {
  const filename = sanitizeExportFilename(options.title);
  const html = buildStandaloneHtml({
    title: options.title,
    rawHtml: options.rawHtml,
    theme: options.theme,
  });

  const doc = options.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const urlApi: ExportUrlApi | undefined =
    options.urlApi ?? (typeof URL !== 'undefined' ? URL : undefined);

  try {
    if (
      !doc ||
      typeof Blob !== 'function' ||
      !urlApi ||
      typeof urlApi.createObjectURL !== 'function'
    ) {
      throw new Error('当前环境不支持 Blob 下载');
    }

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const objectUrl = urlApi.createObjectURL(blob);
    const revokeUrl = (): void => {
      try {
        urlApi.revokeObjectURL?.(objectUrl);
      } catch {
        // 忽略释放 URL 时的非致命异常
      }
    };

    const anchor = doc.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    doc.body?.appendChild(anchor);
    try {
      anchor.click();
    } catch (clickErr) {
      revokeUrl();
      throw clickErr;
    } finally {
      anchor.remove();
    }

    if (typeof urlApi.revokeObjectURL === 'function') {
      const delayMs = Math.max(0, options.revokeDelayMs ?? DEFAULT_REVOKE_OBJECT_URL_DELAY_MS);
      setTimeout(revokeUrl, delayMs);
    }

    return {
      ok: true,
      method: 'download',
      filename,
      html,
      feedback: `已导出 ${filename}`,
    };
  } catch {
    const copied = await copyTextToClipboard(html, {
      clipboard: options.clipboard,
      doc,
    });
    if (copied) {
      return {
        ok: true,
        method: 'clipboard',
        filename,
        html,
        feedback: '下载受限，已复制独立 HTML 到剪贴板',
      };
    }

    return {
      ok: false,
      method: 'failed',
      filename,
      html,
      feedback: '导出失败：当前环境不支持下载与剪贴板写入',
    };
  }
}
