export interface NormalizeHtmlOptions {
  frameId?: string;
}

const ALLOWED_HEAD_TAG_NAMES = new Set(['style', 'link', 'script', 'base']);

function escapeAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function serializeAttributes(el: Element): string {
  const parts: string[] = [];
  for (const attr of Array.from(el.attributes)) {
    parts.push(`${attr.name}="${escapeAttr(attr.value)}"`);
  }
  return parts.length > 0 ? ` ${parts.join(' ')}` : '';
}

function isSafeHeadElement(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (ALLOWED_HEAD_TAG_NAMES.has(tag)) {
    return true;
  }
  if (tag === 'meta') {
    const httpEquiv = el.getAttribute('http-equiv')?.toLowerCase();
    if (httpEquiv === 'content-security-policy') {
      return false;
    }
    if (el.hasAttribute('charset')) {
      return false;
    }
    const name = el.getAttribute('name')?.toLowerCase();
    if (name === 'viewport') {
      return false;
    }
    return true;
  }
  return false;
}

function buildBootstrapScript(frameId: string): string {
  const serializedFrameId = JSON.stringify(frameId);
  return `<script data-agy-viz-bootstrap="true">
(function () {
  var frameId = ${serializedFrameId};
  var parentWin = window.parent;

  function safePost(payload) {
    if (!parentWin || typeof parentWin.postMessage !== 'function') return;
    try {
      parentWin.postMessage(payload, '*');
    } catch (_err) {}
  }

  window.addEventListener('error', function (event) {
    var errObj = event && event.error;
    var msg = (event && event.message) || (errObj && errObj.message) || String(errObj || '未知脚本错误');
    var stack = errObj && errObj.stack ? String(errObj.stack) : undefined;
    safePost({
      type: 'agy-viz:frame-error',
      frameId: frameId,
      error: {
        kind: 'runtime',
        message: msg,
        stack: stack,
        lineno: event && typeof event.lineno === 'number' ? event.lineno : undefined,
        colno: event && typeof event.colno === 'number' ? event.colno : undefined
      }
    });
  });

  window.addEventListener('unhandledrejection', function (event) {
    var reason = event ? event.reason : undefined;
    var msg = reason && reason.message ? String(reason.message) : String(reason || '未处理的 Promise 异常');
    var stack = reason && reason.stack ? String(reason.stack) : undefined;
    safePost({
      type: 'agy-viz:frame-error',
      frameId: frameId,
      error: {
        kind: 'promise',
        message: msg,
        stack: stack
      }
    });
  });

  try {
    var hookMap =
      (parentWin && parentWin.__agyVizFrameHooks) ||
      (parentWin && parentWin.global && parentWin.global.__agyVizFrameHooks);
    if (hookMap && typeof hookMap[frameId] === 'function') {
      hookMap[frameId](window, document);
    }
  } catch (hookErr) {
    safePost({
      type: 'agy-viz:frame-error',
      frameId: frameId,
      error: {
        kind: 'mount',
        message: hookErr && hookErr.message ? String(hookErr.message) : String(hookErr),
        stack: hookErr && hookErr.stack ? String(hookErr.stack) : undefined
      }
    });
  }

  var lastHeight = -1;
  var scheduled = false;

  function measureHeight() {
    var body = document.body;
    var docEl = document.documentElement;
    var bodyRectH = body && typeof body.getBoundingClientRect === 'function'
      ? body.getBoundingClientRect().height
      : 0;
    var bodyScrollH = body ? body.scrollHeight : 0;
    var raw = Math.ceil(Math.max(bodyScrollH || 0, bodyRectH || 0));
    if (raw <= 0 && docEl) {
      raw = Math.ceil(docEl.scrollHeight || 0);
    }
    return raw;
  }

  function reportHeightNow() {
    scheduled = false;
    var height = measureHeight();
    if (height > 0 && height !== lastHeight) {
      lastHeight = height;
      var width = document.documentElement ? document.documentElement.clientWidth : undefined;
      safePost({
        type: 'agy-viz:frame-resize',
        frameId: frameId,
        height: height,
        width: width
      });
    }
  }

  function scheduleReport() {
    if (scheduled) return;
    scheduled = true;
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(reportHeightNow);
    } else {
      window.setTimeout(reportHeightNow, 0);
    }
  }

  function attachObservers() {
    scheduleReport();
    if (typeof ResizeObserver !== 'undefined') {
      try {
        var ro = new ResizeObserver(scheduleReport);
        if (document.body) ro.observe(document.body);
        if (document.documentElement) ro.observe(document.documentElement);
      } catch (_roErr) {}
    }
    if (typeof MutationObserver !== 'undefined' && document.body) {
      try {
        var mo = new MutationObserver(scheduleReport);
        mo.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          characterData: true
        });
      } catch (_moErr) {}
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attachObservers);
  } else {
    attachObservers();
  }
  window.addEventListener('load', reportHeightNow);
})();
</script>`;
}

interface ParsedSourceParts {
  htmlAttrs: string;
  bodyAttrs: string;
  headExtraHtml: string;
  bodyInnerHtml: string;
  isStandaloneSvg: boolean;
}

function stripLeadingXmlProlog(source: string): string {
  return source.replace(/^\s*<\?xml\b[^>]*\?>\s*/i, '');
}

function parseWithDomParser(source: string): ParsedSourceParts {
  const cleaned = stripLeadingXmlProlog(source);
  const parser = new DOMParser();
  const doc = parser.parseFromString(cleaned, 'text/html');

  const htmlAttrs = serializeAttributes(doc.documentElement);
  const bodyAttrs = doc.body ? serializeAttributes(doc.body) : '';

  const headParts: string[] = [];
  if (doc.head) {
    for (const child of Array.from(doc.head.children)) {
      if (isSafeHeadElement(child)) {
        headParts.push(child.outerHTML);
      }
    }
  }

  const bodyInnerHtml = doc.body ? doc.body.innerHTML : cleaned;
  const bodyChildren = doc.body ? Array.from(doc.body.children) : [];
  const isStandaloneSvg =
    headParts.length === 0 &&
    bodyChildren.length === 1 &&
    bodyChildren[0]?.tagName.toLowerCase() === 'svg';

  return {
    htmlAttrs,
    bodyAttrs,
    headExtraHtml: headParts.join('\n'),
    bodyInnerHtml,
    isStandaloneSvg,
  };
}

function parseWithFallback(source: string): ParsedSourceParts {
  const cleaned = stripLeadingXmlProlog(source).trim();
  const htmlMatch = cleaned.match(/<html([^>]*)>([\s\S]*?)<\/html>/i);
  const inner = htmlMatch ? htmlMatch[2] ?? cleaned : cleaned;
  const htmlAttrs = htmlMatch?.[1] ?? '';

  const headMatch = inner.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
  const bodyMatch = inner.match(/<body([^>]*)>([\s\S]*?)<\/body>/i);

  const headExtraHtml = headMatch ? headMatch[1] ?? '' : '';
  const bodyAttrs = bodyMatch?.[1] ?? '';
  const bodyInnerHtml = bodyMatch
    ? bodyMatch[2] ?? ''
    : inner.replace(/<!doctype[^>]*>/i, '').replace(/<head[^>]*>[\s\S]*?<\/head>/i, '');

  const isStandaloneSvg = /^<svg\b/i.test(bodyInnerHtml.trim());

  return {
    htmlAttrs,
    bodyAttrs,
    headExtraHtml,
    bodyInnerHtml,
    isStandaloneSvg,
  };
}

/**
 * 规范化任意 HTML 片段、独立 SVG 或完整 <!DOCTYPE html> 文档为可注入 <iframe srcdoc> 的完整文档。
 * 严格零 eval / new Function，内置运行时错误上报、自然高度监测及用户脚本前置初始化钩子。
 */
export function normalizeWidgetHtml(
  rawSource: string,
  options: NormalizeHtmlOptions = {},
): string {
  const frameId = options.frameId ?? 'agy-frame-default';
  const parts =
    typeof DOMParser !== 'undefined' ? parseWithDomParser(rawSource) : parseWithFallback(rawSource);

  const baseCssLines = [
    ':root { color-scheme: light dark; }',
    '*, *::before, *::after { box-sizing: border-box; }',
    'html, body { margin: 0; padding: 0; height: auto; background: transparent; color: var(--foreground, var(--color-text-primary, #1f2937)); font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif); font-size: 14px; line-height: 1.5; }',
  ];
  if (parts.isStandaloneSvg) {
    baseCssLines.push('svg { max-width: 100%; height: auto; display: block; margin: 0 auto; }');
  }

  const bootstrapScript = buildBootstrapScript(frameId);

  return `<!doctype html>
<html${parts.htmlAttrs}>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <style data-agy-viz-base="true">${baseCssLines.join('\n')}</style>
    ${bootstrapScript}
    ${parts.headExtraHtml}
  </head>
  <body${parts.bodyAttrs}>
    ${parts.bodyInnerHtml}
  </body>
</html>`;
}
