import React from "react";
import { RefreshCw } from "lucide-react";
import { getDisplayDimensions, type DocumentSnapshot, type PageItem } from "../types";

interface StatusBarProps {
  doc: DocumentSnapshot | null;
  currentPage: PageItem | null;
  currentIndex: number;
  selectedCount: number;
  appVersion: string;
  availableUpdateVersion: string | null;
  isCheckingUpdate: boolean;
  onCheckUpdate: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  doc,
  currentPage,
  currentIndex,
  selectedCount,
  appVersion,
  availableUpdateVersion,
  isCheckingUpdate,
  onCheckUpdate,
}) => {
  const dims = currentPage ? getDisplayDimensions(currentPage) : null;

  return (
    <footer className="h-7 shrink-0 bg-zinc-950 border-t border-zinc-800/90 px-3 flex items-center justify-between text-[11px] text-zinc-400 font-mono">
      <div className="flex items-center gap-3 min-w-0">
        {doc && doc.pages.length > 0 ? (
          <>
            <span className="text-zinc-200 truncate max-w-[260px]" title={doc.filePath ?? ""}>
              {doc.fileName ?? "無題.tif"}
              {doc.dirty && <span className="text-amber-400 ml-1">*</span>}
            </span>
            <span className="text-zinc-700">|</span>
            <span>
              {currentIndex + 1} / {doc.pages.length} 頁
              {selectedCount > 1 && (
                <span className="text-sky-400 ml-1">({selectedCount}頁選択)</span>
              )}
            </span>
            {currentPage && dims && (
              <>
                <span className="text-zinc-700 hidden sm:inline">|</span>
                <span className="hidden sm:inline">
                  {dims.width} × {dims.height}
                </span>
                {currentPage.xDpi && (
                  <span className="hidden md:inline text-zinc-500">
                    {currentPage.xDpi} dpi
                  </span>
                )}
              </>
            )}
          </>
        ) : (
          <span className="text-zinc-500">TomboViewer</span>
        )}
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={onCheckUpdate}
          title={
            availableUpdateVersion
              ? `v${availableUpdateVersion} へのアップデートが利用可能（クリックして確認）`
              : "アップデートを確認"
          }
          className="flex items-center gap-1 text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
        >
          <RefreshCw
            className={`w-3 h-3 ${isCheckingUpdate ? "animate-spin text-sky-400" : ""}`}
          />
          <span>v{appVersion}</span>
          {availableUpdateVersion && (
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
          )}
        </button>
      </div>
    </footer>
  );
};
