import React, { useState } from "react";
import {
  CheckSquare,
  Copy,
  FilePlus2,
  RotateCcw,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { getThumbImageUrl } from "../api";
import type { PageItem } from "../types";

interface GridEditorProps {
  pages: PageItem[];
  currentIndex: number;
  selectedIds: Set<string>;
  primaryFileName: string | null;
  onSelectPage: (index: number, e?: React.MouseEvent) => void;
  onDoubleClickPage: (index: number) => void;
  onSelectPreset: (mode: "all" | "none" | "odd" | "even" | "invert") => void;
  onMovePages: (pageIds: string[], targetIndex: number) => void;
  onRotateSelected: (delta: number) => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onExtractSelected: () => void;
  onMergeAt: (insertIndex: number) => void;
}

export const GridEditor: React.FC<GridEditorProps> = ({
  pages,
  currentIndex,
  selectedIds,
  primaryFileName,
  onSelectPage,
  onDoubleClickPage,
  onSelectPreset,
  onMovePages,
  onRotateSelected,
  onDuplicateSelected,
  onDeleteSelected,
  onExtractSelected,
  onMergeAt,
}) => {
  const [cardWidth, setCardWidth] = useState(190);
  const [draggingIds, setDraggingIds] = useState<string[]>([]);
  const [dropIndex, setDropIndex] = useState<number | null>(null);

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
    const after = e.clientX > rect.left + rect.width / 2;
    setDropIndex(after ? index + 1 : index);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (draggingIds.length > 0 && dropIndex !== null) {
      onMovePages(draggingIds, dropIndex);
    }
    setDraggingIds([]);
    setDropIndex(null);
  };

  const handleDragEnd = () => {
    setDraggingIds([]);
    setDropIndex(null);
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden viewer-canvas-bg">
      {/* グリッド上部サブバー（選択プリセット・一括編集・サムネイルサイズ） */}
      <div className="shrink-0 min-h-11 px-4 py-1.5 bg-zinc-900/90 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-xs text-zinc-400 mr-1 flex items-center gap-1">
            <CheckSquare className="w-3.5 h-3.5 text-sky-400" />
            選択 ({selectedIds.size}/{pages.length}):
          </span>
          <SmallBtn onClick={() => onSelectPreset("all")}>全選択</SmallBtn>
          <SmallBtn onClick={() => onSelectPreset("odd")}>奇数頁</SmallBtn>
          <SmallBtn onClick={() => onSelectPreset("even")}>偶数頁</SmallBtn>
          <SmallBtn onClick={() => onSelectPreset("invert")}>反転</SmallBtn>
          <SmallBtn onClick={() => onSelectPreset("none")}>解除</SmallBtn>

          <div className="h-4 w-px bg-zinc-700 mx-1" />

          <SmallBtn
            onClick={() => onMergeAt(currentIndex + 1)}
            title="現在選択中のページの直後に別のTIFFファイルを挿入結合"
          >
            <FilePlus2 className="w-3.5 h-3.5 text-emerald-400" />
            P.{currentIndex + 1}の後に別TIFF挿入
          </SmallBtn>
        </div>

        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-400" />
          <input
            type="range"
            min={130}
            max={300}
            step={10}
            value={cardWidth}
            onChange={(e) => setCardWidth(Number(e.target.value))}
            className="w-24 accent-sky-500 cursor-pointer"
            title="サムネイルサイズ"
          />
        </div>
      </div>

      {/* グリッド本体 */}
      <div
        className="flex-1 overflow-y-auto p-5"
        onDragOver={(e) => {
          if (draggingIds.length > 0) e.preventDefault();
        }}
        onDrop={handleDrop}
      >
        <div
          className="grid gap-4"
          style={{
            gridTemplateColumns: `repeat(auto-fill, minmax(${cardWidth}px, 1fr))`,
          }}
        >
          {pages.map((page, index) => {
            const isSelected = selectedIds.has(page.id);
            const isCurrent = index === currentIndex;
            const isDragging = draggingIds.includes(page.id);
            const showLeftBar = dropIndex === index;
            const showRightBar =
              index === pages.length - 1 && dropIndex === pages.length;
            const isExternal =
              primaryFileName && page.sourceFileName !== primaryFileName;

            return (
              <div
                key={page.id}
                draggable
                onDragStart={(e) => handleDragStart(e, page)}
                onDragOver={(e) => handleDragOver(e, index)}
                onDragEnd={handleDragEnd}
                onClick={(e) => onSelectPage(index, e)}
                onDoubleClick={() => onDoubleClickPage(index)}
                className={`group relative rounded-xl p-2.5 flex flex-col transition-all cursor-pointer ${
                  isSelected
                    ? "bg-sky-500/18 ring-2 ring-sky-400 shadow-lg shadow-sky-950/50"
                    : "bg-zinc-900/80 hover:bg-zinc-800/85 ring-1 ring-zinc-800"
                } ${isCurrent && !isSelected ? "ring-1 ring-zinc-500" : ""} ${
                  isDragging ? "opacity-35 scale-95" : ""
                }`}
              >
                {showLeftBar && (
                  <div className="absolute top-2 bottom-2 -left-2.5 w-1.5 rounded-full bg-sky-400 shadow-[0_0_10px_rgba(56,189,248,0.95)] z-20" />
                )}

                {/* チェックインジケータ */}
                <div
                  className={`absolute top-3.5 left-3.5 z-10 w-5 h-5 rounded-md flex items-center justify-center text-[11px] font-bold transition-all ${
                    isSelected
                      ? "bg-sky-500 text-zinc-950 shadow"
                      : "bg-zinc-900/75 text-zinc-400 opacity-0 group-hover:opacity-100 border border-zinc-600"
                  }`}
                >
                  {isSelected ? "✓" : index + 1}
                </div>

                {/* サムネイル表示枠 */}
                <div
                  className="relative w-full rounded-lg bg-zinc-950/95 flex items-center justify-center overflow-hidden"
                  style={{ height: `${Math.round(cardWidth * 1.18)}px` }}
                >
                  <img
                    src={getThumbImageUrl(page.sourceId, page.sourcePageIndex, 380)}
                    alt={`Page ${index + 1}`}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    className="max-w-[92%] max-h-[92%] object-contain shadow-md transition-transform duration-150"
                    style={{ transform: `rotate(${page.rotation}deg)` }}
                  />
                  {page.rotation !== 0 && (
                    <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-amber-500/90 text-zinc-950 text-[10px] font-mono font-bold">
                      {page.rotation}°
                    </span>
                  )}
                </div>

                {/* フッター情報 */}
                <div className="mt-2 flex items-center justify-between gap-1 px-0.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-mono font-semibold text-zinc-100">
                      P.{index + 1}
                    </span>
                    {isExternal && (
                      <span
                        className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 truncate"
                        title={`結合元: ${page.sourceFileName}`}
                      >
                        +{page.sourceFileName}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                    {page.width}×{page.height}
                  </span>
                </div>

                {showRightBar && (
                  <div className="absolute top-2 bottom-2 -right-2.5 w-1.5 rounded-full bg-sky-400 shadow-[0_0_10px_rgba(56,189,248,0.95)] z-20" />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 選択中フローティング一括アクションバー */}
      {selectedIds.size > 0 && (
        <div className="shrink-0 px-4 py-2 bg-zinc-900/95 border-t border-zinc-800 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-zinc-300">
            <span className="font-semibold text-sky-300">{selectedIds.size} ページ</span>{" "}
            選択中 — ドラッグ＆ドロップで並び替え、ダブルクリックで拡大表示
          </div>
          <div className="flex items-center gap-1.5">
            <ActionPill onClick={() => onRotateSelected(-90)}>
              <RotateCcw className="w-3.5 h-3.5" />
              左回転
            </ActionPill>
            <ActionPill onClick={() => onRotateSelected(90)}>
              <RotateCw className="w-3.5 h-3.5" />
              右回転
            </ActionPill>
            <ActionPill onClick={onDuplicateSelected}>
              <Copy className="w-3.5 h-3.5" />
              複製
            </ActionPill>
            <ActionPill onClick={onExtractSelected} accent="amber">
              <Scissors className="w-3.5 h-3.5" />
              選択頁を抽出保存
            </ActionPill>
            <ActionPill onClick={onDeleteSelected} accent="rose">
              <Trash2 className="w-3.5 h-3.5" />
              削除
            </ActionPill>
          </div>
        </div>
      )}
    </div>
  );
};

const SmallBtn: React.FC<{
  children: React.ReactNode;
  onClick: () => void;
  title?: string;
}> = ({ children, onClick, title }) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    className="h-7 px-2 rounded-md text-xs bg-zinc-800/80 hover:bg-zinc-700 text-zinc-200 flex items-center gap-1 transition-colors cursor-pointer"
  >
    {children}
  </button>
);

const ActionPill: React.FC<{
  children: React.ReactNode;
  onClick: () => void;
  accent?: "default" | "amber" | "rose";
}> = ({ children, onClick, accent = "default" }) => {
  const cls =
    accent === "amber"
      ? "bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border-amber-500/30"
      : accent === "rose"
        ? "bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border-rose-500/30"
        : "bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border-zinc-700";
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-8 px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${cls}`}
    >
      {children}
    </button>
  );
};
