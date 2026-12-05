import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ALLOWED_WIDGET_EXTENSIONS,
  MAX_WIDGET_FILE_BYTES,
  type SafeWidgetFileResult,
} from './types.js';

/**
 * 安全读取本地可视化 Widget 文件（仅允许绝对路径、真实路径为 .html/.htm/.svg 的普通文件且 ≤ 5 MiB）。
 */
export async function readSafeWidgetFile(filePath: string): Promise<SafeWidgetFileResult> {
  if (typeof filePath !== 'string' || filePath.trim().length === 0) {
    throw new Error('文件路径不能为空，且必须为绝对路径。');
  }

  if (filePath.includes('\0')) {
    throw new Error('非法文件路径：包含空字节。');
  }

  if (!path.isAbsolute(filePath)) {
    throw new Error(`仅允许传入绝对路径（收到相对路径：${filePath}）。`);
  }

  let realPath: string;
  try {
    realPath = await fs.realpath(filePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new Error(`目标文件不存在：${filePath}`);
    }
    throw new Error(
      `无法解析目标文件路径（${filePath}）：${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const stat = await fs.stat(realPath);
  if (!stat.isFile()) {
    throw new Error(`目标路径不是普通文件：${realPath}`);
  }

  const ext = path.extname(realPath).toLowerCase();
  if (!ALLOWED_WIDGET_EXTENSIONS.has(ext)) {
    throw new Error(
      `拒绝读取非白名单扩展名文件（真实路径 ${realPath}，仅允许 .html / .htm / .svg）。`,
    );
  }

  if (stat.size > MAX_WIDGET_FILE_BYTES) {
    throw new Error(
      `文件体积超出 5 MiB 安全上限（当前 ${stat.size} bytes，上限 ${MAX_WIDGET_FILE_BYTES} bytes）：${realPath}`,
    );
  }

  const buf = await fs.readFile(realPath);
  if (buf.byteLength > MAX_WIDGET_FILE_BYTES) {
    throw new Error(
      `文件体积超出 5 MiB 安全上限（当前 ${buf.byteLength} bytes，上限 ${MAX_WIDGET_FILE_BYTES} bytes）：${realPath}`,
    );
  }

  let content = buf.toString('utf8');
  if (content.startsWith('\uFEFF')) {
    content = content.slice(1);
  }

  return {
    content,
    realPath,
    byteLength: Buffer.byteLength(content, 'utf8'),
  };
}
