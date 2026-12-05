import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { WidgetStore } from './storage.js';
import { errorToolResult } from './tool-result.js';
import type { LoadStateResult, SaveStateResult } from './types.js';

export type { LoadStateResult, SaveStateResult };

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
        const saveResult = await store.saveState(widgetId, state);
        return {
          content: [
            {
              type: 'text',
              text: `已保存 Widget 状态（widgetId=${saveResult.widgetId}，${saveResult.stateByteLength} bytes）。`,
            },
          ],
          structuredContent: saveResult as unknown as Record<string, unknown>,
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
        const loadResult = await store.loadState(widgetId);
        return {
          content: [
            {
              type: 'text',
              text: loadResult.found
                ? `已读取 Widget 状态（widgetId=${loadResult.widgetId}，${loadResult.stateByteLength} bytes）。`
                : `Widget 尚无已保存状态（widgetId=${loadResult.widgetId}）。`,
            },
          ],
          structuredContent: loadResult as unknown as Record<string, unknown>,
        };
      } catch (err) {
        return errorToolResult(err instanceof Error ? err.message : String(err));
      }
    },
  );
}
