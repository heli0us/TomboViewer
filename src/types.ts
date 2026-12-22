export interface PageItem {
  id: string;
  sourceId: number;
  sourcePageIndex: number;
  sourceFileName: string;
  rotation: number; // 0 | 90 | 180 | 270
  width: number;
  height: number;
  colorType: string;
  compression: string;
  bitsPerSample: number;
  samplesPerPixel: number;
  xDpi: number | null;
  yDpi: number | null;
}

export interface SiblingFile {
  path: string;
  name: string;
  size: number | null;
}

export interface SiblingFilesResult {
  files: SiblingFile[];
  truncated: boolean;
  totalFound: number;
}

export interface DocumentSnapshot {
  filePath: string | null;
  fileName: string | null;
  fileSize: number | null;
  pages: PageItem[];
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  openElapsedMs: number;
  siblingFiles: SiblingFile[];
}

export interface CacheStats {
  fullCachedPages: number;
  thumbCachedPages: number;
  fullCacheBytes: number;
}

export type ExportCompression = "deflate" | "lzw" | "packbits" | "uncompressed";

export interface SplitResult {
  outputFiles: string[];
  totalPagesWritten: number;
  elapsedMs: number;
}

export interface SaveResult {
  path: string;
  fileSize: number;
  pageCount: number;
  elapsedMs: number;
  snapshot: DocumentSnapshot;
}

export interface PrinterInfo {
  name: string;
  isDefault: boolean;
  status: string;
}

export type PrintDuplex = "none" | "long_edge" | "short_edge";
export type PrintAlignment = "center" | "top_left";

export interface DirectPrintRequest {
  printerName: string;
  pageIds: string[];
  paperSize: "A4" | "A3" | "B5" | "Letter";
  orientation: "auto" | "portrait" | "landscape";
  margin: "normal" | "narrow" | "none";
  alignment: PrintAlignment;
  copies: number;
  duplex: PrintDuplex;
  jobTitle?: string;
}

export interface DirectPrintResult {
  printerName: string;
  pagesSent: number;
  copies: number;
}

export type ViewMode = "single" | "spread" | "grid";
export type ZoomMode = "fit" | "width" | "custom";
export type ReadingDirection = "ltr" | "rtl";
export type ThemeMode = "system" | "light" | "dark";
export type DefaultZoomSetting = "fit" | "width" | "100";

export interface AppSettings {
  themeMode: ThemeMode;
  defaultZoom: DefaultZoomSetting;
  readingDirection: ReadingDirection;
  coverSingle: boolean;
  defaultCompression: ExportCompression;
  autoCheckUpdate: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  themeMode: "system",
  defaultZoom: "fit",
  readingDirection: "ltr",
  coverSingle: true,
  defaultCompression: "uncompressed",
  autoCheckUpdate: true,
};

export interface ToastMessage {
  id: string;
  kind: "info" | "success" | "error";
  text: string;
}

/** 回転を考慮した表示上の幅・高さ */
export function getDisplayDimensions(page: PageItem): { width: number; height: number } {
  const swapped = page.rotation % 180 === 90;
  return swapped
    ? { width: page.height, height: page.width }
    : { width: page.width, height: page.height };
}

/** バイト数を人間が読みやすい形式へ */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || bytes < 0) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
