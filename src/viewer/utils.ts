/**
 * 从 MCP 工具响应的 content 数组中提取并拼接纯文本消息。
 */
export function extractTextFromContent(content: unknown): string | null {
  if (!Array.isArray(content)) return null;
  const texts: string[] = [];
  for (const item of content) {
    if (
      item &&
      typeof item === 'object' &&
      (item as { type?: unknown }).type === 'text' &&
      typeof (item as { text?: unknown }).text === 'string'
    ) {
      texts.push((item as { text: string }).text);
    }
  }
  return texts.length > 0 ? texts.join('\n') : null;
}

/**
 * 剥离独立 SVG 或 XML 文档头部的 `<?xml ...?>` 声明。
 */
export function stripLeadingXmlProlog(source: string): string {
  return source.replace(/^\s*<\?xml\b[^>]*\?>\s*/i, '');
}
