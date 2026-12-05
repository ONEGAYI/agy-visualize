import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_CHUNK_BYTES,
  DEFAULT_MAX_TOTAL_BYTES,
  DEFAULT_MAX_WIDGET_COUNT,
  MAX_WIDGET_STATE_BYTES,
  type LoadStateResult,
  type SaveStateResult,
  type WidgetChunk,
  type WidgetHandle,
  type WidgetIndexFile,
  type WidgetMetadataBase,
  type WidgetRecord,
  type WidgetSummary,
  type WidgetSurface,
} from './types.js';

const SAFE_WIDGET_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export interface WidgetStoreOptions {
  dataDir: string;
  maxWidgets?: number;
  maxTotalBytes?: number;
}

export interface SaveWidgetInput {
  widgetId?: string;
  title: string;
  surface: WidgetSurface;
  html: string;
  description?: string;
  maxHeight?: number;
  initialState?: Record<string, unknown>;
}

/**
 * 校验 Widget ID 合法性，防止路径穿越。
 */
export function assertValidWidgetId(widgetId: string): string {
  if (typeof widgetId !== 'string' || !SAFE_WIDGET_ID_PATTERN.test(widgetId)) {
    throw new Error(
      `非法 widgetId：${String(widgetId)}（仅允许 1-128 位字母、数字、下划线或连字符）。`,
    );
  }
  return widgetId;
}

/**
 * 原子写入文件内容，先写入同目录隐藏临时文件再 rename（兼容 Windows EPERM/EEXIST/EBUSY）。
 */
export async function atomicWriteFile(filePath: string, data: string | Buffer): Promise<number> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });

  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  const tmpFile = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`,
  );

  await fs.writeFile(tmpFile, buf);
  try {
    await renameWithWindowsRetry(tmpFile, filePath);
  } catch (err) {
    await fs.rm(tmpFile, { force: true });
    throw err;
  }

  return buf.byteLength;
}

async function renameWithWindowsRetry(tmpFile: string, destPath: string): Promise<void> {
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await fs.rename(tmpFile, destPath);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      const isRetryable = code === 'EPERM' || code === 'EEXIST' || code === 'EBUSY';
      if (!isRetryable || attempt === maxAttempts) {
        throw err;
      }
      await fs.rm(destPath, { force: true });
    }
  }
}

interface ByteRange {
  start: number;
  end: number;
}

/**
 * 计算按 UTF-8 字节安全切分的分块边界，绝不在多字节字符中间切断。
 */
function computeUtf8ChunkRanges(buf: Buffer, chunkSize: number): ByteRange[] {
  if (buf.byteLength === 0) {
    return [{ start: 0, end: 0 }];
  }

  const ranges: ByteRange[] = [];
  let offset = 0;
  while (offset < buf.byteLength) {
    let end = Math.min(offset + chunkSize, buf.byteLength);
    if (end < buf.byteLength) {
      // 回退到当前多字节序列起始字节之前（UTF-8 续字节特征为 10xxxxxx）
      while (end > offset && (buf[end]! & 0xc0) === 0x80) {
        end -= 1;
      }
      // 极端情况（测试传入极小 chunkSize < 单字符字节数）时，至少包含完整单字符
      if (end === offset) {
        end = offset + 1;
        while (end < buf.byteLength && (buf[end]! & 0xc0) === 0x80) {
          end += 1;
        }
      }
    }
    ranges.push({ start: offset, end });
    offset = end;
  }

  return ranges;
}

function serializeWidgetState(
  state: unknown,
  label = 'Widget State',
): { serialized: string; byteLength: number } {
  if (state === undefined) {
    throw new Error('参数错误：state 不能为空（undefined）。');
  }
  let json: string | undefined;
  try {
    json = JSON.stringify(state, null, 2);
  } catch (err) {
    throw new Error(
      `参数错误：state 无法序列化为 JSON（${err instanceof Error ? err.message : String(err)}）。`,
    );
  }
  if (json === undefined) {
    throw new Error('参数错误：state 必须为合法 JSON 可序列化值。');
  }
  const serialized = `${json}\n`;
  const byteLength = Buffer.byteLength(serialized, 'utf8');
  if (byteLength > MAX_WIDGET_STATE_BYTES) {
    throw new Error(
      `${label} 体积超出 256 KiB 上限（当前 ${byteLength} bytes，上限 ${MAX_WIDGET_STATE_BYTES} bytes）。`,
    );
  }
  return { serialized, byteLength };
}

function pickWidgetMetadataBase(
  record: WidgetRecord,
  overrides?: { surface?: WidgetSurface; byteLength?: number },
): WidgetMetadataBase {
  return {
    widgetId: record.widgetId,
    title: record.title,
    surface: overrides?.surface ?? record.surface,
    ...(record.description !== undefined ? { description: record.description } : {}),
    ...(record.maxHeight !== undefined ? { maxHeight: record.maxHeight } : {}),
    hasInitialState: record.hasInitialState,
    byteLength: overrides?.byteLength ?? record.byteLength,
  };
}

function toWidgetSummary(record: WidgetRecord): WidgetSummary {
  return {
    ...pickWidgetMetadataBase(record),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastAccessedAt: record.lastAccessedAt,
  };
}

function toWidgetHandle(record: WidgetRecord, surfaceOverride?: WidgetSurface): WidgetHandle {
  return {
    ...pickWidgetMetadataBase(record, { surface: surfaceOverride }),
    truncated: false,
  };
}

/**
 * 零原生依赖原子文件存储，维护 `${PLUGIN_DATA}/widgets/` 索引、源码、状态及 LRU 淘汰。
 */
export class WidgetStore {
  readonly dataDir: string;
  readonly widgetsDir: string;
  readonly indexPath: string;
  readonly maxWidgets: number;
  readonly maxTotalBytes: number;

  private opQueue: Promise<void> = Promise.resolve();

  constructor(options: WidgetStoreOptions) {
    this.dataDir = path.resolve(options.dataDir);
    this.widgetsDir = path.join(this.dataDir, 'widgets');
    this.indexPath = path.join(this.widgetsDir, 'index.json');
    this.maxWidgets = options.maxWidgets ?? DEFAULT_MAX_WIDGET_COUNT;
    this.maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(task, task);
    this.opQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  getStatePath(widgetId: string): string {
    const safeId = assertValidWidgetId(widgetId);
    return path.join(this.widgetsDir, `${safeId}.state.json`);
  }

  private async readIndex(): Promise<WidgetIndexFile> {
    try {
      const raw = await fs.readFile(this.indexPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<WidgetIndexFile>;
      if (parsed && Array.isArray(parsed.widgets)) {
        return {
          version: 1,
          widgets: parsed.widgets.map((w) => ({
            ...w,
            stateByteLength: typeof w.stateByteLength === 'number' ? w.stateByteLength : 0,
          })),
        };
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        throw err;
      }
    }
    return { version: 1, widgets: [] };
  }

  private async writeIndex(index: WidgetIndexFile): Promise<void> {
    await atomicWriteFile(this.indexPath, `${JSON.stringify(index, null, 2)}\n`);
  }

  private computeTotalBytes(records: WidgetRecord[]): number {
    let total = 0;
    for (const item of records) {
      total += item.byteLength + (item.stateByteLength ?? 0);
    }
    return total;
  }

  private async evictIfNeeded(index: WidgetIndexFile): Promise<void> {
    // 索引数组保持 MRU 在前、LRU 在后，按此顺序由尾端淘汰可保证同毫秒写入亦严格确定
    const evicted: WidgetRecord[] = [];

    while (
      index.widgets.length > this.maxWidgets ||
      (index.widgets.length > 1 && this.computeTotalBytes(index.widgets) > this.maxTotalBytes)
    ) {
      const victim = index.widgets.pop();
      if (!victim) break;
      evicted.push(victim);
    }

    for (const victim of evicted) {
      await Promise.all([
        fs.rm(path.join(this.widgetsDir, victim.sourceFileName), { force: true }),
        fs.rm(path.join(this.widgetsDir, victim.stateFileName ?? `${victim.widgetId}.state.json`), {
          force: true,
        }),
      ]);
    }
  }

  private promoteRecord(index: WidgetIndexFile, targetId: string, accessedAt: string): WidgetRecord | null {
    const idx = index.widgets.findIndex((item) => item.widgetId === targetId);
    if (idx === -1) return null;
    const [record] = index.widgets.splice(idx, 1);
    if (!record) return null;
    record.lastAccessedAt = accessedAt;
    index.widgets.unshift(record);
    return record;
  }

  async saveWidget(input: SaveWidgetInput): Promise<WidgetHandle> {
    return this.enqueue(async () => {
      const widgetId = input.widgetId ? assertValidWidgetId(input.widgetId) : crypto.randomUUID();
      await fs.mkdir(this.widgetsDir, { recursive: true });

      const nowIso = new Date().toISOString();
      const sourceFileName = `${widgetId}.html`;
      const stateFileName = `${widgetId}.state.json`;

      let serializedState: string | null = null;
      if (input.initialState !== undefined) {
        serializedState = serializeWidgetState(input.initialState, 'initialState').serialized;
      }

      const index = await this.readIndex();
      const existingIdx = index.widgets.findIndex((w) => w.widgetId === widgetId);
      const existing = existingIdx >= 0 ? index.widgets[existingIdx] : undefined;
      if (existingIdx >= 0) {
        index.widgets.splice(existingIdx, 1);
      }

      const byteLength = await atomicWriteFile(path.join(this.widgetsDir, sourceFileName), input.html);

      let stateByteLength = existing?.stateByteLength ?? 0;
      let hasInitialState = existing?.hasInitialState ?? false;
      if (serializedState !== null) {
        stateByteLength = await atomicWriteFile(
          path.join(this.widgetsDir, stateFileName),
          serializedState,
        );
        hasInitialState = true;
      }

      const record: WidgetRecord = {
        widgetId,
        title: input.title,
        surface: input.surface,
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.maxHeight !== undefined ? { maxHeight: input.maxHeight } : {}),
        hasInitialState,
        byteLength,
        stateByteLength,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
        lastAccessedAt: nowIso,
        sourceFileName,
        ...(hasInitialState || existing?.stateFileName ? { stateFileName } : {}),
      };

      index.widgets.unshift(record);
      await this.evictIfNeeded(index);
      await this.writeIndex(index);

      return toWidgetHandle(record);
    });
  }

  async getWidgetHandle(
    widgetId: string,
    surfaceOverride?: WidgetSurface,
    titleOverride?: string,
  ): Promise<WidgetHandle | null> {
    return this.enqueue(async () => {
      const safeId = assertValidWidgetId(widgetId);
      const index = await this.readIndex();
      const record = this.promoteRecord(index, safeId, new Date().toISOString());
      if (!record) return null;

      await this.writeIndex(index);
      const handle = toWidgetHandle(record, surfaceOverride);
      if (titleOverride !== undefined) {
        handle.title = titleOverride;
      }
      return handle;
    });
  }

  async getWidgetChunk(
    widgetId: string,
    chunkIndex = 0,
    chunkSize = DEFAULT_CHUNK_BYTES,
  ): Promise<WidgetChunk> {
    return this.enqueue(async () => {
      const safeId = assertValidWidgetId(widgetId);
      if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
        throw new Error(`非法分块索引：chunkIndex=${String(chunkIndex)}（必须为非负整数）。`);
      }
      if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
        throw new Error(`非法分块大小：chunkSize=${String(chunkSize)}（必须为正整数）。`);
      }

      const index = await this.readIndex();
      const record = this.promoteRecord(index, safeId, new Date().toISOString());
      if (!record) {
        throw new Error(`未找到 Widget：${safeId}（可能已被 LRU 淘汰或不存在）。`);
      }

      const sourcePath = path.join(this.widgetsDir, record.sourceFileName);
      let buf: Buffer;
      try {
        buf = await fs.readFile(sourcePath);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') {
          throw new Error(`未找到 Widget 源码文件：${safeId}`);
        }
        throw err;
      }

      const ranges = computeUtf8ChunkRanges(buf, chunkSize);
      if (chunkIndex >= ranges.length) {
        throw new Error(
          `分块索引越界：chunkIndex=${chunkIndex}，有效范围 0..${ranges.length - 1}。`,
        );
      }

      await this.writeIndex(index);

      const range = ranges[chunkIndex]!;
      const chunk = buf.toString('utf8', range.start, range.end);

      return {
        ...pickWidgetMetadataBase(record, { byteLength: buf.byteLength }),
        chunkIndex,
        totalChunks: ranges.length,
        chunk,
        hasMore: chunkIndex < ranges.length - 1,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      };
    });
  }

  async listWidgets(): Promise<WidgetSummary[]> {
    return this.enqueue(async () => {
      const index = await this.readIndex();
      return index.widgets.map(toWidgetSummary);
    });
  }

  async saveState(widgetId: string, state: unknown): Promise<SaveStateResult> {
    return this.enqueue(async () => {
      const safeId = assertValidWidgetId(widgetId);
      const { serialized, byteLength } = serializeWidgetState(state, 'Widget State');

      const nowIso = new Date().toISOString();
      const index = await this.readIndex();
      const record = this.promoteRecord(index, safeId, nowIso);
      if (!record) {
        throw new Error(`未找到 Widget：${safeId}（无法保存状态）。`);
      }

      const stateFileName = `${safeId}.state.json`;
      await atomicWriteFile(path.join(this.widgetsDir, stateFileName), serialized);
      record.stateFileName = stateFileName;
      record.stateByteLength = byteLength;
      record.updatedAt = nowIso;
      if (state !== null && state !== undefined) {
        record.hasInitialState = true;
      }

      await this.evictIfNeeded(index);
      await this.writeIndex(index);
      return {
        widgetId: safeId,
        stateByteLength: byteLength,
        updatedAt: nowIso,
      };
    });
  }

  async loadState(widgetId: string): Promise<LoadStateResult> {
    return this.enqueue(async () => {
      const safeId = assertValidWidgetId(widgetId);
      const index = await this.readIndex();
      const record = this.promoteRecord(index, safeId, new Date().toISOString());
      if (!record) {
        throw new Error(`未找到 Widget：${safeId}`);
      }

      await this.writeIndex(index);

      const statePath = path.join(this.widgetsDir, record.stateFileName ?? `${safeId}.state.json`);
      try {
        const buf = await fs.readFile(statePath);
        const state = JSON.parse(buf.toString('utf8')) as unknown;
        return {
          widgetId: safeId,
          found: true,
          state,
          stateByteLength: buf.byteLength,
        };
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') {
          return {
            widgetId: safeId,
            found: false,
            state: null,
            stateByteLength: 0,
          };
        }
        throw err;
      }
    });
  }
}
