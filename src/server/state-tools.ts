import fs from 'node:fs/promises';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { assertValidWidgetId, type WidgetStore } from './storage.js';
import { MAX_WIDGET_STATE_BYTES } from './types.js';

export interface SaveStateResult {
  widgetId: string;
  stateByteLength: number;
  updatedAt: string;
}

export interface LoadStateResult {
  widgetId: string;
  found: boolean;
  state: unknown | null;
  stateByteLength: number;
}

function errorToolResult(message: string) {
  return {
    isError: true as const,
    content: [
      {
        type: 'text' as const,
        text: message,
      },
    ],
  };
}

/**
 * 校验并测量待持久化状态的 JSON 字节数（与 WidgetStore.saveState 序列化格式保持一致）。
 */
export function measureWidgetStateBytes(state: unknown): number {
  if (state === undefined) {
    throw new Error('参数错误：state 不能为空（undefined）。');
  }
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(state, null, 2);
  } catch (err) {
    throw new Error(
      `参数错误：state 无法序列化为 JSON（${err instanceof Error ? err.message : String(err)}）。`,
    );
  }
  if (serialized === undefined) {
    throw new Error('参数错误：state 必须为合法 JSON 可序列化值。');
  }
  const bytes = Buffer.byteLength(`${serialized}\n`, 'utf8');
  if (bytes > MAX_WIDGET_STATE_BYTES) {
    throw new Error(
      `Widget State 体积超出 256 KiB 上限（当前 ${bytes} bytes，上限 ${MAX_WIDGET_STATE_BYTES} bytes）。`,
    );
  }
  return bytes;
}

/**
 * 注册仅对 Viewer 可见（visibility: ["app"]）的 Widget State 持久化私有工具：
 * - app_save_state：校验 ≤ 256 KiB 并原子写入 `${PLUGIN_DATA}/widgets/<widgetId>.state.json`
 * - app_load_state：按 widgetId 读取已持久化状态与字节长度
 */
export function registerStateTools(server: McpServer, store: WidgetStore): void {
  registerAppTool(
    server,
    'app_save_state',
    {
      title: '保存 Widget 持久化状态',
      description:
        '仅限 Viewer 内部调用：校验 JSON 序列化体积 ≤ 256 KiB 后原子持久化 Widget State。',
      inputSchema: {
        widgetId: z.string().min(1).describe('目标 Widget ID'),
        state: z.unknown().describe('待持久化的 JSON 可序列化状态数据（≤ 256 KiB）'),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ widgetId, state }) => {
      try {
        const safeId = assertValidWidgetId(widgetId);
        measureWidgetStateBytes(state);

        const stateByteLength = await store.saveState(safeId, state);
        const widgets = await store.listWidgets();
        const updatedRecord = widgets.find((w) => w.widgetId === safeId);
        const updatedAt = updatedRecord?.updatedAt ?? new Date().toISOString();

        const payload: SaveStateResult = {
          widgetId: safeId,
          stateByteLength,
          updatedAt,
        };

        return {
          content: [
            {
              type: 'text',
              text: `已保存 Widget 状态（widgetId=${safeId}，${stateByteLength} bytes）。`,
            },
          ],
          structuredContent: payload as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );

  registerAppTool(
    server,
    'app_load_state',
    {
      title: '读取 Widget 持久化状态',
      description: '仅限 Viewer 内部调用：按 widgetId 读取已持久化的 Widget State。',
      inputSchema: {
        widgetId: z.string().min(1).describe('目标 Widget ID'),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
      annotations: {
        readOnlyHint: true,
        openWorldHint: false,
      },
    },
    async ({ widgetId }) => {
      try {
        const safeId = assertValidWidgetId(widgetId);
        const state = await store.loadState(safeId);

        let found = false;
        let stateByteLength = 0;
        const statePath = store.getStatePath(safeId);
        try {
          const stat = await fs.stat(statePath);
          if (stat.isFile()) {
            found = true;
            stateByteLength = stat.size;
          }
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code;
          if (code !== 'ENOENT') {
            throw err;
          }
        }

        const payload: LoadStateResult = {
          widgetId: safeId,
          found,
          state: found ? state : null,
          stateByteLength,
        };

        return {
          content: [
            {
              type: 'text',
              text: found
                ? `已读取 Widget 状态（widgetId=${safeId}，${stateByteLength} bytes）。`
                : `Widget 尚无已保存状态（widgetId=${safeId}）。`,
            },
          ],
          structuredContent: payload as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );
}
