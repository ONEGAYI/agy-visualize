import os from 'node:os';
import path from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createVisualizeServer } from './server.js';

function parseDataDir(argv: string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--data-dir') {
      const next = argv[i + 1];
      if (next) {
        return path.resolve(next);
      }
    } else if (arg && arg.startsWith('--data-dir=')) {
      const value = arg.slice('--data-dir='.length);
      if (value) {
        return path.resolve(value);
      }
    }
  }

  const envData = process.env.PLUGIN_DATA?.trim();
  if (envData) {
    return path.resolve(envData);
  }

  return path.join(os.tmpdir(), 'agy-visualize-data');
}

async function main(): Promise<void> {
  const dataDir = parseDataDir(process.argv.slice(2));
  const server = createVisualizeServer({ dataDir });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error('[agy-visualize] MCP Server 启动失败:', error);
  process.exitCode = 1;
});
