import React, { useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  CheckSquare,
  Copy,
  FilePlus2,
  GripVertical,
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
  onShiftSelected: (delta: -1 | 1) => void;
  onRotateSelected: (delta: number) => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onExtractSelected: () => void;
  onMergeAt: (insertIndex: number) => void;
  onReversePages: () => void;
  onPageContextMenu: (e: React.MouseEvent, index: number) => void;
}

interface GridDragState {
  ids: string[];
  leadPage: PageItem;
  leadNumber: number;
  x: number;
  y: number;
  dropIndex: number;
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
  onShiftSelected,
  onRotateSelected,
  onDuplicateSelected,
  onDeleteSelected,
  onExtractSelected,
  onMergeAt,
  onReversePages,
  onPageContextMenu,
}) => {
  const [cardWidth, setCardWidth] = useState(190);
  const [dragState, setDragState] = useState<GridDragState | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const justDraggedRef = useRef(false);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const onMovePagesRef = useRef(onMovePages);
  onMovePagesRef.current = onMovePages;

  /** グリッド上のポインター (x, y) から最も近い挿入インデックス (0..=pages.length) を計算 */
  const computeGridDropIndex = (clientX: number, clientY: number): number => {
    const list = pagesRef.current;
    let bestIndex = list.length;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let i = 0; i < list.length; i++) {
      const el = cardRefs.current.get(list[i].id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;

      // 行のズレを強めに重み付けして自然な行・列判定にする
      const dy = clientY - cy;
      const dx = clientX - cx;
      const score = dy * dy * 4 + dx * dx;
      if (score < bestScore) {
        bestScore = score;
        bestIndex = clientX > cx ? i + 1 : i;
      }
    }
    return bestIndex;
  };

  /** HTML5 draggable に依存せず Tauri 外部ファイルドロップと完全両立する Pointer D&D */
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
    let pointerX = startX;
    let pointerY = startY;
    let scrollRaf = 0;

    const autoScroll = () => {
      if (!active) return;
      const container = scrollRef.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        const edge = 56;
        if (pointerY < rect.top + edge) {
          container.scrollTop -= 12;
          latestDrop = computeGridDropIndex(pointerX, pointerY);
          setDragState((prev) => (prev ? { ...prev, dropIndex: latestDrop } : null));
        } else if (pointerY > rect.bottom - edge) {
          container.scrollTop += 12;
          latestDrop = computeGridDropIndex(pointerX, pointerY);
          setDragState((prev) => (prev ? { ...prev, dropIndex: latestDrop } : null));
        }
      }
      scrollRaf = requestAnimationFrame(autoScroll);
    };

    const onMove = (ev: PointerEvent) => {
      pointerX = ev.clientX;
      pointerY = ev.clientY;
      if (!active) {
        const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
        if (dist < 6) return;
        active = true;
        justDraggedRef.current = true;
        document.body.style.cursor = "grabbing";
        scrollRaf = requestAnimationFrame(autoScroll);
      }
      latestDrop = computeGridDropIndex(ev.clientX, ev.clientY);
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
          {pages.length >= 2 && (
            <SmallBtn
              onClick={onReversePages}
              title="全ページの並び順を反転（逆順スキャンの修正）"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-zinc-400" />
              全頁逆順
            </SmallBtn>
          )}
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
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-5 select-none">
        <div
          className="grid gap-4"
          style={{
            gridTemplateColumns: `repeat(auto-fill, minmax(${cardWidth}px, 1fr))`,
          }}
        >
          {pages.map((page, index) => {
            const isSelected = selectedIds.has(page.id);
            const isCurrent = index === currentIndex;
            const isDragging = dragState?.ids.includes(page.id) ?? false;
            const showLeftBar = dragState !== null && dragState.dropIndex === index;
            const showRightBar =
              dragState !== null &&
              index === pages.length - 1 &&
              dragState.dropIndex === pages.length;
            const isExternal =
              primaryFileName && page.sourceFileName !== primaryFileName;

            return (
              <div
                key={page.id}
                ref={(el) => {
                  if (el) cardRefs.current.set(page.id, el);
                  else cardRefs.current.delete(page.id);
                }}
                onPointerDown={(e) => handlePointerDown(e, page, index)}
                onContextMenu={(e) => onPageContextMenu(e, index)}
                onClick={(e) => {
                  if (justDraggedRef.current) return;
                  onSelectPage(index, e);
                }}
                onDoubleClick={() => onDoubleClickPage(index)}
                className={`group relative rounded-xl p-2.5 flex flex-col transition-all touch-none ${
                  dragState ? "cursor-grabbing" : "cursor-grab"
                } ${
                  isSelected
                    ? "bg-sky-500/18 ring-2 ring-sky-400 shadow-lg shadow-sky-950/50"
                    : "bg-zinc-900/80 hover:bg-zinc-800/85 ring-1 ring-zinc-800"
                } ${isCurrent && !isSelected ? "ring-1 ring-zinc-500" : ""} ${
                  isDragging ? "opacity-35 scale-95" : ""
                }`}
              >
                {showLeftBar && (
                  <div className="absolute top-2 bottom-2 -left-2.5 w-1.5 rounded-full bg-sky-400 shadow-[0_0_10px_rgba(56,189,248,0.95)] z-20 pointer-events-none" />
                )}

                {/* チェックインジケータ */}
                <div
                  className={`absolute top-3.5 left-3.5 z-10 w-5 h-5 rounded-md flex items-center justify-center text-[11px] font-bold transition-all pointer-events-none ${
                    isSelected
                      ? "bg-sky-500 text-zinc-950 shadow"
                      : "bg-zinc-900/75 text-zinc-400 opacity-0 group-hover:opacity-100 border border-zinc-600"
                  }`}
                >
                  {isSelected ? "✓" : index + 1}
                </div>

                {/* 右上ドラッグハンドル表示 */}
                <div className="absolute top-3.5 right-3.5 z-10 opacity-0 group-hover:opacity-80 bg-zinc-900/80 rounded p-0.5 text-zinc-400 pointer-events-none">
                  <GripVertical className="w-3.5 h-3.5" />
                </div>

                {/* サムネイル表示枠 */}
                <div
                  className="relative w-full rounded-lg bg-zinc-950/95 flex items-center justify-center overflow-hidden pointer-events-none"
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
                <div className="mt-2 flex items-center justify-between gap-1 px-0.5 pointer-events-none">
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
                  <div className="absolute top-2 bottom-2 -right-2.5 w-1.5 rounded-full bg-sky-400 shadow-[0_0_10px_rgba(56,189,248,0.95)] z-20 pointer-events-none" />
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
            選択中 — ドラッグで並び替え / Alt+矢印で前後移動 / ダブルクリックで拡大
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <ActionPill
              onClick={() => onShiftSelected(-1)}
              title="選択ページを1つ前へ移動 (Alt/Option+←)"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              前へ
            </ActionPill>
            <ActionPill
              onClick={() => onShiftSelected(1)}
              title="選択ページを1つ後ろへ移動 (Alt/Option+→)"
            >
              後へ
              <ArrowRight className="w-3.5 h-3.5" />
            </ActionPill>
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
              抽出保存
            </ActionPill>
            <ActionPill onClick={onDeleteSelected} accent="rose">
              <Trash2 className="w-3.5 h-3.5" />
              削除
            </ActionPill>
          </div>
        </div>
      )}

      {/* ドラッグ中のカーソル追従フローティングプレビュー */}
      {dragState && (
        <div
          className="fixed z-60 pointer-events-none rounded-xl bg-zinc-900/95 border-2 border-sky-400 shadow-2xl p-2 flex items-center gap-2.5 backdrop-blur-md"
          style={{
            left: `${dragState.x + 16}px`,
            top: `${dragState.y + 16}px`,
          }}
        >
          <div className="w-11 h-14 rounded bg-zinc-950 flex items-center justify-center overflow-hidden">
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
              ドロップ先: P.{Math.min(pages.length, dragState.dropIndex + 1)} 付近
            </div>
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
  title?: string;
  accent?: "default" | "amber" | "rose";
}> = ({ children, onClick, title, accent = "default" }) => {
  const cls =
    accent === "amber"
      ? "bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border-amber-500/30"
      : accent === "rose"
        ? "bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border-rose-500/30"
        : "bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border-zinc-700";
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`h-8 px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${cls}`}
    >
      {children}
    </button>
  );
};
