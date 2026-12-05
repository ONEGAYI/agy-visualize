import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * KaTeX 字体精简插件：
 * 在单文件内联前移除冗余的 .woff 与 .ttf 字体声明，仅保留现代浏览器及 WebView 通用且体积最小的 .woff2 字体。
 */
function katexWoff2OnlyPlugin(): Plugin {
  return {
    name: 'agy-katex-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      const normalizedId = id.replaceAll('\\', '/').split('?')[0];
      if (!normalizedId?.endsWith('katex/dist/katex.min.css')) {
        return null;
      }
      const stripped = code
        .replace(/,\s*url\([^)]+\.(?:woff|ttf)(?:\?[^)]*)?\)\s*format\(["'][^"']+["']\)/gi, '')
        .replace(/url\([^)]+\.(?:woff|ttf)(?:\?[^)]*)?\)\s*format\(["'][^"']+["']\)\s*,\s*/gi, '');
      return { code: stripped, map: null };
    },
  };
}

export default defineConfig({
  root: path.resolve(__dirname, 'src/viewer'),
  plugins: [katexWoff2OnlyPlugin(), viteSingleFile()],
  esbuild: {
    legalComments: 'none',
  },
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    cssCodeSplit: false,
    rollupOptions: {
      input: path.resolve(__dirname, 'src/viewer/viewer.html'),
    },
  },
});
