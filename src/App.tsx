import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { check, type Update } from "@tauri-apps/plugin-updater";
import {
  api,
  pickOpenTiffFiles,
  pickOutputDirectory,
  pickSaveTiffPath,
} from "./api";
import { EmptyState } from "./components/EmptyState";
import { GridEditor } from "./components/GridEditor";
import { InspectorPanel } from "./components/InspectorPanel";
import { SaveModal, ShortcutsModal, SplitModal } from "./components/Modals";
import {
  PrintModal,
  PrintSheet,
  type PreparedPrintJob,
} from "./components/PrintModal";
import { SingleViewer } from "./components/SingleViewer";
import { SpreadViewer } from "./components/SpreadViewer";
import { StatusBar } from "./components/StatusBar";
import { ThumbnailSidebar } from "./components/ThumbnailSidebar";
import { Toolbar } from "./components/Toolbar";
import { UpdateModal } from "./components/UpdateModal";
import type {
  CacheStats,
  DocumentSnapshot,
  ExportCompression,
  ReadingDirection,
  ThemeMode,
  ToastMessage,
  ViewMode,
  ZoomMode,
} from "./types";

export default function App() {
  const [doc, setDoc] = useState<DocumentSnapshot | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [lastClickedIndex, setLastClickedIndex] = useState<number | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>("single");
  const [zoomMode, setZoomMode] = useState<ZoomMode>("fit");
  const [zoomScale, setZoomScale] = useState(1.0);
  const [readingDir, setReadingDir] = useState<ReadingDirection>("ltr");
  const [coverSingle, setCoverSingle] = useState(true);

  const [showSidebar, setShowSidebar] = useState(true);
  const [showInspector, setShowInspector] = useState(false);

  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem("tomboviewer-theme");
      if (saved === "light" || saved === "dark" || saved === "system") return saved;
    } catch {
      // ignore
    }
    return "system";
  });

  const [showSplitModal, setShowSplitModal] = useState(false);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [activePrintJob, setActivePrintJob] = useState<PreparedPrintJob | null>(null);

  const [appVersion, setAppVersion] = useState("0.1.1");
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [updateCheckError, setUpdateCheckError] = useState<string | null>(null);

  const [isBusy, setIsBusy] = useState(false);
  const [isDraggingExternal, setIsDraggingExternal] = useState(false);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const docRef = useRef(doc);
  docRef.current = doc;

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
    const apply = () => {
      const resolved =
        themeMode === "system" ? (media.matches ? "dark" : "light") : themeMode;
      document.documentElement.dataset.theme = resolved;
      document.documentElement.classList.toggle("dark", resolved === "dark");
    };
    apply();
    try {
      localStorage.setItem("tomboviewer-theme", themeMode);
    } catch {
      // ignore
    }
    api.setWindowTheme(themeMode).catch(() => {});

    const onChange = () => {
      if (themeMode === "system") apply();
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [themeMode]);

  const handleCycleTheme = useCallback(() => {
    const next: ThemeMode =
      themeMode === "system" ? "light" : themeMode === "light" ? "dark" : "system";
    const label =
      next === "light"
        ? "ライトモード"
        : next === "dark"
          ? "ダークモード"
          : "システム連動テーマ";
    setThemeMode(next);
    pushToast("info", `外観を「${label}」に切り替えました`);
  }, [themeMode, pushToast]);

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
    // 起動3秒後にバックグラウンドで自動サイレント確認
    const timer = window.setTimeout(() => {
      runUpdateCheck(true);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [runUpdateCheck]);

  const handleOpenUpdateCheck = useCallback(() => {
    setShowUpdateModal(true);
    if (!availableUpdate) {
      runUpdateCheck(false);
    }
  }, [availableUpdate, runUpdateCheck]);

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

  // 現在ページが変わるたびに前後ページをバックグラウンド並列先読み
  useEffect(() => {
    if (!doc || doc.pages.length === 0) return;
    api.prefetchAround(currentIndex, 5).catch(() => {});
    const timer = window.setTimeout(() => {
      api.getCacheStats().then(setCacheStats).catch(() => {});
    }, 250);
    return () => window.clearTimeout(timer);
  }, [doc, currentIndex]);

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
            setIsBusy(true);
            try {
              const current = docRef.current;
              if (current && current.pages.length > 0) {
                // 既に開いている場合は末尾に結合！
                const snap = await api.mergeFiles(tiffPaths, null);
                applySnapshot(snap, current.pages.length);
                pushToast(
                  "success",
                  `${tiffPaths.length} 件のTIFFを末尾に結合しました（計 ${snap.pages.length} 頁）`
                );
              } else {
                const snap = await api.openFiles(tiffPaths);
                applySnapshot(snap, 0);
                pushToast(
                  "success",
                  `${snap.pages.length} ページを ${snap.openElapsedMs}ms で読み込みました`
                );
              }
            } catch (err) {
              pushToast("error", String(err));
            } finally {
              setIsBusy(false);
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
      setIsBusy(true);
      const snap = await api.openFiles(paths);
      applySnapshot(snap, 0);
      setZoomMode("fit");
      pushToast(
        "success",
        `${snap.pages.length} ページを ${snap.openElapsedMs}ms で読み込みました`
      );
    } catch (err) {
      pushToast("error", String(err));
    } finally {
      setIsBusy(false);
    }
  }, [applySnapshot, pushToast]);

  const handleOpenSinglePath = useCallback(
    async (path: string) => {
      try {
        setIsBusy(true);
        const snap = await api.openFiles([path]);
        applySnapshot(snap, 0);
        setZoomMode("fit");
        pushToast(
          "info",
          `${snap.fileName ?? "TIFF"} (${snap.pages.length}頁 / ${snap.openElapsedMs}ms)`
        );
      } catch (err) {
        pushToast("error", String(err));
      } finally {
        setIsBusy(false);
      }
    },
    [applySnapshot, pushToast]
  );

  const handleCreateSample = useCallback(async () => {
    try {
      setIsBusy(true);
      const snap = await api.createAndOpenSample(20);
      applySnapshot(snap, 0);
      setZoomMode("fit");
      pushToast(
        "success",
        `20ページのサンプルTIFFを生成して開きました（読込 ${snap.openElapsedMs}ms）`
      );
    } catch (err) {
      pushToast("error", String(err));
    } finally {
      setIsBusy(false);
    }
  }, [applySnapshot, pushToast]);

  const handleMergeFiles = useCallback(
    async (insertIndex?: number) => {
      try {
        const paths = await pickOpenTiffFiles(true);
        if (paths.length === 0) return;
        setIsBusy(true);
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
        setIsBusy(false);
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
    async (compression: ExportCompression = "deflate") => {
      if (!doc?.filePath) {
        setShowSaveModal(true);
        return;
      }
      try {
        setIsBusy(true);
        const res = await api.saveDocument(null, compression);
        applySnapshot(res.snapshot, currentIndex);
        pushToast(
          "success",
          `保存完了: ${res.pageCount} ページ (${res.elapsedMs}ms)`
        );
      } catch (err) {
        pushToast("error", String(err));
      } finally {
        setIsBusy(false);
      }
    },
    [doc, applySnapshot, currentIndex, pushToast]
  );

  const handleSaveAs = useCallback(
    async (compression: ExportCompression = "deflate") => {
      const defaultPath = doc?.filePath ?? "document.tif";
      const dest = await pickSaveTiffPath(defaultPath);
      if (!dest) return;
      try {
        setIsBusy(true);
        const res = await api.saveDocument(dest, compression);
        applySnapshot(res.snapshot, currentIndex);
        pushToast(
          "success",
          `別名保存完了: ${res.pageCount} ページ (${res.elapsedMs}ms)`
        );
      } catch (err) {
        pushToast("error", String(err));
      } finally {
        setIsBusy(false);
      }
    },
    [doc, applySnapshot, currentIndex, pushToast]
  );

  const handleExtractSelected = useCallback(
    async (compression: ExportCompression = "deflate") => {
      if (orderedSelectedIds.length === 0) return;
      const base = (doc?.fileName ?? "extracted").replace(/\.(tiff?|TIFF?)$/, "");
      const dest = await pickSaveTiffPath(`${base}_extracted.tif`);
      if (!dest) return;
      try {
        setIsBusy(true);
        const res = await api.exportSelectedPages(orderedSelectedIds, dest, compression);
        pushToast(
          "success",
          `${res.totalPagesWritten} ページを抽出保存しました (${res.elapsedMs}ms)`
        );
      } catch (err) {
        pushToast("error", String(err));
      } finally {
        setIsBusy(false);
      }
    },
    [orderedSelectedIds, doc, pushToast]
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
        setIsBusy(true);
        const res = await api.splitAtIndex(splitIndex, dir, baseName, compression);
        pushToast(
          "success",
          `2ファイルに分割保存しました（計 ${res.totalPagesWritten} 頁 / ${res.elapsedMs}ms）`
        );
      } catch (err) {
        pushToast("error", String(err));
      } finally {
        setIsBusy(false);
      }
    },
    [pushToast]
  );

  const handleSplitEveryN = useCallback(
    async (n: number, baseName: string, compression: ExportCompression) => {
      const dir = await pickOutputDirectory();
      if (!dir) return;
      try {
        setIsBusy(true);
        const res = await api.splitEveryN(n, dir, baseName, compression);
        pushToast(
          "success",
          `${res.outputFiles.length} ファイルへ連番分割しました (${res.elapsedMs}ms)`
        );
      } catch (err) {
        pushToast("error", String(err));
      } finally {
        setIsBusy(false);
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
        setShowShortcutsModal(false);
        setShowUpdateModal(false);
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

      if (showSplitModal || showSaveModal || showPrintModal || showShortcutsModal || showUpdateModal) return;

      if (e.key === "?") {
        setShowShortcutsModal(true);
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
    showShortcutsModal,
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
          onZoomWidth={() => setZoomMode("width")}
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
          onSaveOverwrite={() => handleSaveOverwrite("deflate")}
          onOpenSaveAsModal={() => setShowSaveModal(true)}
          onOpenPrintModal={() => setShowPrintModal(true)}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onRotateLeft={() => handleRotate(orderedSelectedIds, -90)}
          onRotateRight={() => handleRotate(orderedSelectedIds, 90)}
          onDuplicateSelected={handleDuplicateSelected}
          onDeleteSelected={() => handleDelete(orderedSelectedIds)}
          onReversePages={handleReversePages}
          onOpenShortcuts={() => setShowShortcutsModal(true)}
          availableUpdateVersion={availableUpdate?.version ?? null}
          onOpenUpdateModal={handleOpenUpdateCheck}
          themeMode={themeMode}
          onCycleTheme={handleCycleTheme}
          isBusy={isBusy}
        />

      {/* メインコンテンツ領域 */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {pages.length === 0 ? (
          <EmptyState
            onOpenFiles={handleOpenFiles}
            onCreateSample={handleCreateSample}
            isBusy={isBusy}
          />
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
              />
            )}

            {viewMode === "spread" && (
              <SpreadViewer
                pages={pages}
                currentIndex={currentIndex}
                direction={readingDir}
                coverSingle={coverSingle}
                onChangeDirection={setReadingDir}
                onToggleCoverSingle={() => setCoverSingle((v) => !v)}
                onSelectIndex={goToIndex}
                onPrevSpread={handlePrevPage}
                onNextSpread={handleNextPage}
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
                onExtractSelected={() => handleExtractSelected("deflate")}
                onMergeAt={(insertIdx) => handleMergeFiles(insertIdx)}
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
        cacheStats={cacheStats}
        appVersion={appVersion}
        availableUpdateVersion={availableUpdate?.version ?? null}
        isCheckingUpdate={isCheckingUpdate}
        onCheckUpdate={handleOpenUpdateCheck}
      />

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
          onClose={() => setShowSplitModal(false)}
          onExecuteExtract={handleExtractSelected}
          onExecuteSplitAt={handleSplitAt}
          onExecuteSplitEveryN={handleSplitEveryN}
        />
      )}

      {showSaveModal && doc && (
        <SaveModal
          doc={doc}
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
          onStartPrint={handleStartPrint}
        />
      )}

      {showShortcutsModal && (
        <ShortcutsModal onClose={() => setShowShortcutsModal(false)} />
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
    </div>

    {/* 印刷時のみ表示される専用マルチページシート */}
    <PrintSheet job={activePrintJob} />
    </>
  );
}
