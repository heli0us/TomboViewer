import React, { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowUpDown,
  BookOpen,
  Copy,
  Download,
  FilePlus2,
  FolderOpen,
  Info,
  Keyboard,
  LayoutGrid,
  Maximize2,
  Minus,
  Monitor,
  Moon,
  PanelLeft,
  Printer,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  Scissors,
  Square,
  Sun,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { IS_MACOS, IS_WINDOWS } from "../api";
import type { DocumentSnapshot, ThemeMode, ViewMode, ZoomMode } from "../types";

interface ToolbarProps {
  doc: DocumentSnapshot | null;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  zoomMode: ZoomMode;
  zoomScale: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomFit: () => void;
  onZoomWidth: () => void;
  onZoom100: () => void;
  selectedCount: number;
  showSidebar: boolean;
  onToggleSidebar: () => void;
  showInspector: boolean;
  onToggleInspector: () => void;
  onOpenFiles: () => void;
  onMergeFiles: () => void;
  onOpenSplitModal: () => void;
  onSaveOverwrite: () => void;
  onOpenSaveAsModal: () => void;
  onOpenPrintModal: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onRotateLeft: () => void;
  onRotateRight: () => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onReversePages: () => void;
  onOpenShortcuts: () => void;
  availableUpdateVersion: string | null;
  onOpenUpdateModal: () => void;
  themeMode: ThemeMode;
  onCycleTheme: () => void;
  isBusy: boolean;
}

export const Toolbar: React.FC<ToolbarProps> = ({
  doc,
  viewMode,
  onChangeViewMode,
  zoomMode,
  zoomScale,
  onZoomIn,
  onZoomOut,
  onZoomFit,
  onZoomWidth,
  onZoom100,
  selectedCount,
  showSidebar,
  onToggleSidebar,
  showInspector,
  onToggleInspector,
  onOpenFiles,
  onMergeFiles,
  onOpenSplitModal,
  onSaveOverwrite,
  onOpenSaveAsModal,
  onOpenPrintModal,
  onUndo,
  onRedo,
  onRotateLeft,
  onRotateRight,
  onDuplicateSelected,
  onDeleteSelected,
  onReversePages,
  onOpenShortcuts,
  availableUpdateVersion,
  onOpenUpdateModal,
  themeMode,
  onCycleTheme,
  isBusy,
}) => {
  const hasPages = Boolean(doc && doc.pages.length > 0);
  const canEditSelection = hasPages && selectedCount > 0;
  const [isMaximized, setIsMaximized] = useState(false);

  // Windows の統合タイトルバー用に最大化状態をリアルタイム同期
  useEffect(() => {
    if (!IS_WINDOWS) return;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const win = getCurrentWindow();
        setIsMaximized(await win.isMaximized());
        unlisten = await win.onResized(async () => {
          setIsMaximized(await win.isMaximized());
        });
      } catch {
        // ignore
      }
    })();
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleToggleMaximize = async () => {
    try {
      const win = getCurrentWindow();
      await win.toggleMaximize();
      setIsMaximized(await win.isMaximized());
    } catch {
      // ignore
    }
  };

  const handleMinimize = async () => {
    try {
      await getCurrentWindow().minimize();
    } catch {
      // ignore
    }
  };

  const handleClose = async () => {
    try {
      await getCurrentWindow().close();
    } catch {
      // ignore
    }
  };

  return (
    <header
      data-tauri-drag-region
      className={`h-12 shrink-0 bg-zinc-900/95 border-b border-zinc-800/95 ${
        IS_MACOS ? "pl-[78px] pr-3" : IS_WINDOWS ? "pl-3 pr-0" : "px-3"
      } flex items-center justify-between gap-2 z-20 select-none`}
    >
      {/* 左グループ: サイドバー＆ファイル操作 */}
      <div className="flex items-center gap-1 min-w-0 shrink-0">
        <IconBtn
          title="サムネイルサイドバー切替 (B)"
          active={showSidebar}
          onClick={onToggleSidebar}
          disabled={!hasPages}
        >
          <PanelLeft className="w-4 h-4" />
        </IconBtn>

        <div className="h-4 w-px bg-zinc-800 mx-0.5" />

        <TextBtn onClick={onOpenFiles} title="TIFFファイルを開く (Cmd/Ctrl+O)">
          <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
          <span className="hidden xl:inline">開く</span>
        </TextBtn>

        <TextBtn
          onClick={onMergeFiles}
          disabled={!hasPages || isBusy}
          title="別のTIFFファイルを結合・追加 (Cmd/Ctrl+M)"
        >
          <FilePlus2 className="w-3.5 h-3.5 text-emerald-400" />
          <span className="hidden xl:inline">結合</span>
        </TextBtn>

        <TextBtn
          onClick={onOpenSplitModal}
          disabled={!hasPages || isBusy}
          title="マルチページTIFFを分割・抽出保存 (Cmd/Ctrl+Shift+S)"
        >
          <Scissors className="w-3.5 h-3.5 text-amber-400" />
          <span className="hidden xl:inline">分割</span>
        </TextBtn>

        <div className="flex items-center">
          <button
            type="button"
            onClick={doc?.filePath ? onSaveOverwrite : onOpenSaveAsModal}
            disabled={!hasPages || isBusy}
            title="保存 (Cmd/Ctrl+S)"
            className={`h-7 px-2 rounded-l-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
              doc?.dirty
                ? "bg-sky-600 hover:bg-sky-500 text-white"
                : "bg-zinc-800/90 hover:bg-zinc-700 text-zinc-200"
            }`}
          >
            <Save className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">保存</span>
            {doc?.dirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-300" />}
          </button>
          <button
            type="button"
            onClick={onOpenSaveAsModal}
            disabled={!hasPages || isBusy}
            title="圧縮方式を選んで別名保存"
            className={`h-7 px-1.5 rounded-r-md border-l text-[10px] font-medium transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
              doc?.dirty
                ? "bg-sky-600/90 hover:bg-sky-500 border-sky-400/30 text-white"
                : "bg-zinc-800/90 hover:bg-zinc-700 border-zinc-700 text-zinc-300"
            }`}
          >
            ▾
          </button>
        </div>

        <IconBtn
          title="印刷 / PDF保存 (Cmd/Ctrl+P)"
          onClick={onOpenPrintModal}
          disabled={!hasPages || isBusy}
        >
          <Printer className="w-4 h-4" />
        </IconBtn>

        <div className="h-4 w-px bg-zinc-800 mx-0.5" />

        <IconBtn
          title="元に戻す (Cmd/Ctrl+Z)"
          onClick={onUndo}
          disabled={!doc?.canUndo || isBusy}
        >
          <Undo2 className="w-3.5 h-3.5" />
        </IconBtn>
        <IconBtn
          title="やり直す (Cmd/Ctrl+Shift+Z)"
          onClick={onRedo}
          disabled={!doc?.canRedo || isBusy}
        >
          <Redo2 className="w-3.5 h-3.5" />
        </IconBtn>
      </div>

      {/* 中央グループ: 統合タイトル表示（ドラッグ可能領域）＋ モード切替 ＋ ズーム */}
      <div
        data-tauri-drag-region
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          handleToggleMaximize();
        }}
        className="flex-1 min-w-0 flex items-center justify-center gap-2.5 h-full"
      >
        {/* 統合タイトル（ドラッグ可能） */}
        <div
          data-tauri-drag-region
          className="hidden 2xl:flex items-center gap-1.5 max-w-[220px] px-2 py-1 rounded-md text-xs text-zinc-300 cursor-default"
          title={doc?.filePath ?? "TomboViewer"}
        >
          <span
            data-tauri-drag-region
            className="font-medium truncate text-zinc-200"
          >
            {doc?.fileName ?? "TomboViewer"}
          </span>
          {doc?.dirty && (
            <span
              data-tauri-drag-region
              className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
              title="未保存の変更あり"
            />
          )}
        </div>

        <div className="flex items-center bg-zinc-950/90 p-0.5 rounded-lg border border-zinc-800 shrink-0">
          <ModeBtn
            active={viewMode === "single"}
            onClick={() => onChangeViewMode("single")}
            disabled={!hasPages}
            title="シングル表示 (1)"
          >
            <Square className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">単頁</span>
          </ModeBtn>
          <ModeBtn
            active={viewMode === "spread"}
            onClick={() => onChangeViewMode("spread")}
            disabled={!hasPages}
            title="見開き2ページ表示 (2)"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">見開き</span>
          </ModeBtn>
          <ModeBtn
            active={viewMode === "grid"}
            onClick={() => onChangeViewMode("grid")}
            disabled={!hasPages}
            title="グリッドページ管理モード (3)"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">一覧編集</span>
          </ModeBtn>
        </div>

        {viewMode === "single" && hasPages && (
          <div className="hidden md:flex items-center gap-0.5 bg-zinc-950/75 px-1 py-0.5 rounded-lg border border-zinc-800 shrink-0">
            <IconBtn title="縮小 (-)" onClick={onZoomOut} compact>
              <ZoomOut className="w-3.5 h-3.5" />
            </IconBtn>
            <button
              type="button"
              onClick={zoomMode === "fit" ? onZoom100 : onZoomFit}
              title="クリックでフィット / 100% 切替 (0)"
              className="px-1.5 h-6 rounded text-xs font-mono text-zinc-200 hover:bg-zinc-800 cursor-pointer min-w-[52px] text-center"
            >
              {zoomMode === "fit"
                ? "全体"
                : zoomMode === "width"
                  ? "幅合"
                  : `${Math.round(zoomScale * 100)}%`}
            </button>
            <IconBtn title="拡大 (+)" onClick={onZoomIn} compact>
              <ZoomIn className="w-3.5 h-3.5" />
            </IconBtn>
            <IconBtn
              title="画面にフィット (0)"
              active={zoomMode === "fit"}
              onClick={onZoomFit}
              compact
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </IconBtn>
            <button
              type="button"
              onClick={onZoomWidth}
              title="横幅に合わせる (W)"
              className={`px-1.5 h-6 rounded text-[11px] cursor-pointer transition-colors ${
                zoomMode === "width"
                  ? "bg-sky-500/20 text-sky-300"
                  : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
              }`}
            >
              幅
            </button>
          </div>
        )}
      </div>

      {/* 右グループ: ページ編集アクション & インスペクター */}
      <div className="flex items-center gap-0.5 shrink-0">
        <IconBtn
          title="左へ90°回転 (L)"
          onClick={onRotateLeft}
          disabled={!canEditSelection || isBusy}
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </IconBtn>
        <IconBtn
          title="右へ90°回転 (R)"
          onClick={onRotateRight}
          disabled={!canEditSelection || isBusy}
        >
          <RotateCw className="w-3.5 h-3.5" />
        </IconBtn>
        <IconBtn
          title="選択ページを複製 (D)"
          onClick={onDuplicateSelected}
          disabled={!canEditSelection || isBusy}
        >
          <Copy className="w-3.5 h-3.5" />
        </IconBtn>
        <IconBtn
          title="全ページ順を反転（逆順スキャン修正）"
          onClick={onReversePages}
          disabled={!hasPages || (doc?.pages.length ?? 0) < 2 || isBusy}
        >
          <ArrowUpDown className="w-3.5 h-3.5" />
        </IconBtn>
        <IconBtn
          title="選択ページを削除 (Delete / Backspace)"
          onClick={onDeleteSelected}
          disabled={!canEditSelection || isBusy}
          danger
        >
          <Trash2 className="w-3.5 h-3.5" />
        </IconBtn>

        <div className="h-4 w-px bg-zinc-800 mx-1" />

        {availableUpdateVersion && (
          <button
            type="button"
            onClick={onOpenUpdateModal}
            title={`新バージョン v${availableUpdateVersion} が利用可能です`}
            className="h-7 px-2 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer mr-0.5"
          >
            <Download className="w-3 h-3" />
            <span>v{availableUpdateVersion}</span>
          </button>
        )}

        <IconBtn
          title="ページ詳細情報パネル (I)"
          active={showInspector}
          onClick={onToggleInspector}
          disabled={!hasPages}
        >
          <Info className="w-4 h-4" />
        </IconBtn>
        <IconBtn
          title={
            themeMode === "system"
              ? "テーマ: システム連動（クリックでライトへ）"
              : themeMode === "light"
                ? "テーマ: ライトモード（クリックでダークへ）"
                : "テーマ: ダークモード（クリックでシステム連動へ）"
          }
          onClick={onCycleTheme}
        >
          {themeMode === "light" ? (
            <Sun className="w-4 h-4 text-amber-400" />
          ) : themeMode === "dark" ? (
            <Moon className="w-4 h-4 text-sky-400" />
          ) : (
            <Monitor className="w-4 h-4" />
          )}
        </IconBtn>
        <IconBtn title="ショートカット一覧 (?)" onClick={onOpenShortcuts}>
          <Keyboard className="w-4 h-4" />
        </IconBtn>

        {/* Windows 専用統合タイトルバー制御ボタン（最小化・最大化/復元・閉じる） */}
        {IS_WINDOWS && (
          <div className="flex items-center h-12 ml-2 border-l border-zinc-800/80">
            <button
              type="button"
              title="最小化"
              onClick={handleMinimize}
              className="h-12 w-11 flex items-center justify-center text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 transition-colors cursor-pointer"
            >
              <Minus className="w-4 h-4" />
            </button>
            <button
              type="button"
              title={isMaximized ? "元に戻す" : "最大化"}
              onClick={handleToggleMaximize}
              className="h-12 w-11 flex items-center justify-center text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 transition-colors cursor-pointer"
            >
              {isMaximized ? (
                <Copy className="w-3.5 h-3.5 -scale-x-100" />
              ) : (
                <Square className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              title="閉じる"
              onClick={handleClose}
              className="h-12 w-11 flex items-center justify-center text-zinc-300 hover:bg-[#e81123] hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};

const IconBtn: React.FC<{
  children: React.ReactNode;
  onClick: () => void;
  title: string;
  active?: boolean;
  disabled?: boolean;
  danger?: boolean;
  compact?: boolean;
}> = ({ children, onClick, title, active, disabled, danger, compact }) => (
  <button
    type="button"
    title={title}
    disabled={disabled}
    onClick={onClick}
    className={`${
      compact ? "h-6 w-6" : "h-7 w-7"
    } rounded-md flex items-center justify-center transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
      active
        ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40"
        : danger
          ? "text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300"
          : "text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
    }`}
  >
    {children}
  </button>
);

const TextBtn: React.FC<{
  children: React.ReactNode;
  onClick: () => void;
  title: string;
  disabled?: boolean;
}> = ({ children, onClick, title, disabled }) => (
  <button
    type="button"
    title={title}
    disabled={disabled}
    onClick={onClick}
    className="h-7 px-2 rounded-md text-xs font-medium text-zinc-200 hover:bg-zinc-800 hover:text-zinc-100 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
  >
    {children}
  </button>
);

const ModeBtn: React.FC<{
  children: React.ReactNode;
  active: boolean;
  disabled?: boolean;
  title: string;
  onClick: () => void;
}> = ({ children, active, disabled, title, onClick }) => (
  <button
    type="button"
    title={title}
    disabled={disabled}
    onClick={onClick}
    className={`h-6 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
      active
        ? "bg-zinc-800 text-sky-300 shadow-sm"
        : "text-zinc-400 hover:text-zinc-200"
    }`}
  >
    {children}
  </button>
);
