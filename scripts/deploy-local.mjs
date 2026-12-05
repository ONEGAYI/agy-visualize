import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function parseTargetArg(argv) {
  let targetDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-visualize');

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target') {
      const next = argv[i + 1];
      if (!next) {
        throw new Error('参数 --target 缺少目标路径');
      }
      targetDir = path.resolve(next);
      i += 1;
    } else if (arg.startsWith('--target=')) {
      const val = arg.slice('--target='.length);
      if (!val) {
        throw new Error('参数 --target= 缺少目标路径');
      }
      targetDir = path.resolve(val);
    }
  }

  return targetDir;
}

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function assertRequiredArtifacts() {
  const required = [
    path.join(REPO_ROOT, 'dist', 'server.mjs'),
    path.join(REPO_ROOT, 'dist', 'viewer.html'),
    path.join(REPO_ROOT, 'plugin.json'),
    path.join(REPO_ROOT, 'mcp_config.json'),
    path.join(REPO_ROOT, 'assets', 'logo.svg'),
    path.join(REPO_ROOT, 'rules', 'AGENTS.md'),
    path.join(REPO_ROOT, 'skills', 'visualize', 'SKILL.md'),
  ];

  const missing = [];
  for (const filePath of required) {
    if (!(await exists(filePath))) {
      missing.push(path.relative(REPO_ROOT, filePath));
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `部署中止：缺少必要产物 ${missing.join(', ')}。请先运行 npm run build。`,
    );
  }
}

async function copyEntryClean(srcPath, destPath) {
  await fs.rm(destPath, { recursive: true, force: true });
  await fs.cp(srcPath, destPath, { recursive: true });
}

async function main() {
  const targetDir = parseTargetArg(process.argv.slice(2));
  await assertRequiredArtifacts();

  await fs.mkdir(targetDir, { recursive: true });

  const requiredEntries = ['plugin.json', 'mcp_config.json', 'dist', 'assets', 'rules', 'skills'];
  const optionalEntries = ['README.md'];
  const copied = [];

  for (const entry of requiredEntries) {
    await copyEntryClean(path.join(REPO_ROOT, entry), path.join(targetDir, entry));
    copied.push(entry);
  }

  for (const entry of optionalEntries) {
    const srcPath = path.join(REPO_ROOT, entry);
    const destPath = path.join(targetDir, entry);
    if (await exists(srcPath)) {
      await copyEntryClean(srcPath, destPath);
      copied.push(entry);
    } else {
      await fs.rm(destPath, { recursive: true, force: true });
    }
  }

  console.log(`已洁净部署 agy-visualize 到: ${targetDir}`);
  console.log(`复制清单: ${copied.join(', ')}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
