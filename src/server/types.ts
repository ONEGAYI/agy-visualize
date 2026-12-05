export type WidgetSurface = 'inline' | 'canvas';

export const MAX_WIDGET_FILE_BYTES = 5 * 1024 * 1024;
export const DEFAULT_CHUNK_BYTES = 512 * 1024;
export const DEFAULT_MAX_WIDGET_COUNT = 100;
export const DEFAULT_MAX_TOTAL_BYTES = 50 * 1024 * 1024;
export const MAX_WIDGET_STATE_BYTES = 256 * 1024;
export const INLINE_MIN_HEIGHT = 150;
export const INLINE_MAX_HEIGHT = 800;

export const ALLOWED_WIDGET_EXTENSIONS = new Set(['.html', '.htm', '.svg']);

export interface WidgetMetadataBase {
  widgetId: string;
  title: string;
  surface: WidgetSurface;
  description?: string;
  maxHeight?: number;
  hasInitialState: boolean;
  byteLength: number;
}

export interface WidgetRecord extends WidgetMetadataBase {
  stateByteLength: number;
  createdAt: string;
  updatedAt: string;
  lastAccessedAt: string;
  sourceFileName: string;
  stateFileName?: string;
}

export interface WidgetHandle extends WidgetMetadataBase {
  truncated: boolean;
  isDefaultView?: boolean;
}

export interface WidgetSummary extends WidgetMetadataBase {
  createdAt: string;
  updatedAt: string;
  lastAccessedAt: string;
}

export interface WidgetChunk extends WidgetMetadataBase {
  chunkIndex: number;
  totalChunks: number;
  chunk: string;
  hasMore: boolean;
  createdAt: string;
  updatedAt: string;
}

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

export interface WidgetIndexFile {
  version: 1;
  widgets: WidgetRecord[];
}

export interface SafeWidgetFileResult {
  content: string;
  realPath: string;
  byteLength: number;
}
