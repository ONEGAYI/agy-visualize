import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  RESOURCE_CSP_DOMAINS,
  VIEWER_RESOURCE_MIME_TYPE,
  VIEWER_RESOURCE_URI,
  createVisualizeServer,
} from '../src/server/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DIST_VIEWER_PATH = path.resolve(REPO_ROOT, 'dist', 'viewer.html');
const HARD_MAX_BYTES = 10 * 1024 * 1024;
const TARGET_MAX_BYTES = 5 * 1024 * 1024;

const EXPECTED_CSP_ORIGINS = [
  'https://cdn.jsdelivr.net',
  'https://unpkg.com',
  'https://cdnjs.cloudflare.com',
  'https://esm.sh',
];

async function createConnectedPair(dataDir: string, viewerHtmlPath = DIST_VIEWER_PATH) {
  const server = createVisualizeServer({ dataDir, viewerHtmlPath });
  const client = new Client({ name: 't5-test-client', version: '0.1.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return {
    server,
    client,
    async close() {
      await Promise.all([client.close(), server.close()]);
    },
  };
}

describe('T5 服务端门禁：CSP 白名单、单文件体积门禁与离线内联核验', () => {
  let tmpRoot: string;
  let dataDir: string;
  let originalEnvViewerHtml: string | undefined;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-visualize-t5-'));
    dataDir = path.join(tmpRoot, 'data');
    await fs.mkdir(dataDir, { recursive: true });
    originalEnvViewerHtml = process.env.AGY_VISUALIZE_VIEWER_HTML;
    delete process.env.AGY_VISUALIZE_VIEWER_HTML;
  });

  afterEach(async () => {
    if (originalEnvViewerHtml === undefined) {
      delete process.env.AGY_VISUALIZE_VIEWER_HTML;
    } else {
      process.env.AGY_VISUALIZE_VIEWER_HTML = originalEnvViewerHtml;
    }
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('ui://agy-visualize/viewer.html 的 CSP resourceDomains 精确等于 4 个合法裸 origin', async () => {
    const pair = await createConnectedPair(dataDir);
    try {
      const read = await pair.client.readResource({ uri: VIEWER_RESOURCE_URI });
      expect(read.contents).toHaveLength(1);
      const item = read.contents[0] as {
        uri: string;
        mimeType?: string;
        _meta?: {
          ui?: {
            prefersBorder?: boolean;
            csp?: {
              resourceDomains?: string[];
              frameDomains?: string[];
              connectDomains?: string[];
              baseUriDomains?: string[];
            };
          };
        };
      };

      expect(item.uri).toBe(VIEWER_RESOURCE_URI);
      expect(item.mimeType).toBe(VIEWER_RESOURCE_MIME_TYPE);
      expect(item._meta?.ui?.prefersBorder).toBe(false);

      const resourceDomains = item._meta?.ui?.csp?.resourceDomains;
      expect(resourceDomains).toEqual(EXPECTED_CSP_ORIGINS);
      expect([...RESOURCE_CSP_DOMAINS]).toEqual(EXPECTED_CSP_ORIGINS);

      for (const domain of resourceDomains ?? []) {
        const parsed = new URL(domain);
        expect(parsed.protocol).toBe('https:');
        expect(parsed.origin).toBe(domain);
        expect(parsed.pathname).toBe('/');
        expect(parsed.search).toBe('');
        expect(parsed.hash).toBe('');
        expect(domain).not.toMatch(/unsafe|'|"/i);
      }

      expect(item._meta?.ui?.csp?.frameDomains).toBeUndefined();
      expect(item._meta?.ui?.csp?.connectDomains).toBeUndefined();
      expect(item._meta?.ui?.csp?.baseUriDomains).toBeUndefined();
    } finally {
      await pair.close();
    }
  });

  it('dist/viewer.html 体积严格低于 10 MiB 上限且满足 ≤ 5 MiB 工程目标，零外链且已裁剪非 woff2 字体', async () => {
    const pair = await createConnectedPair(dataDir);
    try {
      const read = await pair.client.readResource({ uri: VIEWER_RESOURCE_URI });
      const html = (read.contents[0] as { text?: string }).text ?? '';
      const byteLength = Buffer.byteLength(html, 'utf8');
      const mib = byteLength / (1024 * 1024);

      console.info(
        `[T5 体积核验] dist/viewer.html = ${byteLength.toLocaleString()} bytes (${mib.toFixed(3)} MiB)`,
      );

      expect(byteLength).toBeGreaterThan(100 * 1024);
      expect(byteLength).toBeLessThan(HARD_MAX_BYTES);
      expect(byteLength).toBeLessThanOrEqual(TARGET_MAX_BYTES);

      // 严禁未内联的外部 script / stylesheet / font 链接
      expect(html).not.toMatch(/<script\b[^>]*\bsrc\s*=/i);
      expect(html).not.toMatch(/<link\b[^>]*\bhref\s*=\s*["']https?:/i);

      // 验证离线能力已内联打包进单一 Viewer，且 KaTeX 仅保留 woff2 字体（不含 woff/ttf）
      expect(html).toContain('data-agy-viz-katex');
      expect(html).toContain('data-agy-viz-tailwind');
      expect(html).toContain('.katex-display');
      expect(html).toContain('.katex-html');
      expect(html).toContain('@font-face');
      expect(html).toContain('KaTeX_Main');
      expect(html).toContain('data:font/woff2;base64,');
      expect(html).not.toMatch(/data:font\/ttf|data:font\/woff;|application\/font-woff|format\(["'](?:woff|truetype)["']\)/i);
    } finally {
      await pair.close();
    }
  });
});
