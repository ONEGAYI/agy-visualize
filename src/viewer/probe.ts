import type { App } from '@modelcontextprotocol/ext-apps';

export interface ToolInputPartialStats {
  triggered: boolean;
  count: number;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  lastKeys: string[];
}

export interface IframeSrcdocProbeResult {
  allowed: boolean;
  elapsedMs: number;
  reason: string;
}

export interface EvalProbeResult {
  evalAllowed: boolean;
  evalResult: unknown;
  evalError: string | null;
  newFunctionAllowed: boolean;
  newFunctionResult: unknown;
  newFunctionError: string | null;
}

export interface BlobUrlProbeResult {
  allowed: boolean;
  urlPrefix: string | null;
  error: string | null;
}

export interface HostContextProbeSummary {
  theme: string | null;
  displayMode: string | null;
  availableDisplayModes: string[] | null;
  containerDimensions: Record<string, unknown> | null;
  platform: string | null;
  locale: string | null;
  timeZone: string | null;
  styleVariableKeys: string[];
  styleVariableCount: number;
  rawPresent: boolean;
}

export interface RuntimeProbeReport {
  probedAt: string;
  surface: string;
  origin: string;
  isOpaqueOrigin: boolean;
  iframeSrcdoc: IframeSrcdocProbeResult;
  evalAndFunction: EvalProbeResult;
  toolInputPartial: ToolInputPartialStats;
  blobUrl: BlobUrlProbeResult;
  hostContext: HostContextProbeSummary;
  hostCapabilities: Record<string, unknown> | null;
}

export function probeIframeSrcdoc(timeoutMs = 600): Promise<IframeSrcdocProbeResult> {
  return new Promise((resolve) => {
    const start = performance.now();
    const nonce = `agy-probe-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    iframe.setAttribute('aria-hidden', 'true');

    let settled = false;
    let timerId: number | undefined;

    const cleanup = () => {
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
        timerId = undefined;
      }
      window.removeEventListener('message', onMessage);
      iframe.remove();
    };

    const finish = (allowed: boolean, reason: string) => {
      if (settled) return;
      settled = true;
      const elapsedMs = Math.round(performance.now() - start);
      cleanup();
      resolve({ allowed, elapsedMs, reason });
    };

    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; nonce?: string } | null;
      if (data && data.type === 'agy-visualize-srcdoc-probe' && data.nonce === nonce) {
        finish(true, 'received-postMessage');
      }
    };

    window.addEventListener('message', onMessage);
    timerId = window.setTimeout(() => {
      finish(false, `timeout-${timeoutMs}ms-blocked-by-csp-or-sandbox`);
    }, timeoutMs);

    try {
      iframe.srcdoc = `<!doctype html><html><body><script>try{window.parent.postMessage({type:"agy-visualize-srcdoc-probe",nonce:${JSON.stringify(nonce)}},"*");}catch(e){}</script></body></html>`;
      document.body.appendChild(iframe);
    } catch (err) {
      finish(false, `exception:${err instanceof Error ? err.message : String(err)}`);
    }
  });
}

export function probeEvalAndFunction(): EvalProbeResult {
  let evalAllowed = false;
  let evalResult: unknown = null;
  let evalError: string | null = null;

  try {
    // 使用间接 eval 测试 CSP script-src unsafe-eval 行为
    const indirectEval = eval;
    evalResult = indirectEval('1+1');
    evalAllowed = evalResult === 2;
  } catch (err) {
    evalAllowed = false;
    evalError = err instanceof Error ? err.message : String(err);
  }

  let newFunctionAllowed = false;
  let newFunctionResult: unknown = null;
  let newFunctionError: string | null = null;

  try {
    const fn = new Function('return 1+1');
    newFunctionResult = fn();
    newFunctionAllowed = newFunctionResult === 2;
  } catch (err) {
    newFunctionAllowed = false;
    newFunctionError = err instanceof Error ? err.message : String(err);
  }

  return {
    evalAllowed,
    evalResult,
    evalError,
    newFunctionAllowed,
    newFunctionResult,
    newFunctionError,
  };
}

export function probeBlobUrl(): BlobUrlProbeResult {
  try {
    const blob = new Blob(['ok'], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const allowed = typeof url === 'string' && url.startsWith('blob:');
    const urlPrefix = typeof url === 'string' ? url.slice(0, 28) : null;
    try {
      URL.revokeObjectURL(url);
    } catch {
      // 释放失败不影响探测判定
    }
    return { allowed, urlPrefix, error: null };
  } catch (err) {
    return {
      allowed: false,
      urlPrefix: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function collectHostContextSummary(app: App): HostContextProbeSummary {
  const ctx = app.getHostContext();
  if (!ctx) {
    return {
      theme: null,
      displayMode: null,
      availableDisplayModes: null,
      containerDimensions: null,
      platform: null,
      locale: null,
      timeZone: null,
      styleVariableKeys: [],
      styleVariableCount: 0,
      rawPresent: false,
    };
  }

  const vars = ctx.styles?.variables ?? {};
  const styleVariableKeys = Object.keys(vars).sort();

  return {
    theme: ctx.theme ?? null,
    displayMode: ctx.displayMode ?? null,
    availableDisplayModes: ctx.availableDisplayModes ? [...ctx.availableDisplayModes] : null,
    containerDimensions: ctx.containerDimensions
      ? (JSON.parse(JSON.stringify(ctx.containerDimensions)) as Record<string, unknown>)
      : null,
    platform: ctx.platform ?? null,
    locale: ctx.locale ?? null,
    timeZone: ctx.timeZone ?? null,
    styleVariableKeys,
    styleVariableCount: styleVariableKeys.length,
    rawPresent: true,
  };
}

export async function runRuntimeProbes(
  app: App,
  surface: string,
  partialStats: ToolInputPartialStats,
): Promise<RuntimeProbeReport> {
  const [iframeSrcdoc] = await Promise.all([probeIframeSrcdoc(600)]);
  const evalAndFunction = probeEvalAndFunction();
  const blobUrl = probeBlobUrl();
  const hostContext = collectHostContextSummary(app);
  const rawCaps = app.getHostCapabilities();
  const hostCapabilities = rawCaps
    ? (JSON.parse(JSON.stringify(rawCaps)) as Record<string, unknown>)
    : null;

  return {
    probedAt: new Date().toISOString(),
    surface,
    origin: window.location.origin,
    isOpaqueOrigin: window.location.origin === 'null',
    iframeSrcdoc,
    evalAndFunction,
    toolInputPartial: {
      triggered: partialStats.triggered,
      count: partialStats.count,
      firstSeenAt: partialStats.firstSeenAt,
      lastSeenAt: partialStats.lastSeenAt,
      lastKeys: [...partialStats.lastKeys],
    },
    blobUrl,
    hostContext,
    hostCapabilities,
  };
}
