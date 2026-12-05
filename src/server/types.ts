export type WidgetSurface = 'inline' | 'canvas';

export const MAX_WIDGET_FILE_BYTES = 5 * 1024 * 1024;
export const DEFAULT_CHUNK_BYTES = 512 * 1024;
export const DEFAULT_MAX_WIDGET_COUNT = 100;
export const DEFAULT_MAX_TOTAL_BYTES = 50 * 1024 * 1024;
export const MAX_WIDGET_STATE_BYTES = 256 * 1024;
export const INLINE_MIN_HEIGHT = 150;
export const INLINE_MAX_HEIGHT = 800;

export const ALLOWED_WIDGET_EXTENSIONS = new Set(['.html', '.htm', '.svg']);

export interface WidgetRecord {
  widgetId: string;
  title: string;
  surface: WidgetSurface;
  description?: string;
  maxHeight?: number;
  hasInitialState: boolean;
  byteLength: number;
  stateByteLength: number;
  createdAt: string;
  updatedAt: string;
  lastAccessedAt: string;
  sourceFileName: string;
  stateFileName?: string;
}

export interface WidgetHandle {
  widgetId: string;
  title: string;
  surface: WidgetSurface;
  byteLength: number;
  truncated: boolean;
  description?: string;
  maxHeight?: number;
  hasInitialState: boolean;
  isDefaultView?: boolean;
}

export interface WidgetSummary {
  widgetId: string;
  title: string;
  surface: WidgetSurface;
  description?: string;
  maxHeight?: number;
  hasInitialState: boolean;
  byteLength: number;
  createdAt: string;
  updatedAt: string;
  lastAccessedAt: string;
}

export interface WidgetChunk {
  widgetId: string;
  title: string;
  surface: WidgetSurface;
  description?: string;
  maxHeight?: number;
  hasInitialState: boolean;
  byteLength: number;
  chunkIndex: number;
  totalChunks: number;
  chunk: string;
  hasMore: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WidgetIndexFile {
  version: 1;
  widgets: WidgetRecord[];
}

export interface SafeWidgetFileResult {
  content: string;
  realPath: string;
  byteLength: number;
}
