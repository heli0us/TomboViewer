import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  CacheStats,
  DirectPrintRequest,
  DirectPrintResult,
  DocumentSnapshot,
  ExportCompression,
  PrinterInfo,
  SaveResult,
  SiblingFilesResult,
  SplitResult,
} from "./types";

export const IS_WINDOWS =
  typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);

export const IS_MACOS =
  typeof navigator !== "undefined" && /Macintosh|Mac OS X/i.test(navigator.userAgent);

/** Tauri非同期カスタムプロトコルURL（Base64変換ゼロの超高速バイナリ配信） */
export function getPageImageUrl(
  sourceId: number,
  pageIndex: number,
  rotation = 0
): string {
  const normRot = ((rotation % 360) + 360) % 360;
  const query = normRot !== 0 ? `?rot=${normRot}` : "";
  if (IS_WINDOWS) {
    return `http://tiffimg.localhost/page/${sourceId}/${pageIndex}${query}`;
  }
  return `tiffimg://localhost/page/${sourceId}/${pageIndex}${query}`;
}

export function getThumbImageUrl(
  sourceId: number,
  pageIndex: number,
  size = 360
): string {
  if (IS_WINDOWS) {
    return `http://tiffimg.localhost/thumb/${sourceId}/${pageIndex}?size=${size}`;
  }
  return `tiffimg://localhost/thumb/${sourceId}/${pageIndex}?size=${size}`;
}

/** ネイティブファイル選択ダイアログ（単一/複数TIFF） */
export async function pickOpenTiffFiles(multiple = true): Promise<string[]> {
  const res = await open({
    multiple,
    filters: [
      {
        name: "TIFF 画像",
        extensions: ["tif", "tiff", "TIF", "TIFF"],
      },
    ],
  });
  if (!res) return [];
  return Array.isArray(res) ? res : [res];
}

/** ネイティブ保存ダイアログ */
export async function pickSaveTiffPath(defaultPath?: string): Promise<string | null> {
  const res = await save({
    defaultPath,
    filters: [
      {
        name: "マルチページ TIFF",
        extensions: ["tif", "tiff"],
      },
    ],
  });
  return res ?? null;
}

/** 出力先フォルダ選択ダイアログ */
export async function pickOutputDirectory(defaultPath?: string): Promise<string | null> {
  const res = await open({
    directory: true,
    multiple: false,
    defaultPath,
  });
  if (!res) return null;
  return Array.isArray(res) ? res[0] ?? null : res;
}

export const api = {
  openFiles: (paths: string[]) => invoke<DocumentSnapshot>("open_files", { paths }),
  closeDocument: () => invoke<DocumentSnapshot>("close_document"),
  getDocument: () => invoke<DocumentSnapshot>("get_document"),
  mergeFiles: (paths: string[], insertIndex?: number | null) =>
    invoke<DocumentSnapshot>("merge_files", {
      paths,
      insertIndex: insertIndex ?? null,
    }),
  movePages: (pageIds: string[], targetIndex: number) =>
    invoke<DocumentSnapshot>("move_pages", { pageIds, targetIndex }),
  deletePages: (pageIds: string[]) =>
    invoke<DocumentSnapshot>("delete_pages", { pageIds }),
  duplicatePages: (pageIds: string[]) =>
    invoke<DocumentSnapshot>("duplicate_pages", { pageIds }),
  rotatePages: (pageIds: string[], deltaDeg: number) =>
    invoke<DocumentSnapshot>("rotate_pages", { pageIds, deltaDeg }),
  reversePages: () => invoke<DocumentSnapshot>("reverse_pages"),
  undoEdit: () => invoke<DocumentSnapshot>("undo_edit"),
  redoEdit: () => invoke<DocumentSnapshot>("redo_edit"),
  prefetchAround: (centerIndex: number, radius = 4) =>
    invoke<void>("prefetch_around", { centerIndex, radius }),
  getCacheStats: () => invoke<CacheStats>("get_cache_stats"),
  saveDocument: (
    destPath?: string | null,
    compression: ExportCompression = "uncompressed"
  ) =>
    invoke<SaveResult>("save_document", {
      destPath: destPath ?? null,
      compression,
    }),
  exportSelectedPages: (
    pageIds: string[],
    destPath: string,
    compression: ExportCompression = "uncompressed"
  ) =>
    invoke<SplitResult>("export_selected_pages", {
      pageIds,
      destPath,
      compression,
    }),
  splitAtIndex: (
    splitIndex: number,
    outputDir: string,
    baseName: string,
    compression: ExportCompression = "uncompressed"
  ) =>
    invoke<SplitResult>("split_at_index", {
      splitIndex,
      outputDir,
      baseName,
      compression,
    }),
  splitEveryN: (
    pagesPerFile: number,
    outputDir: string,
    baseName: string,
    compression: ExportCompression = "uncompressed"
  ) =>
    invoke<SplitResult>("split_every_n", {
      pagesPerFile,
      outputDir,
      baseName,
      compression,
    }),
  createAndOpenSample: (pageCount = 20) =>
    invoke<DocumentSnapshot>("create_and_open_sample", { pageCount }),
  printWebview: () => invoke<void>("print_webview"),
  listPrinters: () => invoke<PrinterInfo[]>("list_printers"),
  printDirect: (request: DirectPrintRequest) =>
    invoke<DirectPrintResult>("print_direct", { request }),
  listSiblingFiles: (filePath: string) =>
    invoke<SiblingFilesResult>("list_sibling_files", { filePath }),
  setWindowTheme: (theme: "system" | "light" | "dark") =>
    invoke<void>("set_window_theme", { theme }),
  takePendingOpenFiles: () => invoke<string[]>("take_pending_open_files"),
};
