/**
 * 构造统一格式的 MCP 工具错误响应。
 */
export function errorToolResult(message: string) {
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
