import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RESOURCE_CSP_DOMAINS } from '../src/server/server.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DEPLOY_SCRIPT_PATH = path.resolve(REPO_ROOT, 'scripts', 'deploy-local.mjs');

const ALLOWED_PLUGIN_MANIFEST_FIELDS = new Set([
  'name',
  'displayName',
  'version',
  'description',
  'logo',
  'author',
  'homepage',
  'repository',
  'suggestedPrompts',
  'disabled',
]);

const EXPECTED_SKILL_REFERENCES = [
  'references/chart.md',
  'references/diagram.md',
  'references/mockup.md',
  'references/interactive.md',
] as const;

function parseFrontmatter(markdown: string): {
  hasFrontmatter: boolean;
  fields: Record<string, string>;
  body: string;
} {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { hasFrontmatter: false, fields: {}, body: normalized };
  }

  const fields: Record<string, string> = {};
  for (const rawLine of (match[1] ?? '').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx > 0) {
      const key = line.slice(0, colonIdx).trim();
      const value = line.slice(colonIdx + 1).trim().replace(/^['"]|['"]$/g, '');
      fields[key] = value;
    }
  }

  return {
    hasFrontmatter: true,
    fields,
    body: match[2] ?? '',
  };
}

describe('T6 插件完整性契约：manifest、路由规则、模块化 Skill、Logo、README 与部署复制', () => {
  let tmpRoot: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agy-visualize-t6-'));
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('plugin.json 字段严格符合白名单，包含 3 条建议提示词且 logo 为合法 128x128 透明 SVG', async () => {
    const manifestRaw = await fs.readFile(path.join(REPO_ROOT, 'plugin.json'), 'utf8');
    const manifest = JSON.parse(manifestRaw) as Record<string, unknown>;

    const keys = Object.keys(manifest);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(ALLOWED_PLUGIN_MANIFEST_FIELDS.has(key)).toBe(true);
    }

    expect(manifest.name).toBe('agy-visualize');
    expect(typeof manifest.description).toBe('string');
    expect((manifest.description as string).trim().length).toBeGreaterThan(10);

    expect(Array.isArray(manifest.suggestedPrompts)).toBe(true);
    const prompts = manifest.suggestedPrompts as unknown[];
    expect(prompts).toHaveLength(3);
    for (const prompt of prompts) {
      expect(typeof prompt).toBe('string');
      expect((prompt as string).trim().length).toBeGreaterThan(0);
    }

    expect(manifest.logo).toBe('assets/logo.svg');
    expect(path.isAbsolute(manifest.logo as string)).toBe(false);
    expect(String(manifest.logo)).not.toMatch(/^https?:\/\//i);

    const logoPath = path.join(REPO_ROOT, manifest.logo as string);
    const logoSvg = await fs.readFile(logoPath, 'utf8');
    expect(logoSvg.trim().length).toBeGreaterThan(100);
    expect(logoSvg).toMatch(/<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(logoSvg).toMatch(/width="128"/);
    expect(logoSvg).toMatch(/height="128"/);
    expect(logoSvg).toMatch(/viewBox="0 0 128 128"/);
    expect(logoSvg).toMatch(/<\/svg>\s*$/);
  });

  it('rules/AGENTS.md 为纯 Markdown（严禁 YAML frontmatter），精简覆盖双工具选型与路由边界', async () => {
    const rulesPath = path.join(REPO_ROOT, 'rules', 'AGENTS.md');
    const content = await fs.readFile(rulesPath, 'utf8');
    const trimmed = content.trim();

    expect(trimmed.length).toBeGreaterThan(100);
    // AGY 插件 rules/AGENTS.md 严禁 YAML frontmatter
    expect(trimmed.startsWith('---')).toBe(false);
    expect(parseFrontmatter(trimmed).hasFrontmatter).toBe(false);

    // 精简高信号（约 12-20 行，允许少量标题/空行余量）
    const lineCount = trimmed.split(/\r?\n/).length;
    expect(lineCount).toBeGreaterThanOrEqual(10);
    expect(lineCount).toBeLessThanOrEqual(28);

    // 明文包含双模型可见工具名、与 generative_ui 边界、widgetId 侧栏快捷路由与 Skill 引导
    expect(content).toContain('render_inline_widget');
    expect(content).toContain('open_sidepane_canvas');
    expect(content).toContain('generative_ui');
    expect(content).toContain('widgetId');
    expect(content).toContain('agy-visualize');
    expect(content).toMatch(/800\s*px/i);
  });

  it('skills/visualize/SKILL.md 具备合规 frontmatter，并渐进式路由到 4 个完整非空的 references/*.md', async () => {
    const skillDir = path.join(REPO_ROOT, 'skills', 'visualize');
    const skillRaw = await fs.readFile(path.join(skillDir, 'SKILL.md'), 'utf8');
    const parsed = parseFrontmatter(skillRaw);

    expect(parsed.hasFrontmatter).toBe(true);
    expect(parsed.fields.name).toBe('agy-visualize');
    expect(parsed.fields.description?.length).toBeGreaterThan(20);

    // 主 SKILL.md 需覆盖工具选型、硬约束并链接 4 个按需参考模块
    expect(parsed.body).toContain('render_inline_widget');
    expect(parsed.body).toContain('open_sidepane_canvas');
    expect(parsed.body).toContain('html');
    expect(parsed.body).toContain('filePath');
    expect(parsed.body).toMatch(/eval/);
    expect(parsed.body).toMatch(/new Function/);
    expect(parsed.body).toMatch(/800\s*px/i);

    for (const relRef of EXPECTED_SKILL_REFERENCES) {
      expect(parsed.body).toContain(relRef);
      const refPath = path.join(skillDir, relRef);
      const stat = await fs.stat(refPath);
      expect(stat.size).toBeGreaterThan(200);
    }

    // 1. chart.md：对齐 offline-libs.ts、theme.ts 与 4 个白名单 CDN
    const chartDoc = await fs.readFile(path.join(skillDir, 'references', 'chart.md'), 'utf8');
    expect(chartDoc).toContain('Chart');
    for (let i = 1; i <= 6; i += 1) {
      expect(chartDoc).toContain(`--chart-${i}`);
      expect(chartDoc).toContain(`--viz-series-${i}`);
    }
    expect(chartDoc).toContain('themechange');
    for (const domain of RESOURCE_CSP_DOMAINS) {
      expect(chartDoc).toContain(domain);
    }
    expect(chartDoc).toMatch(/ECharts/i);
    expect(chartDoc).toMatch(/D3/i);
    expect(chartDoc).toMatch(/Plotly/i);

    // 2. diagram.md：Mermaid、纯 SVG、Lucide 与 KaTeX
    const diagramDoc = await fs.readFile(path.join(skillDir, 'references', 'diagram.md'), 'utf8');
    expect(diagramDoc).toContain('mermaid');
    expect(diagramDoc).toContain('mermaid.render');
    expect(diagramDoc).toMatch(/<svg|viewBox/i);
    expect(diagramDoc).toContain('data-lucide');
    expect(diagramDoc).toContain('katex.render');
    expect(diagramDoc).toContain('data-katex');
    expect(diagramDoc).toContain('.katex-expr');

    // 3. mockup.md：离线 Tailwind (UnoCSS preset-wind3)、双套变量映射与 Inline/Canvas 边界
    const mockupDoc = await fs.readFile(path.join(skillDir, 'references', 'mockup.md'), 'utf8');
    expect(mockupDoc).toContain('preset-wind3');
    expect(mockupDoc).toContain('dark:');
    expect(mockupDoc).toContain('--color-background-primary');
    expect(mockupDoc).toContain('--color-text-primary');
    expect(mockupDoc).toContain('--background');
    expect(mockupDoc).toContain('--card');
    expect(mockupDoc).toContain('--foreground');
    expect(mockupDoc).toContain('--border');
    expect(mockupDoc).toContain('open_sidepane_canvas');

    // 4. interactive.md：完整 window.agyViz Bridge 契约与安全边界
    const interactiveDoc = await fs.readFile(
      path.join(skillDir, 'references', 'interactive.md'),
      'utf8',
    );
    for (const token of [
      'window.agyViz',
      'sendPrompt',
      'attachContext',
      'saveState',
      'loadState',
      'initialState',
      '256 KiB',
      'openLink',
      'openFile',
      'getTheme',
      'onThemeChange',
      'surface',
      'widgetId',
      'capabilities',
      'eval',
      'new Function',
      'window.confirm',
    ]) {
      expect(interactiveDoc).toContain(token);
    }
  });

  it('README.md 存在且覆盖核心能力、对比、安装部署、工具与 Bridge、离线库、CDN、远端海报图及开发测试指引', async () => {
    const readme = await fs.readFile(path.join(REPO_ROOT, 'README.md'), 'utf8');
    expect(readme.trim().length).toBeGreaterThan(500);
    // AGY 插件概览页须以标准 Markdown 开头，禁止裸 HTML 相对路径头图导致裂图
    expect(readme.trimStart().startsWith('# ')).toBe(true);
    expect(readme).not.toMatch(/<img\s+[^>]*src=["'](?!https?:\/\/)/i);

    const expectedImages = [
      'hero-banner.png',
      'before-after-chat.png',
      'sidepane-workflow.png',
      'theme-share-interact.png',
      'plugin-real-host-ui.png',
    ];
    for (const imgName of expectedImages) {
      const remoteUrl = `https://raw.githubusercontent.com/ONEGAYI/agy-visualize/main/docs/images/${imgName}`;
      expect(readme).toContain(remoteUrl);
      const stat = await fs.stat(path.join(REPO_ROOT, 'docs', 'images', imgName));
      expect(stat.size).toBeGreaterThan(10_000);
    }

    for (const keyword of [
      'generative_ui',
      'npm install',
      'npm run build',
      'npm run deploy:local',
      'render_inline_widget',
      'open_sidepane_canvas',
      'window.agyViz',
      'Chart.js',
      'Mermaid',
      'Lucide',
      'KaTeX',
      'Tailwind',
      'AGY_VISUALIZE_VIEWER_HTML',
      'npm test',
    ]) {
      expect(readme).toContain(keyword);
    }

    for (const domain of RESOURCE_CSP_DOMAINS) {
      expect(readme).toContain(domain);
    }
  });

  it('scripts/deploy-local.mjs --target <tmp> 完整复制插件清单、产物、规则与全部 Skill 引用文件', async () => {
    const deployTarget = path.join(tmpRoot, 'deployed-agy-visualize');
    // 预置一个过期文件验证洁净覆盖
    await fs.mkdir(path.join(deployTarget, 'skills', 'visualize', 'references'), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(deployTarget, 'skills', 'visualize', 'references', 'obsolete.md'),
      'stale',
      'utf8',
    );

    const { stdout } = await execFileAsync(process.execPath, [
      DEPLOY_SCRIPT_PATH,
      '--target',
      deployTarget,
    ]);
    expect(stdout).toContain(deployTarget);

    const expectedFiles = [
      'plugin.json',
      'mcp_config.json',
      'README.md',
      'dist/server.mjs',
      'dist/viewer.html',
      'assets/logo.svg',
      'rules/AGENTS.md',
      'skills/visualize/SKILL.md',
      'skills/visualize/references/chart.md',
      'skills/visualize/references/diagram.md',
      'skills/visualize/references/mockup.md',
      'skills/visualize/references/interactive.md',
    ];

    for (const rel of expectedFiles) {
      const destFile = path.join(deployTarget, rel);
      const stat = await fs.stat(destFile);
      expect(stat.size).toBeGreaterThan(0);

      // 确认非构建产物与源文件内容完全一致
      if (!rel.startsWith('dist/')) {
        const [srcContent, destContent] = await Promise.all([
          fs.readFile(path.join(REPO_ROOT, rel), 'utf8'),
          fs.readFile(destFile, 'utf8'),
        ]);
        expect(destContent).toBe(srcContent);
      }
    }

    // 验证过期文件被清理
    await expect(
      fs.access(path.join(deployTarget, 'skills', 'visualize', 'references', 'obsolete.md')),
    ).rejects.toThrow();
  });
});
