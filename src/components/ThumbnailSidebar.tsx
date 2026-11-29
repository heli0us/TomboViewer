import React, { useEffect, useRef, useState } from "react";
import { FileImage, Files, GripVertical, RotateCw, Trash2 } from "lucide-react";
import { getThumbImageUrl } from "../api";
import { formatBytes, type PageItem, type SiblingFile } from "../types";

interface ThumbnailSidebarProps {
  pages: PageItem[];
  currentIndex: number;
  selectedIds: Set<string>;
  primaryFileName: string | null;
  currentFilePath: string | null;
  siblingFiles: SiblingFile[];
  onSelectPage: (index: number, e?: React.MouseEvent) => void;
  onMovePages: (pageIds: string[], targetIndex: number) => void;
  onRotatePage: (pageId: string, delta: number) => void;
  onDeletePage: (pageId: string) => void;
  onOpenSiblingFile: (path: string) => void;
}

export const ThumbnailSidebar: React.FC<ThumbnailSidebarProps> = ({
  pages,
  currentIndex,
  selectedIds,
  primaryFileName,
  currentFilePath,
  siblingFiles,
  onSelectPage,
  onMovePages,
  onRotatePage,
  onDeletePage,
  onOpenSiblingFile,
}) => {
  const [tab, setTab] = useState<"pages" | "folder">("pages");
  const [draggingIds, setDraggingIds] = useState<string[]>([]);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // 現在ページが変更されたらサムネイルをスムーズに可視範囲内へスクロール
  useEffect(() => {
    if (tab !== "pages") return;
    const current = pages[currentIndex];
    if (!current) return;
    const el = itemRefs.current.get(current.id);
    if (el) {
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [currentIndex, pages, tab]);

  const handleDragStart = (e: React.DragEvent, page: PageItem) => {
    const ids = selectedIds.has(page.id)
      ? pages.filter((p) => selectedIds.has(p.id)).map((p) => p.id)
      : [page.id];
    setDraggingIds(ids);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("application/x-tombo-pages", JSON.stringify(ids));
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    if (!draggingIds.length) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const after = e.clientY > rect.top + rect.height / 2;
    setDropTargetIndex(after ? index + 1 : index);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (draggingIds.length > 0 && dropTargetIndex !== null) {
      onMovePages(draggingIds, dropTargetIndex);
    }
    setDraggingIds([]);
    setDropTargetIndex(null);
  };

  const handleDragEnd = () => {
    setDraggingIds([]);
    setDropTargetIndex(null);
  };

  return (
    <aside className="w-56 shrink-0 bg-zinc-900/80 border-r border-zinc-800 flex flex-col overflow-hidden">
      {/* タブ切替（ページ一覧 / フォルダ内TIFF） */}
      <div className="h-9 px-2 border-b border-zinc-800 flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => setTab("pages")}
          className={`flex-1 h-6 rounded text-xs font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors ${
            tab === "pages"
              ? "bg-zinc-800 text-sky-300"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <Files className="w-3.5 h-3.5" />
          ページ ({pages.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("folder")}
          className={`flex-1 h-6 rounded text-xs font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors ${
            tab === "folder"
              ? "bg-zinc-800 text-sky-300"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <FileImage className="w-3.5 h-3.5" />
          フォルダ ({siblingFiles.length})
        </button>
      </div>

      {tab === "pages" ? (
        <div
          className="flex-1 overflow-y-auto px-2.5 py-2 space-y-2"
          onDragOver={(e) => {
            if (draggingIds.length > 0) e.preventDefault();
          }}
          onDrop={handleDrop}
        >
          {pages.map((page, index) => {
            const isCurrent = index === currentIndex;
            const isSelected = selectedIds.has(page.id);
            const isDragging = draggingIds.includes(page.id);
            const showTopBar = dropTargetIndex === index;
            const showBottomBar =
              index === pages.length - 1 && dropTargetIndex === pages.length;
            const isExternalSource =
              primaryFileName && page.sourceFileName !== primaryFileName;

            return (
              <div
                key={page.id}
                ref={(el) => {
                  if (el) itemRefs.current.set(page.id, el);
                  else itemRefs.current.delete(page.id);
                }}
                draggable
                onDragStart={(e) => handleDragStart(e, page)}
                onDragOver={(e) => handleDragOver(e, index)}
                onDragEnd={handleDragEnd}
                onClick={(e) => onSelectPage(index, e)}
                className={`group relative rounded-lg p-1.5 transition-all cursor-pointer ${
                  isCurrent
                    ? "bg-sky-500/20 ring-2 ring-sky-400"
                    : isSelected
                      ? "bg-sky-500/12 ring-1 ring-sky-400/60"
                      : "bg-zinc-950/60 hover:bg-zinc-800/70 ring-1 ring-zinc-800/90"
                } ${isDragging ? "opacity-40 scale-95" : ""}`}
              >
                {showTopBar && (
                  <div className="absolute -top-1.5 left-1 right-1 h-1 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)] z-10" />
                )}

                {/* サムネイル本体 */}
                <div className="relative w-full h-36 rounded bg-zinc-950 flex items-center justify-center overflow-hidden">
                  <img
                    src={getThumbImageUrl(page.sourceId, page.sourcePageIndex, 280)}
                    alt={`Page ${index + 1}`}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    className="max-w-[92%] max-h-[92%] object-contain shadow-md transition-transform duration-150"
                    style={{ transform: `rotate(${page.rotation}deg)` }}
                  />

                  {/* 左上グリップ */}
                  <div className="absolute top-1 left-1 opacity-0 group-hover:opacity-80 bg-zinc-900/80 rounded p-0.5 text-zinc-400">
                    <GripVertical className="w-3 h-3" />
                  </div>

                  {/* 右上ホバークイック操作 */}
                  <div className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 flex items-center gap-0.5 transition-opacity">
                    <button
                      type="button"
                      title="90°右回転"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRotatePage(page.id, 90);
                      }}
                      className="p-1 rounded bg-zinc-900/85 hover:bg-sky-600 text-zinc-200 cursor-pointer"
                    >
                      <RotateCw className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title="このページを削除"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeletePage(page.id);
                      }}
                      className="p-1 rounded bg-zinc-900/85 hover:bg-rose-600 text-zinc-200 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>

                  {/* 回転バッジ */}
                  {page.rotation !== 0 && (
                    <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded text-[10px] font-mono bg-amber-500/85 text-zinc-950 font-semibold">
                      {page.rotation}°
                    </span>
                  )}
                </div>

                {/* 下部ラベル */}
                <div className="mt-1.5 flex items-center justify-between gap-1 px-0.5">
                  <span
                    className={`text-xs font-mono font-semibold ${
                      isCurrent ? "text-sky-300" : "text-zinc-300"
                    }`}
                  >
                    P.{index + 1}
                  </span>
                  {isExternalSource ? (
                    <span
                      title={`結合元: ${page.sourceFileName} (元P.${page.sourcePageIndex + 1})`}
                      className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 truncate max-w-[120px]"
                    >
                      +{page.sourceFileName}
                    </span>
                  ) : (
                    <span className="text-[10px] text-zinc-500 font-mono">
                      {page.width}×{page.height}
                    </span>
                  )}
                </div>

                {showBottomBar && (
                  <div className="absolute -bottom-1.5 left-1 right-1 h-1 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)] z-10" />
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {siblingFiles.length === 0 ? (
            <div className="text-xs text-zinc-500 text-center py-8 px-2">
              同一フォルダに他のTIFFファイルはありません
            </div>
          ) : (
            siblingFiles.map((file) => {
              const isActive = file.path === currentFilePath;
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => onOpenSiblingFile(file.path)}
                  className={`w-full text-left px-2.5 py-2 rounded-md transition-colors cursor-pointer ${
                    isActive
                      ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-500/40"
                      : "text-zinc-300 hover:bg-zinc-800/80"
                  }`}
                >
                  <div className="text-xs font-medium truncate" title={file.name}>
                    {file.name}
                  </div>
                  <div className="text-[10px] text-zinc-500 font-mono mt-0.5">
                    {formatBytes(file.size)}
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </aside>
  );
};
