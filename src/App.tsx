import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { check, type Update } from "@tauri-apps/plugin-updater";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUpToLine,
  BookOpen,
  Copy,
  FilePlus2,
  FolderOpen,
  LayoutGrid,
  Loader2,
  Maximize2,
  Printer,
  RotateCcw,
  RotateCw,
  Scissors,
  Square,
  Trash2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  api,
  pickOpenTiffFiles,
  pickOutputDirectory,
  pickSaveTiffPath,
} from "./api";
import {
  ContextMenu,
  type ContextMenuItem,
  type ContextMenuState,
} from "./components/ContextMenu";
import { EmptyState } from "./components/EmptyState";
import { GridEditor } from "./components/GridEditor";
import { InspectorPanel } from "./components/InspectorPanel";
import { SaveModal, SplitModal } from "./components/Modals";
import {
  PrintModal,
  PrintSheet,
  type PreparedPrintJob,
} from "./components/PrintModal";
import { SettingsModal, type SettingsTab } from "./components/SettingsModal";
import { SingleViewer } from "./components/SingleViewer";
import { SpreadViewer } from "./components/SpreadViewer";
import { StatusBar } from "./components/StatusBar";
import { ThumbnailSidebar } from "./components/ThumbnailSidebar";
import { Toolbar } from "./components/Toolbar";
import { UpdateModal } from "./components/UpdateModal";
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type DocumentSnapshot,
  type ExportCompression,
  type SiblingFile,
  type ToastMessage,
  type ViewMode,
  type ZoomMode,
} from "./types";

const SETTINGS_STORAGE_KEY = "tomboviewer-settings-v1";

function loadInitialSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      return { ...DEFAULT_APP_SETTINGS, ...JSON.parse(raw) };
    }
    const legacyTheme = localStorage.getItem("tomboviewer-theme");
    if (legacyTheme === "light" || legacyTheme === "dark" || legacyTheme === "system") {
      return { ...DEFAULT_APP_SETTINGS, themeMode: legacyTheme };
    }
  } catch {
    // ignore
  }
  return DEFAULT_APP_SETTINGS;
}

export default function App() {
  const [doc, setDoc] = useState<DocumentSnapshot | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [lastClickedIndex, setLastClickedIndex] = useState<number | null>(null);

  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);

  const [viewMode, setViewMode] = useState<ViewMode>("single");
  const [zoomMode, setZoomMode] = useState<ZoomMode>(
    settings.defaultZoom === "100" ? "custom" : settings.defaultZoom
  );
  const [zoomScale, setZoomScale] = useState(1.0);

  const [showSidebar, setShowSidebar] = useState(true);
  const [showInspector, setShowInspector] = useState(false);

  const [showSplitModal, setShowSplitModal] = useState(false);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [activePrintJob, setActivePrintJob] = useState<PreparedPrintJob | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const [appVersion, setAppVersion] = useState("1.3.0");
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [updateCheckError, setUpdateCheckError] = useState<string | null>(null);

  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [showBusyOverlay, setShowBusyOverlay] = useState(false);
  const isBusy = busyMessage !== null;
  const [isDraggingExternal, setIsDraggingExternal] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // 100ms未満で一瞬で終わるローカル処理ではチラつかせず、時間がかかる読み込み/保存でローディング表示を出す
  useEffect(() => {
    if (!busyMessage) {
      setShowBusyOverlay(false);
      return;
    }
    const timer = window.setTimeout(() => setShowBusyOverlay(true), 100);
    return () => window.clearTimeout(timer);
  }, [busyMessage]);

  const docRef = useRef(doc);
  docRef.current = doc;

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
        localStorage.setItem("tomboviewer-theme", next.themeMode);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const applyDefaultZoom = useCallback(() => {
    if (settings.defaultZoom === "100") {
      setZoomMode("custom");
      setZoomScale(1.0);
    } else {
      setZoomMode(settings.defaultZoom);
    }
  }, [settings.defaultZoom]);

  const pushToast = useCallback((kind: ToastMessage["kind"], text: string) => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  // ライト / ダーク / システム連動テーマ適用＋OS変更リアルタイム追従＋ネイティブウィンドウ同期
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const mode = settings.themeMode;
    const apply = () => {
      const resolved =
        mode === "system" ? (media.matches ? "dark" : "light") : mode;
      document.documentElement.dataset.theme = resolved;
      document.documentElement.classList.toggle("dark", resolved === "dark");
    };
    apply();
    api.setWindowTheme(mode).catch(() => {});

    const onChange = () => {
      if (mode === "system") apply();
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [settings.themeMode]);

  // アプリバージョン取得とアップデートチェック（起動時サイレント確認＋手動確認）
  const runUpdateCheck = useCallback(
    async (silent: boolean) => {
      setIsCheckingUpdate(true);
      setUpdateCheckError(null);
      try {
        const update = await check();
        if (update) {
          setAvailableUpdate(update);
          if (silent) {
            pushToast(
              "info",
              `TomboViewer v${update.version} が利用可能です（右上の更新ボタンから適用できます）`
            );
          }
        } else {
          setAvailableUpdate(null);
        }
      } catch (err) {
        if (!silent) {
          setUpdateCheckError(String(err));
        }
      } finally {
        setIsCheckingUpdate(false);
      }
    },
    [pushToast]
  );

  useEffect(() => {
    getVersion()
      .then((v) => setAppVersion(v))
      .catch(() => {});
    if (!settings.autoCheckUpdate) return;
    const timer = window.setTimeout(() => {
      runUpdateCheck(true);
    }, 3000);
    return () => window.clearTimeout(timer);
    // 起動時のみ自動チェックを実行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleOpenUpdateCheck = useCallback(() => {
    setShowUpdateModal(true);
    if (!availableUpdate) {
      runUpdateCheck(false);
    }
  }, [availableUpdate, runUpdateCheck]);

  // アプリ全体のブラウザ標準右クリックメニューを抑止（入力欄のみ許可）
  useEffect(() => {
    const onGlobalContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener("contextmenu", onGlobalContextMenu);
    return () => window.removeEventListener("contextmenu", onGlobalContextMenu);
  }, []);

  // ドキュメント更新時の選択・インデックス整合を保つヘルパー
  const applySnapshot = useCallback(
    (snap: DocumentSnapshot, keepIndex?: number, preserveSelection = false) => {
      setDoc(snap);
      if (snap.pages.length === 0) {
        setCurrentIndex(0);
        setSelectedIds(new Set());
        return;
      }
      const nextIdx = Math.max(
        0,
        Math.min(snap.pages.length - 1, keepIndex ?? currentIndex)
      );
      setCurrentIndex(nextIdx);
      if (preserveSelection) {
        const validIds = new Set(snap.pages.map((p) => p.id));
        setSelectedIds((prev) => {
          const next = new Set([...prev].filter((id) => validIds.has(id)));
          if (next.size === 0 && snap.pages[nextIdx]) {
            next.add(snap.pages[nextIdx].id);
          }
          return next;
        });
      } else {
        setSelectedIds(new Set([snap.pages[nextIdx].id]));
      }
    },
    [currentIndex]
  );

  // 現在ページが変わるたびに前後ページをバックグラウンド先読み
  useEffect(() => {
    if (!doc || doc.pages.length === 0) return;
    api.prefetchAround(currentIndex, 5).catch(() => {});
  }, [doc, currentIndex]);

  const applySnapshotRef = useRef(applySnapshot);
  applySnapshotRef.current = applySnapshot;
  const applyDefaultZoomRef = useRef(applyDefaultZoom);
  applyDefaultZoomRef.current = applyDefaultZoom;

  // OS関連付けダブルクリック / ショートカットへのD&D / Dock D&D で渡されたファイルを受信して開く
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    const openIncomingPaths = async (paths: string[]) => {
      if (!paths || paths.length === 0 || cancelled) return;
      setBusyMessage("ファイルを読み込み中...");
      try {
        const snap = await api.openFiles(paths);
        if (!cancelled) {
          applySnapshotRef.current(snap, 0);
          applyDefaultZoomRef.current();
        }
      } catch (err) {
        if (!cancelled) pushToast("error", String(err));
      } finally {
        if (!cancelled) setBusyMessage(null);
      }
    };

    (async () => {
      try {
        unlisten = await listen<string[]>("open-files-requested", (event) => {
          openIncomingPaths(event.payload);
        });
        // リスナー登録完了後に、起動時点で保留されていたファイルパスを取り出して開く
        const pending = await api.takePendingOpenFiles();
        if (pending.length > 0) {
          await openIncomingPaths(pending);
        }
      } catch {
        // ブラウザ単体プレビュー時などはスキップ
      }
    })();

    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, [pushToast]);

  // Tauri ネイティブファイルドラッグ＆ドロップ（フルパス取得して即オープン/結合）
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const webview = getCurrentWebview();
        unlisten = await webview.onDragDropEvent(async (event) => {
          const payload = event.payload;
          if (payload.type === "enter" || payload.type === "over") {
            setIsDraggingExternal(true);
          } else if (payload.type === "leave") {
            setIsDraggingExternal(false);
          } else if (payload.type === "drop") {
            setIsDraggingExternal(false);
            const tiffPaths = payload.paths.filter((p) =>
              /\.(tiff?)$/i.test(p)
            );
            if (tiffPaths.length === 0) {
              pushToast("error", "TIFFファイル (.tif / .tiff) をドロップしてください");
              return;
            }
            setBusyMessage(
              docRef.current && docRef.current.pages.length > 0
                ? "ファイルを結合中..."
                : "ファイルを読み込み中..."
            );
            try {
              const current = docRef.current;
              if (current && current.pages.length > 0) {
                // 既に開いている場合は末尾に結合
                const snap = await api.mergeFiles(tiffPaths, null);
                applySnapshot(snap, current.pages.length);
                pushToast(
                  "success",
                  `${tiffPaths.length} 件のTIFFを末尾に結合しました（計 ${snap.pages.length} 頁）`
                );
              } else {
                const snap = await api.openFiles(tiffPaths);
                applySnapshot(snap, 0);
              }
            } catch (err) {
              pushToast("error", String(err));
            } finally {
              setBusyMessage(null);
            }
          }
        });
      } catch {
        // ブラウザ単体プレビュー時などはスキップ
      }
    })();
    return () => {
      if (unlisten) unlisten();
    };
  }, [applySnapshot, pushToast]);

  const pages = doc?.pages ?? [];
  const currentPage = pages[currentIndex] ?? null;

  const orderedSelectedIds = useMemo(
    () => pages.filter((p) => selectedIds.has(p.id)).map((p) => p.id),
    [pages, selectedIds]
  );

  // ファイル操作
  const handleOpenFiles = useCallback(async () => {
    try {
      const paths = await pickOpenTiffFiles(true);
      if (paths.length === 0) return;
      setBusyMessage("ファイルを読み込み中...");
      const snap = await api.openFiles(paths);
      applySnapshot(snap, 0);
      applyDefaultZoom();
    } catch (err) {
      pushToast("error", String(err));
    } finally {
      setBusyMessage(null);
    }
  }, [applySnapshot, applyDefaultZoom, pushToast]);

  const handleOpenSinglePath = useCallback(
    async (path: string) => {
      try {
        setBusyMessage("ファイルを読み込み中...");
        const snap = await api.openFiles([path]);
        applySnapshot(snap, 0);
        applyDefaultZoom();
      } catch (err) {
        pushToast("error", String(err));
      } finally {
        setBusyMessage(null);
      }
    },
    [applySnapshot, applyDefaultZoom, pushToast]
  );

  const handleMergeFiles = useCallback(
    async (insertIndex?: number) => {
      try {
        const paths = await pickOpenTiffFiles(true);
        if (paths.length === 0) return;
        setBusyMessage("ファイルを結合中...");
        const beforeCount = docRef.current?.pages.length ?? 0;
        const snap = await api.mergeFiles(paths, insertIndex ?? null);
        const added = snap.pages.length - beforeCount;
        applySnapshot(snap, insertIndex ?? beforeCount);
        pushToast(
          "success",
          `${added} ページを結合しました（合計 ${snap.pages.length} ページ）`
        );
      } catch (err) {
        pushToast("error", String(err));
      } finally {
        setBusyMessage(null);
      }
    },
    [applySnapshot, pushToast]
  );

  // ページ選択（単一 / Cmd複数 / Shift範囲）
  const handleSelectPage = useCallback(
    (index: number, e?: React.MouseEvent) => {
      const target = pages[index];
      if (!target) return;

      if (e?.shiftKey && lastClickedIndex !== null) {
        const start = Math.min(lastClickedIndex, index);
        const end = Math.max(lastClickedIndex, index);
        const next = new Set(e.metaKey || e.ctrlKey ? selectedIds : []);
        for (let i = start; i <= end; i++) {
          if (pages[i]) next.add(pages[i].id);
        }
        setSelectedIds(next);
        setCurrentIndex(index);
      } else if (e?.metaKey || e?.ctrlKey) {
        const next = new Set(selectedIds);
        if (next.has(target.id) && next.size > 1) {
          next.delete(target.id);
        } else {
          next.add(target.id);
        }
        setSelectedIds(next);
        setCurrentIndex(index);
        setLastClickedIndex(index);
      } else {
        setSelectedIds(new Set([target.id]));
        setCurrentIndex(index);
        setLastClickedIndex(index);
      }
    },
    [pages, lastClickedIndex, selectedIds]
  );

  const handleSelectPreset = useCallback(
    (mode: "all" | "none" | "odd" | "even" | "invert") => {
      if (pages.length === 0) return;
      if (mode === "all") {
        setSelectedIds(new Set(pages.map((p) => p.id)));
      } else if (mode === "none") {
        setSelectedIds(new Set());
      } else if (mode === "odd") {
        setSelectedIds(new Set(pages.filter((_, i) => i % 2 === 0).map((p) => p.id)));
      } else if (mode === "even") {
        setSelectedIds(new Set(pages.filter((_, i) => i % 2 === 1).map((p) => p.id)));
      } else if (mode === "invert") {
        setSelectedIds(
          new Set(pages.filter((p) => !selectedIds.has(p.id)).map((p) => p.id))
        );
      }
    },
    [pages, selectedIds]
  );

  // ページ移動・編集コマンド
  const goToIndex = useCallback(
    (idx: number) => {
      if (pages.length === 0) return;
      const clamped = Math.max(0, Math.min(pages.length - 1, idx));
      setCurrentIndex(clamped);
      setSelectedIds(new Set([pages[clamped].id]));
      setLastClickedIndex(clamped);
    },
    [pages]
  );

  const handlePrevPage = useCallback(() => {
    const step = viewMode === "spread" ? 2 : 1;
    goToIndex(currentIndex - step);
  }, [viewMode, currentIndex, goToIndex]);

  const handleNextPage = useCallback(() => {
    const step = viewMode === "spread" ? 2 : 1;
    goToIndex(currentIndex + step);
  }, [viewMode, currentIndex, goToIndex]);

  const handleMovePages = useCallback(
    async (pageIds: string[], targetIndex: number) => {
      try {
        const snap = await api.movePages(pageIds, targetIndex);
        const firstMovedIdx = snap.pages.findIndex((p) => p.id === pageIds[0]);
        applySnapshot(snap, firstMovedIdx >= 0 ? firstMovedIdx : currentIndex, true);
      } catch (err) {
        pushToast("error", String(err));
      }
    },
    [applySnapshot, currentIndex, pushToast]
  );

  /** 選択中ページ群を1つ前 / 1つ後ろ / 先頭 / 末尾へ移動 */
  const handleShiftSelected = useCallback(
    async (direction: -1 | 1 | "start" | "end") => {
      if (orderedSelectedIds.length === 0 || pages.length < 2) return;
      const indices = orderedSelectedIds
        .map((id) => pages.findIndex((p) => p.id === id))
        .filter((i) => i >= 0);
      if (indices.length === 0) return;

      let targetIndex: number;
      if (direction === "start") {
        targetIndex = 0;
      } else if (direction === "end") {
        targetIndex = pages.length;
      } else if (direction === -1) {
        const minIdx = Math.min(...indices);
        if (minIdx === 0) return;
        targetIndex = minIdx - 1;
      } else {
        const maxIdx = Math.max(...indices);
        if (maxIdx >= pages.length - 1) return;
        targetIndex = maxIdx + 2;
      }
      await handleMovePages(orderedSelectedIds, targetIndex);
    },
    [orderedSelectedIds, pages, handleMovePages]
  );

  const handleRotate = useCallback(
    async (pageIds: string[], delta: number) => {
      if (pageIds.length === 0) return;
      try {
        const snap = await api.rotatePages(pageIds, delta);
        applySnapshot(snap, currentIndex, true);
      } catch (err) {
        pushToast("error", String(err));
      }
    },
    [applySnapshot, currentIndex, pushToast]
  );

  const handleDuplicateSelected = useCallback(async () => {
    if (orderedSelectedIds.length === 0) return;
    try {
      const snap = await api.duplicatePages(orderedSelectedIds);
      applySnapshot(snap, currentIndex + 1, false);
      pushToast("info", `${orderedSelectedIds.length} ページを複製しました`);
    } catch (err) {
      pushToast("error", String(err));
    }
  }, [orderedSelectedIds, applySnapshot, currentIndex, pushToast]);

  const handleDuplicateIds = useCallback(
    async (pageIds: string[]) => {
      if (pageIds.length === 0) return;
      try {
        const snap = await api.duplicatePages(pageIds);
        applySnapshot(snap, currentIndex + 1, false);
        pushToast("info", `${pageIds.length} ページを複製しました`);
      } catch (err) {
        pushToast("error", String(err));
      }
    },
    [applySnapshot, currentIndex, pushToast]
  );

  const handleDelete = useCallback(
    async (pageIds: string[]) => {
      if (pageIds.length === 0) return;
      try {
        const snap = await api.deletePages(pageIds);
        applySnapshot(snap, Math.min(currentIndex, Math.max(0, snap.pages.length - 1)));
        pushToast("info", `${pageIds.length} ページを削除しました（Cmd/Ctrl+Z で復元可）`);
      } catch (err) {
        pushToast("error", String(err));
      }
    },
    [applySnapshot, currentIndex, pushToast]
  );

  const handleReversePages = useCallback(async () => {
    try {
      const snap = await api.reversePages();
      applySnapshot(snap, 0);
      pushToast("info", "全ページの並び順を反転しました");
    } catch (err) {
      pushToast("error", String(err));
    }
  }, [applySnapshot, pushToast]);

  const handleUndo = useCallback(async () => {
    const snap = await api.undoEdit();
    applySnapshot(snap, currentIndex);
  }, [applySnapshot, currentIndex]);

  const handleRedo = useCallback(async () => {
    const snap = await api.redoEdit();
    applySnapshot(snap, currentIndex);
  }, [applySnapshot, currentIndex]);

  // 保存・分割・抽出
  const handleSaveOverwrite = useCallback(
    async (compression?: ExportCompression) => {
      const comp = compression ?? settings.defaultCompression;
      if (!doc?.filePath) {
        setShowSaveModal(true);
        return;
      }
      try {
        setBusyMessage("ファイルを保存中...");
        const res = await api.saveDocument(null, comp);
        applySnapshot(res.snapshot, currentIndex);
        pushToast("success", `保存しました（${res.pageCount} ページ）`);
      } catch (err) {
        pushToast("error", String(err));
      } finally {
        setBusyMessage(null);
      }
    },
    [doc, settings.defaultCompression, applySnapshot, currentIndex, pushToast]
  );

  const handleSaveAs = useCallback(
    async (compression?: ExportCompression) => {
      const comp = compression ?? settings.defaultCompression;
      const defaultPath = doc?.filePath ?? "document.tif";
      const dest = await pickSaveTiffPath(defaultPath);
      if (!dest) return;
      try {
        setBusyMessage("別名で保存中...");
        const res = await api.saveDocument(dest, comp);
        applySnapshot(res.snapshot, currentIndex);
        pushToast("success", `別名で保存しました（${res.pageCount} ページ）`);
      } catch (err) {
        pushToast("error", String(err));
      } finally {
        setBusyMessage(null);
      }
    },
    [doc, settings.defaultCompression, applySnapshot, currentIndex, pushToast]
  );

  const handleExtractIds = useCallback(
    async (pageIds: string[], compression?: ExportCompression) => {
      const comp = compression ?? settings.defaultCompression;
      if (pageIds.length === 0) return;
      const base = (doc?.fileName ?? "extracted").replace(/\.(tiff?|TIFF?)$/, "");
      const dest = await pickSaveTiffPath(`${base}_extracted.tif`);
      if (!dest) return;
      try {
        setBusyMessage("選択ページを抽出保存中...");
        const res = await api.exportSelectedPages(pageIds, dest, comp);
        pushToast("success", `${res.totalPagesWritten} ページを抽出保存しました`);
      } catch (err) {
        pushToast("error", String(err));
      } finally {
        setBusyMessage(null);
      }
    },
    [doc, settings.defaultCompression, pushToast]
  );

  const handleExtractSelected = useCallback(
    async (compression: ExportCompression = "deflate") => {
      await handleExtractIds(orderedSelectedIds, compression);
    },
    [orderedSelectedIds, handleExtractIds]
  );

  const handleMergeSpecificPaths = useCallback(
    async (paths: string[], insertIndex?: number | null) => {
      if (paths.length === 0) return;
      try {
        setBusyMessage("ファイルを結合中...");
        const beforeCount = docRef.current?.pages.length ?? 0;
        const snap = await api.mergeFiles(paths, insertIndex ?? null);
        const added = snap.pages.length - beforeCount;
        applySnapshot(snap, insertIndex ?? beforeCount);
        pushToast(
          "success",
          `${added} ページを結合しました（合計 ${snap.pages.length} ページ）`
        );
      } catch (err) {
        pushToast("error", String(err));
      } finally {
        setBusyMessage(null);
      }
    },
    [applySnapshot, pushToast]
  );

  // 右クリックメニュー: ページサムネイル・一覧・見開き用
  const handlePageContextMenu = useCallback(
    (e: React.MouseEvent, index: number) => {
      e.preventDefault();
      e.stopPropagation();
      const target = pages[index];
      if (!target) return;

      // 未選択ページを右クリックした場合はそのページを選択、既に選択済みなら複数選択を維持
      let targetIds: string[];
      if (selectedIds.has(target.id)) {
        targetIds = pages.filter((p) => selectedIds.has(p.id)).map((p) => p.id);
      } else {
        setSelectedIds(new Set([target.id]));
        setCurrentIndex(index);
        setLastClickedIndex(index);
        targetIds = [target.id];
      }

      const count = targetIds.length;
      const labelPrefix = count > 1 ? `選択中の ${count} ページ` : `P.${index + 1}`;
      const targetIndices = targetIds
        .map((id) => pages.findIndex((p) => p.id === id))
        .filter((i) => i >= 0);
      const minIdx = Math.min(...targetIndices);
      const maxIdx = Math.max(...targetIndices);

      const items: ContextMenuItem[] = [
        { type: "label", id: "lbl", text: labelPrefix },
      ];

      if (viewMode === "grid") {
        items.push({
          id: "open-single",
          label: "単頁モードで拡大表示",
          icon: <Maximize2 className="w-3.5 h-3.5" />,
          onSelect: () => {
            goToIndex(index);
            setViewMode("single");
          },
        });
        items.push({ type: "separator", id: "sep-view" });
      }

      items.push(
        {
          id: "rot-cw",
          label: "右へ 90° 回転",
          shortcut: "R",
          icon: <RotateCw className="w-3.5 h-3.5" />,
          onSelect: () => handleRotate(targetIds, 90),
        },
        {
          id: "rot-ccw",
          label: "左へ 90° 回転",
          shortcut: "L",
          icon: <RotateCcw className="w-3.5 h-3.5" />,
          onSelect: () => handleRotate(targetIds, -90),
        },
        {
          id: "rot-180",
          label: "180° 反転",
          icon: <RotateCw className="w-3.5 h-3.5" />,
          onSelect: () => handleRotate(targetIds, 180),
        },
        { type: "separator", id: "sep-move" },
        {
          id: "move-prev",
          label: "1つ前へ移動",
          shortcut: "Alt+←",
          icon: <ArrowLeft className="w-3.5 h-3.5" />,
          disabled: minIdx <= 0,
          onSelect: () => handleMovePages(targetIds, Math.max(0, minIdx - 1)),
        },
        {
          id: "move-next",
          label: "1つ後ろへ移動",
          shortcut: "Alt+→",
          icon: <ArrowRight className="w-3.5 h-3.5" />,
          disabled: maxIdx >= pages.length - 1,
          onSelect: () => handleMovePages(targetIds, Math.min(pages.length, maxIdx + 2)),
        },
        {
          id: "move-start",
          label: "先頭へ移動",
          shortcut: "Alt+Home",
          icon: <ArrowUpToLine className="w-3.5 h-3.5" />,
          disabled: minIdx <= 0,
          onSelect: () => handleMovePages(targetIds, 0),
        },
        {
          id: "move-end",
          label: "末尾へ移動",
          shortcut: "Alt+End",
          icon: <ArrowDownToLine className="w-3.5 h-3.5" />,
          disabled: maxIdx >= pages.length - 1,
          onSelect: () => handleMovePages(targetIds, pages.length),
        },
        { type: "separator", id: "sep-ops" },
        {
          id: "duplicate",
          label: count > 1 ? `${count} ページを複製` : "ページを複製",
          shortcut: "D",
          icon: <Copy className="w-3.5 h-3.5" />,
          onSelect: () => handleDuplicateIds(targetIds),
        },
        {
          id: "insert-after",
          label: `P.${index + 1} の後に別TIFFを挿入結合...`,
          icon: <FilePlus2 className="w-3.5 h-3.5 text-emerald-400" />,
          onSelect: () => handleMergeFiles(index + 1),
        },
        {
          id: "extract",
          label: count > 1 ? `選択 ${count} 頁を新規TIFFへ抽出...` : "この頁を新規TIFFへ抽出...",
          icon: <Scissors className="w-3.5 h-3.5 text-amber-400" />,
          onSelect: () => handleExtractIds(targetIds),
        },
        {
          id: "split-modal",
          label: "分割メニューを開く...",
          shortcut: "⇧⌘S",
          icon: <Scissors className="w-3.5 h-3.5" />,
          onSelect: () => {
            setCurrentIndex(index);
            setShowSplitModal(true);
          },
        },
        {
          id: "print",
          label: "印刷 / PDF保存...",
          shortcut: "⌘P",
          icon: <Printer className="w-3.5 h-3.5 text-sky-400" />,
          onSelect: () => setShowPrintModal(true),
        },
        { type: "separator", id: "sep-del" },
        {
          id: "delete",
          label: count > 1 ? `選択 ${count} ページを削除` : "このページを削除",
          shortcut: "Del",
          icon: <Trash2 className="w-3.5 h-3.5" />,
          danger: true,
          onSelect: () => handleDelete(targetIds),
        }
      );

      setContextMenu({ x: e.clientX, y: e.clientY, items });
    },
    [
      pages,
      selectedIds,
      viewMode,
      goToIndex,
      handleRotate,
      handleMovePages,
      handleDuplicateIds,
      handleMergeFiles,
      handleExtractIds,
      handleDelete,
    ]
  );

  // 右クリックメニュー: 単頁メインビューアー用
  const handleViewerContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!currentPage) return;

      const items: ContextMenuItem[] = [
        { type: "label", id: "v-lbl", text: `ビューアー (P.${currentIndex + 1} / ${pages.length})` },
        {
          id: "v-prev",
          label: "前のページ",
          shortcut: "←",
          icon: <ArrowLeft className="w-3.5 h-3.5" />,
          disabled: currentIndex <= 0,
          onSelect: handlePrevPage,
        },
        {
          id: "v-next",
          label: "次のページ",
          shortcut: "→",
          icon: <ArrowRight className="w-3.5 h-3.5" />,
          disabled: currentIndex >= pages.length - 1,
          onSelect: handleNextPage,
        },
        { type: "separator", id: "v-sep1" },
        {
          id: "v-fit",
          label: "画面全体にフィット",
          shortcut: "0",
          icon: <Maximize2 className="w-3.5 h-3.5" />,
          onSelect: () => setZoomMode("fit"),
        },
        {
          id: "v-width",
          label: "横幅に合わせる",
          shortcut: "W",
          icon: <Square className="w-3.5 h-3.5" />,
          onSelect: () => setZoomMode("width"),
        },
        {
          id: "v-zoom-in",
          label: "拡大",
          shortcut: "+",
          icon: <ZoomIn className="w-3.5 h-3.5" />,
          onSelect: () => {
            setZoomMode("custom");
            setZoomScale((s) => Math.min(8, s * 1.25));
          },
        },
        {
          id: "v-zoom-out",
          label: "縮小",
          shortcut: "-",
          icon: <ZoomOut className="w-3.5 h-3.5" />,
          onSelect: () => {
            setZoomMode("custom");
            setZoomScale((s) => Math.max(0.15, s / 1.25));
          },
        },
        { type: "separator", id: "v-sep2" },
        {
          id: "v-spread",
          label: "見開きモードへ切替",
          shortcut: "2",
          icon: <BookOpen className="w-3.5 h-3.5" />,
          onSelect: () => setViewMode("spread"),
        },
        {
          id: "v-grid",
          label: "一覧編集モードへ切替",
          shortcut: "3",
          icon: <LayoutGrid className="w-3.5 h-3.5" />,
          onSelect: () => setViewMode("grid"),
        },
        { type: "separator", id: "v-sep3" },
        {
          id: "v-rot-cw",
          label: "右へ 90° 回転",
          shortcut: "R",
          icon: <RotateCw className="w-3.5 h-3.5" />,
          onSelect: () => handleRotate([currentPage.id], 90),
        },
        {
          id: "v-rot-ccw",
          label: "左へ 90° 回転",
          shortcut: "L",
          icon: <RotateCcw className="w-3.5 h-3.5" />,
          onSelect: () => handleRotate([currentPage.id], -90),
        },
        {
          id: "v-print",
          label: "印刷 / PDF保存...",
          shortcut: "⌘P",
          icon: <Printer className="w-3.5 h-3.5 text-sky-400" />,
          onSelect: () => setShowPrintModal(true),
        },
        { type: "separator", id: "v-sep4" },
        {
          id: "v-del",
          label: "このページを削除",
          shortcut: "Del",
          icon: <Trash2 className="w-3.5 h-3.5" />,
          danger: true,
          onSelect: () => handleDelete([currentPage.id]),
        },
      ];

      setContextMenu({ x: e.clientX, y: e.clientY, items });
    },
    [
      currentPage,
      currentIndex,
      pages.length,
      handlePrevPage,
      handleNextPage,
      handleRotate,
      handleDelete,
    ]
  );

  // 右クリックメニュー: 同一フォルダ内TIFFファイル一覧用
  const handleSiblingContextMenu = useCallback(
    (e: React.MouseEvent, file: SiblingFile) => {
      e.preventDefault();
      e.stopPropagation();
      const items: ContextMenuItem[] = [
        { type: "label", id: "f-lbl", text: file.name },
        {
          id: "f-open",
          label: "このファイルを開く",
          icon: <FolderOpen className="w-3.5 h-3.5 text-sky-400" />,
          onSelect: () => handleOpenSinglePath(file.path),
        },
        {
          id: "f-merge-end",
          label: "現在のTIFFの末尾へ結合",
          icon: <FilePlus2 className="w-3.5 h-3.5 text-emerald-400" />,
          onSelect: () => handleMergeSpecificPaths([file.path], null),
        },
        {
          id: "f-merge-after",
          label: `現在頁 (P.${currentIndex + 1}) の直後に挿入結合`,
          icon: <FilePlus2 className="w-3.5 h-3.5 text-emerald-400" />,
          onSelect: () => handleMergeSpecificPaths([file.path], currentIndex + 1),
        },
      ];
      setContextMenu({ x: e.clientX, y: e.clientY, items });
    },
    [currentIndex, handleOpenSinglePath, handleMergeSpecificPaths]
  );

  const handleSplitAt = useCallback(
    async (
      splitIndex: number,
      baseName: string,
      compression: ExportCompression
    ) => {
      const dir = await pickOutputDirectory();
      if (!dir) return;
      try {
        setBusyMessage("ファイルを分割保存中...");
        const res = await api.splitAtIndex(splitIndex, dir, baseName, compression);
        pushToast("success", `2ファイルに分割保存しました（計 ${res.totalPagesWritten} 頁）`);
      } catch (err) {
        pushToast("error", String(err));
      } finally {
        setBusyMessage(null);
      }
    },
    [pushToast]
  );

  const handleSplitEveryN = useCallback(
    async (n: number, baseName: string, compression: ExportCompression) => {
      const dir = await pickOutputDirectory();
      if (!dir) return;
      try {
        setBusyMessage("ファイルを分割保存中...");
        const res = await api.splitEveryN(n, dir, baseName, compression);
        pushToast("success", `${res.outputFiles.length} ファイルへ分割保存しました`);
      } catch (err) {
        pushToast("error", String(err));
      } finally {
        setBusyMessage(null);
      }
    },
    [pushToast]
  );

  // 印刷ジョブの実行（全ページ高解像度展開後にOSネイティブ印刷ダイアログを起動）
  const activePrintJobRef = useRef<PreparedPrintJob | null>(null);
  activePrintJobRef.current = activePrintJob;

  const cleanupPrintJob = useCallback((job: PreparedPrintJob | null) => {
    if (!job) return;
    job.pages.forEach((p) => URL.revokeObjectURL(p.blobUrl));
  }, []);

  useEffect(() => {
    const onAfterPrint = () => {
      cleanupPrintJob(activePrintJobRef.current);
      setActivePrintJob(null);
    };
    window.addEventListener("afterprint", onAfterPrint);
    return () => {
      window.removeEventListener("afterprint", onAfterPrint);
      cleanupPrintJob(activePrintJobRef.current);
    };
  }, [cleanupPrintJob]);

  const handleStartPrint = useCallback(
    async (job: PreparedPrintJob) => {
      cleanupPrintJob(activePrintJobRef.current);
      setActivePrintJob(job);
      // DOM反映と画像レイアウト確定を待ってからネイティブ印刷パネルを起動
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
      await new Promise((resolve) => window.setTimeout(resolve, 100));
      try {
        await api.printWebview();
      } catch {
        window.print();
      }
    },
    [cleanupPrintJob]
  );

  // グローバルキーボードショートカット
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      if (key === "escape") {
        setShowSplitModal(false);
        setShowSaveModal(false);
        setShowPrintModal(false);
        setSettingsTab(null);
        setShowUpdateModal(false);
        return;
      }

      if (mod && key === ",") {
        e.preventDefault();
        setSettingsTab((prev) => (prev ? null : "general"));
        return;
      }

      if (mod && key === "o") {
        e.preventDefault();
        handleOpenFiles();
        return;
      }
      if (mod && key === "p" && pages.length > 0) {
        e.preventDefault();
        setShowPrintModal(true);
        return;
      }
      if (mod && key === "m" && pages.length > 0) {
        e.preventDefault();
        handleMergeFiles();
        return;
      }
      if (mod && e.shiftKey && key === "s" && pages.length > 0) {
        e.preventDefault();
        setShowSplitModal(true);
        return;
      }
      if (mod && key === "s" && pages.length > 0) {
        e.preventDefault();
        handleSaveOverwrite();
        return;
      }
      if (mod && e.shiftKey && key === "z") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && key === "z") {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (mod && key === "a" && pages.length > 0) {
        e.preventDefault();
        handleSelectPreset("all");
        return;
      }

      if (showSplitModal || showSaveModal || showPrintModal || settingsTab !== null || showUpdateModal) return;

      if (e.key === "?") {
        setSettingsTab("shortcuts");
        return;
      }

      if (pages.length === 0) return;

      // Alt/Option + 矢印 / Home / End で選択ページを並び替え移動
      if (e.altKey && !mod) {
        if (key === "arrowleft" || key === "arrowup") {
          e.preventDefault();
          handleShiftSelected(-1);
          return;
        }
        if (key === "arrowright" || key === "arrowdown") {
          e.preventDefault();
          handleShiftSelected(1);
          return;
        }
        if (key === "home") {
          e.preventDefault();
          handleShiftSelected("start");
          return;
        }
        if (key === "end") {
          e.preventDefault();
          handleShiftSelected("end");
          return;
        }
      }

      switch (key) {
        case "arrowright":
        case "arrowdown":
        case "j":
          e.preventDefault();
          handleNextPage();
          break;
        case "arrowleft":
        case "arrowup":
        case "k":
          e.preventDefault();
          handlePrevPage();
          break;
        case " ":
          e.preventDefault();
          if (e.shiftKey) handlePrevPage();
          else handleNextPage();
          break;
        case "home":
          e.preventDefault();
          goToIndex(0);
          break;
        case "end":
          e.preventDefault();
          goToIndex(pages.length - 1);
          break;
        case "1":
          setViewMode("single");
          break;
        case "2":
          setViewMode("spread");
          break;
        case "3":
          setViewMode("grid");
          break;
        case "b":
          setShowSidebar((v) => !v);
          break;
        case "i":
          setShowInspector((v) => !v);
          break;
        case "0":
          setZoomMode("fit");
          break;
        case "w":
          setZoomMode("width");
          break;
        case "+":
        case "=":
          setZoomMode("custom");
          setZoomScale((s) => Math.min(8, s * 1.25));
          break;
        case "-":
          setZoomMode("custom");
          setZoomScale((s) => Math.max(0.15, s / 1.25));
          break;
        case "r":
          handleRotate(orderedSelectedIds, 90);
          break;
        case "l":
          handleRotate(orderedSelectedIds, -90);
          break;
        case "d":
          handleDuplicateSelected();
          break;
        case "delete":
        case "backspace":
          e.preventDefault();
          handleDelete(orderedSelectedIds);
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    pages.length,
    orderedSelectedIds,
    showSplitModal,
    showSaveModal,
    showPrintModal,
    settingsTab,
    showUpdateModal,
    handleOpenFiles,
    handleMergeFiles,
    handleSaveOverwrite,
    handleUndo,
    handleRedo,
    handleSelectPreset,
    handleNextPage,
    handlePrevPage,
    goToIndex,
    handleShiftSelected,
    handleRotate,
    handleDuplicateSelected,
    handleDelete,
  ]);

  return (
    <>
      <div className="h-screen w-screen flex flex-col bg-zinc-950 text-zinc-100 overflow-hidden relative no-print">
        {/* 上部統合タイトルバー＆ツールバー */}
        <Toolbar
          doc={doc}
          viewMode={viewMode}
          onChangeViewMode={setViewMode}
          zoomMode={zoomMode}
          zoomScale={zoomScale}
          onZoomIn={() => {
            setZoomMode("custom");
            setZoomScale((s) => Math.min(8, s * 1.25));
          }}
          onZoomOut={() => {
            setZoomMode("custom");
            setZoomScale((s) => Math.max(0.15, s / 1.25));
          }}
          onZoomFit={() => setZoomMode("fit")}
          onZoom100={() => {
            setZoomMode("custom");
            setZoomScale(1.0);
          }}
          selectedCount={orderedSelectedIds.length}
          showSidebar={showSidebar}
          onToggleSidebar={() => setShowSidebar((v) => !v)}
          showInspector={showInspector}
          onToggleInspector={() => setShowInspector((v) => !v)}
          onOpenFiles={handleOpenFiles}
          onMergeFiles={() => handleMergeFiles()}
          onOpenSplitModal={() => setShowSplitModal(true)}
          onSaveOverwrite={() => handleSaveOverwrite()}
          onOpenSaveAsModal={() => setShowSaveModal(true)}
          onOpenPrintModal={() => setShowPrintModal(true)}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onRotateLeft={() => handleRotate(orderedSelectedIds, -90)}
          onRotateRight={() => handleRotate(orderedSelectedIds, 90)}
          onDeleteSelected={() => handleDelete(orderedSelectedIds)}
          availableUpdateVersion={availableUpdate?.version ?? null}
          onOpenUpdateModal={handleOpenUpdateCheck}
          onOpenSettings={() => setSettingsTab("general")}
          isBusy={isBusy}
        />

      {/* メインコンテンツ領域 */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {pages.length === 0 ? (
          <EmptyState onOpenFiles={handleOpenFiles} isBusy={isBusy} />
        ) : (
          <>
            {/* サムネイルサイドバー（単頁・見開き時） */}
            {showSidebar && viewMode !== "grid" && (
              <ThumbnailSidebar
                pages={pages}
                currentIndex={currentIndex}
                selectedIds={selectedIds}
                primaryFileName={doc?.fileName ?? null}
                currentFilePath={doc?.filePath ?? null}
                siblingFiles={doc?.siblingFiles ?? []}
                onSelectPage={handleSelectPage}
                onMovePages={handleMovePages}
                onRotatePage={(id, delta) => handleRotate([id], delta)}
                onDeletePage={(id) => handleDelete([id])}
                onOpenSiblingFile={handleOpenSinglePath}
                onPageContextMenu={handlePageContextMenu}
                onSiblingContextMenu={handleSiblingContextMenu}
              />
            )}

            {/* メインビューアー / エディター */}
            {viewMode === "single" && currentPage && (
              <SingleViewer
                page={currentPage}
                pageIndex={currentIndex}
                totalPages={pages.length}
                zoomMode={zoomMode}
                zoomScale={zoomScale}
                onChangeZoom={(mode, scale) => {
                  setZoomMode(mode);
                  if (scale !== undefined) setZoomScale(scale);
                }}
                onPrevPage={handlePrevPage}
                onNextPage={handleNextPage}
                onContextMenu={handleViewerContextMenu}
              />
            )}

            {viewMode === "spread" && (
              <SpreadViewer
                pages={pages}
                currentIndex={currentIndex}
                direction={settings.readingDirection}
                coverSingle={settings.coverSingle}
                onChangeDirection={(dir) => updateSettings({ readingDirection: dir })}
                onToggleCoverSingle={() =>
                  updateSettings({ coverSingle: !settings.coverSingle })
                }
                onSelectIndex={goToIndex}
                onPrevSpread={handlePrevPage}
                onNextSpread={handleNextPage}
                onPageContextMenu={handlePageContextMenu}
              />
            )}

            {viewMode === "grid" && (
              <GridEditor
                pages={pages}
                currentIndex={currentIndex}
                selectedIds={selectedIds}
                primaryFileName={doc?.fileName ?? null}
                onSelectPage={handleSelectPage}
                onDoubleClickPage={(idx) => {
                  goToIndex(idx);
                  setViewMode("single");
                }}
                onSelectPreset={handleSelectPreset}
                onMovePages={handleMovePages}
                onShiftSelected={(delta) => handleShiftSelected(delta)}
                onRotateSelected={(delta) => handleRotate(orderedSelectedIds, delta)}
                onDuplicateSelected={handleDuplicateSelected}
                onDeleteSelected={() => handleDelete(orderedSelectedIds)}
                onExtractSelected={() =>
                  handleExtractSelected(settings.defaultCompression)
                }
                onMergeAt={(insertIdx) => handleMergeFiles(insertIdx)}
                onReversePages={handleReversePages}
                onPageContextMenu={handlePageContextMenu}
              />
            )}

            {/* 右インスペクター */}
            {showInspector && doc && (
              <InspectorPanel
                doc={doc}
                page={currentPage}
                pageIndex={currentIndex}
                selectedCount={orderedSelectedIds.length}
                onJumpToPage={goToIndex}
                onShiftSelected={(delta) => handleShiftSelected(delta)}
                onRotateRight={() => handleRotate(orderedSelectedIds, 90)}
                onOpenSplitModal={() => setShowSplitModal(true)}
                onDeleteSelected={() => handleDelete(orderedSelectedIds)}
              />
            )}
          </>
        )}
      </div>

      {/* 下部ステータスバー */}
      <StatusBar
        doc={doc}
        currentPage={currentPage}
        currentIndex={currentIndex}
        selectedCount={orderedSelectedIds.length}
        appVersion={appVersion}
        availableUpdateVersion={availableUpdate?.version ?? null}
        isCheckingUpdate={isCheckingUpdate}
        onCheckUpdate={handleOpenUpdateCheck}
      />

      {/* ファイル読み込み・結合・保存中のローディングオーバーレイ */}
      {isBusy && (
        <div className="fixed top-12 left-0 right-0 z-40 h-0.5 bg-zinc-800 overflow-hidden pointer-events-none">
          <div className="h-full w-1/3 bg-sky-400 animate-[loading-bar_1.1s_ease-in-out_infinite]" />
        </div>
      )}
      {showBusyOverlay && busyMessage && (
        <div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center pointer-events-auto">
          <div className="px-5 py-3.5 rounded-2xl bg-zinc-900/95 border border-zinc-700/80 shadow-2xl flex items-center gap-3 text-sm font-medium text-zinc-100">
            <Loader2 className="w-4 h-4 animate-spin text-sky-400 shrink-0" />
            <span>{busyMessage}</span>
          </div>
        </div>
      )}

      {/* 外部ファイルドロップ時のオーバーレイ */}
      {isDraggingExternal && (
        <div className="fixed inset-0 z-50 bg-sky-950/75 backdrop-blur-xs border-4 border-dashed border-sky-400 flex items-center justify-center pointer-events-none">
          <div className="px-8 py-6 rounded-2xl bg-zinc-900/95 border border-sky-400/50 text-center shadow-2xl">
            <div className="text-lg font-bold text-sky-300">
              {pages.length > 0
                ? "ドロップして現在のTIFF末尾へ結合"
                : "ドロップしてマルチページTIFFを開く"}
            </div>
            <div className="text-xs text-zinc-400 mt-1">
              複数ファイルを同時にドロップすることもできます
            </div>
          </div>
        </div>
      )}

      {/* トースト通知 */}
      <div className="fixed bottom-10 right-4 z-50 space-y-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`px-3.5 py-2 rounded-lg border text-xs font-medium shadow-xl backdrop-blur-md ${
              t.kind === "error"
                ? "bg-rose-950/90 border-rose-500/50 text-rose-200"
                : t.kind === "success"
                  ? "bg-emerald-950/90 border-emerald-500/50 text-emerald-200"
                  : "bg-zinc-900/95 border-zinc-700 text-zinc-100"
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>

      {/* モーダル群 */}
      {showSplitModal && doc && (
        <SplitModal
          doc={doc}
          currentIndex={currentIndex}
          selectedIds={orderedSelectedIds}
          defaultCompression={settings.defaultCompression}
          onClose={() => setShowSplitModal(false)}
          onExecuteExtract={handleExtractSelected}
          onExecuteSplitAt={handleSplitAt}
          onExecuteSplitEveryN={handleSplitEveryN}
        />
      )}

      {showSaveModal && doc && (
        <SaveModal
          doc={doc}
          defaultCompression={settings.defaultCompression}
          onClose={() => setShowSaveModal(false)}
          onSaveOverwrite={handleSaveOverwrite}
          onSaveAs={handleSaveAs}
        />
      )}

      {showPrintModal && doc && (
        <PrintModal
          doc={doc}
          currentIndex={currentIndex}
          selectedIds={orderedSelectedIds}
          onClose={() => setShowPrintModal(false)}
          onStartDialogPrint={handleStartPrint}
          onDirectPrintDone={(res) => {
            const copiesText = res.copies > 1 ? ` × ${res.copies}部` : "";
            pushToast(
              "success",
              `「${res.printerName}」へ ${res.pagesSent} ページ${copiesText} を送信しました`
            );
          }}
        />
      )}

      {settingsTab !== null && (
        <SettingsModal
          initialTab={settingsTab}
          settings={settings}
          onUpdateSettings={updateSettings}
          appVersion={appVersion}
          availableUpdateVersion={availableUpdate?.version ?? null}
          isCheckingUpdate={isCheckingUpdate}
          onCheckUpdate={() => runUpdateCheck(false)}
          onOpenUpdateModal={handleOpenUpdateCheck}
          onClose={() => setSettingsTab(null)}
        />
      )}

      {showUpdateModal && (
        <UpdateModal
          currentVersion={appVersion}
          update={availableUpdate}
          isChecking={isCheckingUpdate}
          checkError={updateCheckError}
          onCheckAgain={() => runUpdateCheck(false)}
          onClose={() => setShowUpdateModal(false)}
        />
      )}

      {/* ネイティブ風カスタム右クリックメニュー */}
      <ContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />
    </div>

    {/* 印刷時のみ表示される専用マルチページシート */}
    <PrintSheet job={activePrintJob} />
    </>
  );
}
