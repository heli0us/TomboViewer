import React, { useCallback, useEffect, useRef, useState } from "react";
import { FileImage, Files, GripVertical, Loader2, RefreshCw, RotateCw, Trash2 } from "lucide-react";
import { api, getThumbImageUrl } from "../api";
import { formatBytes, type PageItem, type SiblingFile } from "../types";

interface ThumbnailSidebarProps {
  pages: PageItem[];
  currentIndex: number;
  selectedIds: Set<string>;
  primaryFileName: string | null;
  currentFilePath: string | null;
  onSelectPage: (index: number, e?: React.MouseEvent) => void;
  onMovePages: (pageIds: string[], targetIndex: number) => void;
  onRotatePage: (pageId: string, delta: number) => void;
  onDeletePage: (pageId: string) => void;
  onOpenSiblingFile: (path: string) => void;
  onPageContextMenu: (e: React.MouseEvent, index: number) => void;
  onSiblingContextMenu: (e: React.MouseEvent, file: SiblingFile) => void;
}

interface PointerDragState {
  ids: string[];
  leadPage: PageItem;
  leadNumber: number;
  x: number;
  y: number;
  dropIndex: number;
}

export const ThumbnailSidebar: React.FC<ThumbnailSidebarProps> = ({
  pages,
  currentIndex,
  selectedIds,
  primaryFileName,
  currentFilePath,
  onSelectPage,
  onMovePages,
  onRotatePage,
  onDeletePage,
  onOpenSiblingFile,
  onPageContextMenu,
  onSiblingContextMenu,
}) => {
  const [tab, setTab] = useState<"pages" | "folder">("pages");
  const [dragState, setDragState] = useState<PointerDragState | null>(null);
  const [siblingFiles, setSiblingFiles] = useState<SiblingFile[]>([]);
  const [siblingTruncated, setSiblingTruncated] = useState(false);
  const [loadingSiblings, setLoadingSiblings] = useState(false);
  const loadedDirForPathRef = useRef<string | null>(null);

  const loadSiblings = useCallback(async (filePath: string) => {
    setLoadingSiblings(true);
    try {
      const res = await api.listSiblingFiles(filePath);
      setSiblingFiles(res.files);
      setSiblingTruncated(res.truncated);
      loadedDirForPathRef.current = filePath;
    } catch {
      setSiblingFiles([]);
      setSiblingTruncated(false);
    } finally {
      setLoadingSiblings(false);
    }
  }, []);

  // 「フォルダ」タブが開かれた時だけ非同期で遅延読み込み（大量ファイルフォルダでも開く/編集を一切重くしない）
  useEffect(() => {
    if (tab !== "folder") return;
    if (!currentFilePath) {
      setSiblingFiles([]);
      setSiblingTruncated(false);
      return;
    }
    if (loadedDirForPathRef.current !== currentFilePath) {
      loadSiblings(currentFilePath);
    }
  }, [tab, currentFilePath, loadSiblings]);

  const listRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const justDraggedRef = useRef(false);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const onMovePagesRef = useRef(onMovePages);
  onMovePagesRef.current = onMovePages;

  // 現在ページが変更されたらサムネイルを可視範囲内へスクロール（ドラッグ中は抑止）
  useEffect(() => {
    if (tab !== "pages" || dragState) return;
    const current = pages[currentIndex];
    if (!current) return;
    const el = itemRefs.current.get(current.id);
    if (el) {
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [currentIndex, pages, tab, dragState]);

  /** ポインターY座標から最も近い挿入境界インデックス (0..=pages.length) を計算 */
  const computeDropIndex = (clientY: number): number => {
    const list = pagesRef.current;
    for (let i = 0; i < list.length; i++) {
      const el = itemRefs.current.get(list[i].id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) {
        return i;
      }
    }
    return list.length;
  };

  /** HTML5 draggable に依存せず Tauri の外部ファイルドロップと完全両立する Pointer D&D */
  const handlePointerDown = (
    e: React.PointerEvent,
    page: PageItem,
    index: number
  ) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const ids = selectedIds.has(page.id)
      ? pages.filter((p) => selectedIds.has(p.id)).map((p) => p.id)
      : [page.id];

    let active = false;
    let latestDrop = index;
    let scrollRaf = 0;
    let pointerY = startY;

    const autoScroll = () => {
      if (!active) return;
      const container = listRef.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        const edge = 48;
        if (pointerY < rect.top + edge) {
          container.scrollTop -= 10;
          latestDrop = computeDropIndex(pointerY);
          setDragState((prev) => (prev ? { ...prev, dropIndex: latestDrop } : null));
        } else if (pointerY > rect.bottom - edge) {
          container.scrollTop += 10;
          latestDrop = computeDropIndex(pointerY);
          setDragState((prev) => (prev ? { ...prev, dropIndex: latestDrop } : null));
        }
      }
      scrollRaf = requestAnimationFrame(autoScroll);
    };

    const onMove = (ev: PointerEvent) => {
      pointerY = ev.clientY;
      if (!active) {
        const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
        if (dist < 6) return;
        active = true;
        justDraggedRef.current = true;
        document.body.style.cursor = "grabbing";
        scrollRaf = requestAnimationFrame(autoScroll);
      }
      latestDrop = computeDropIndex(ev.clientY);
      setDragState({
        ids,
        leadPage: page,
        leadNumber: index + 1,
        x: ev.clientX,
        y: ev.clientY,
        dropIndex: latestDrop,
      });
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey);
      cancelAnimationFrame(scrollRaf);
      document.body.style.cursor = "";
      setDragState(null);
      if (active) {
        window.setTimeout(() => {
          justDraggedRef.current = false;
        }, 60);
      }
    };

    const onUp = () => {
      const wasActive = active;
      const targetIdx = latestDrop;
      cleanup();
      if (wasActive) {
        onMovePagesRef.current(ids, targetIdx);
      }
    };

    const onCancel = () => cleanup();

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        active = false;
        cleanup();
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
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
          フォルダ
        </button>
      </div>

      {tab === "pages" ? (
        <div
          ref={listRef}
          className="flex-1 overflow-y-auto px-2.5 py-2 space-y-2 select-none"
        >
          {pages.map((page, index) => {
            const isCurrent = index === currentIndex;
            const isSelected = selectedIds.has(page.id);
            const isDragging = dragState?.ids.includes(page.id) ?? false;
            const showTopBar = dragState !== null && dragState.dropIndex === index;
            const showBottomBar =
              dragState !== null &&
              index === pages.length - 1 &&
              dragState.dropIndex === pages.length;
            const isExternalSource =
              primaryFileName && page.sourceFileName !== primaryFileName;

            return (
              <div
                key={page.id}
                ref={(el) => {
                  if (el) itemRefs.current.set(page.id, el);
                  else itemRefs.current.delete(page.id);
                }}
                onPointerDown={(e) => handlePointerDown(e, page, index)}
                onContextMenu={(e) => onPageContextMenu(e, index)}
                onClick={(e) => {
                  if (justDraggedRef.current) return;
                  onSelectPage(index, e);
                }}
                className={`group relative rounded-lg p-1.5 transition-all touch-none ${
                  dragState ? "cursor-grabbing" : "cursor-grab"
                } ${
                  isCurrent
                    ? "bg-sky-500/20 ring-2 ring-sky-400"
                    : isSelected
                      ? "bg-sky-500/12 ring-1 ring-sky-400/60"
                      : "bg-zinc-950/60 hover:bg-zinc-800/70 ring-1 ring-zinc-800/90"
                } ${isDragging ? "opacity-35 scale-95" : ""}`}
              >
                {showTopBar && (
                  <div className="absolute -top-1.5 left-1 right-1 h-1 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)] z-10 pointer-events-none" />
                )}

                {/* サムネイル本体 */}
                <div className="relative w-full h-36 rounded bg-zinc-950 flex items-center justify-center overflow-hidden">
                  <img
                    src={getThumbImageUrl(page.sourceId, page.sourcePageIndex, 280)}
                    alt={`Page ${index + 1}`}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    className="max-w-[92%] max-h-[92%] object-contain shadow-md transition-transform duration-150 pointer-events-none"
                    style={{ transform: `rotate(${page.rotation}deg)` }}
                  />

                  {/* 左上ドラッググリップ */}
                  <div className="absolute top-1 left-1 opacity-0 group-hover:opacity-85 bg-zinc-900/80 rounded p-0.5 text-zinc-400 pointer-events-none">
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
                    <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded text-[10px] font-mono bg-amber-500/85 text-zinc-950 font-semibold pointer-events-none">
                      {page.rotation}°
                    </span>
                  )}
                </div>

                {/* 下部ラベル */}
                <div className="mt-1.5 flex items-center justify-between gap-1 px-0.5 pointer-events-none">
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
                  <div className="absolute -bottom-1.5 left-1 right-1 h-1 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)] z-10 pointer-events-none" />
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex-1 flex flex-col overflow-hidden">
          {currentFilePath && (
            <div className="px-2.5 py-1.5 border-b border-zinc-800/80 flex items-center justify-between text-[11px] text-zinc-500">
              <span>
                {loadingSiblings
                  ? "読み込み中..."
                  : `${siblingFiles.length} 件${siblingTruncated ? "（先頭500件）" : ""}`}
              </span>
              <button
                type="button"
                disabled={loadingSiblings}
                onClick={() => loadSiblings(currentFilePath)}
                title="フォルダ一覧を更新"
                className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 cursor-pointer disabled:opacity-40"
              >
                <RefreshCw className={`w-3 h-3 ${loadingSiblings ? "animate-spin" : ""}`} />
              </button>
            </div>
          )}
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {loadingSiblings ? (
              <div className="flex items-center justify-center gap-2 text-xs text-zinc-400 py-8">
                <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                <span>フォルダを読み込み中...</span>
              </div>
            ) : siblingFiles.length === 0 ? (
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
                    onContextMenu={(e) => onSiblingContextMenu(e, file)}
                    className={`w-full text-left px-2.5 py-2 rounded-md transition-colors cursor-pointer ${
                      isActive
                        ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-500/40"
                        : "text-zinc-300 hover:bg-zinc-800/80"
                    }`}
                  >
                    <div className="text-xs font-medium truncate" title={file.name}>
                      {file.name}
                    </div>
                    {file.size != null && (
                      <div className="text-[10px] text-zinc-500 font-mono mt-0.5">
                        {formatBytes(file.size)}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ドラッグ中のカーソル追従フローティングプレビュー */}
      {dragState && (
        <div
          className="fixed z-60 pointer-events-none rounded-xl bg-zinc-900/95 border-2 border-sky-400 shadow-2xl p-1.5 flex items-center gap-2 backdrop-blur-md"
          style={{
            left: `${dragState.x + 14}px`,
            top: `${dragState.y + 14}px`,
          }}
        >
          <div className="w-10 h-12 rounded bg-zinc-950 flex items-center justify-center overflow-hidden">
            <img
              src={getThumbImageUrl(
                dragState.leadPage.sourceId,
                dragState.leadPage.sourcePageIndex,
                160
              )}
              alt=""
              className="max-w-full max-h-full object-contain"
              style={{ transform: `rotate(${dragState.leadPage.rotation}deg)` }}
            />
          </div>
          <div className="pr-2">
            <div className="text-xs font-semibold text-sky-300">
              {dragState.ids.length > 1
                ? `${dragState.ids.length} ページを移動`
                : `P.${dragState.leadNumber} を移動`}
            </div>
            <div className="text-[10px] text-zinc-400 font-mono">
              挿入位置: P.{Math.min(pages.length, dragState.dropIndex + 1)} の位置
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
