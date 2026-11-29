import React, { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, BookOpen, ChevronLeft, ChevronRight } from "lucide-react";
import type { PageItem, ReadingDirection } from "../types";
import { fitPageDimensions, PageCanvasImage } from "./PageCanvasImage";

interface SpreadViewerProps {
  pages: PageItem[];
  currentIndex: number;
  direction: ReadingDirection;
  coverSingle: boolean;
  onChangeDirection: (dir: ReadingDirection) => void;
  onToggleCoverSingle: () => void;
  onSelectIndex: (idx: number) => void;
  onPrevSpread: () => void;
  onNextSpread: () => void;
  onPageContextMenu: (e: React.MouseEvent, index: number) => void;
}

export const SpreadViewer: React.FC<SpreadViewerProps> = ({
  pages,
  currentIndex,
  direction,
  coverSingle,
  onChangeDirection,
  onToggleCoverSingle,
  onSelectIndex,
  onPrevSpread,
  onNextSpread,
  onPageContextMenu,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: 1000, height: 700 });
  const wheelCooldownRef = useRef(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewport({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 表示する見開きペアを決定
  let firstIdx = currentIndex;
  let secondIdx: number | null = null;

  if (coverSingle && currentIndex === 0) {
    firstIdx = 0;
    secondIdx = null;
  } else if (coverSingle) {
    // 1,2 / 3,4 / 5,6 ...
    firstIdx = currentIndex % 2 === 1 ? currentIndex : currentIndex - 1;
    secondIdx = firstIdx + 1 < pages.length ? firstIdx + 1 : null;
  } else {
    // 0,1 / 2,3 / 4,5 ...
    firstIdx = currentIndex - (currentIndex % 2);
    secondIdx = firstIdx + 1 < pages.length ? firstIdx + 1 : null;
  }

  const pairIndices =
    secondIdx !== null
      ? direction === "rtl"
        ? [secondIdx, firstIdx]
        : [firstIdx, secondIdx]
      : [firstIdx];

  const boxW =
    pairIndices.length === 2
      ? Math.max(180, (viewport.width - 96) / 2)
      : Math.max(240, viewport.width - 96);
  const boxH = Math.max(200, viewport.height - 92);

  const handleWheel = (e: React.WheelEvent) => {
    const now = performance.now();
    if (now - wheelCooldownRef.current < 160) return;
    if (Math.abs(e.deltaY) >= 18) {
      wheelCooldownRef.current = now;
      if (e.deltaY > 0) onNextSpread();
      else onPrevSpread();
    }
  };

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      className="relative flex-1 overflow-hidden viewer-canvas-bg flex flex-col items-center justify-center"
    >
      {/* 上部見開きコントロールバー */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 px-3 py-1 rounded-full bg-zinc-900/85 border border-zinc-700/70 backdrop-blur-md text-xs">
        <button
          type="button"
          onClick={() => onChangeDirection(direction === "ltr" ? "rtl" : "ltr")}
          className="flex items-center gap-1.5 text-zinc-200 hover:text-sky-300 cursor-pointer"
          title="見開きの綴じ方向を切り替え"
        >
          <ArrowLeftRight className="w-3.5 h-3.5 text-sky-400" />
          <span>{direction === "ltr" ? "左綴じ (L→R)" : "右綴じ (R→L)"}</span>
        </button>
        <span className="text-zinc-600">|</span>
        <button
          type="button"
          onClick={onToggleCoverSingle}
          className={`flex items-center gap-1 cursor-pointer transition-colors ${
            coverSingle ? "text-sky-300" : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>表紙を単独表示</span>
        </button>
      </div>

      {/* 見開きページ表示エリア */}
      <div className="flex items-center justify-center gap-3 px-12">
        {pairIndices.map((idx) => {
          const p = pages[idx];
          if (!p) return null;
          const dims = fitPageDimensions(p, boxW, boxH);
          const isCurrent = idx === currentIndex;
          return (
            <div
              key={p.id}
              onClick={() => onSelectIndex(idx)}
              onContextMenu={(e) => onPageContextMenu(e, idx)}
              className={`relative cursor-pointer transition-all rounded-[3px] ${
                isCurrent ? "ring-2 ring-sky-400/90" : "ring-1 ring-white/10 hover:ring-white/30"
              }`}
            >
              <PageCanvasImage
                page={p}
                displayWidth={dims.width}
                displayHeight={dims.height}
                className="page-paper-shadow"
              />
              <div className="absolute bottom-2 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-zinc-950/75 text-[11px] font-mono text-zinc-200">
                P.{idx + 1}
              </div>
            </div>
          );
        })}
      </div>

      {/* ナビゲーションボタン */}
      {firstIdx > 0 && (
        <button
          type="button"
          onClick={direction === "rtl" ? onNextSpread : onPrevSpread}
          className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-14 rounded-xl bg-zinc-900/70 hover:bg-zinc-800 border border-zinc-700/60 text-zinc-200 flex items-center justify-center opacity-50 hover:opacity-100 transition-all cursor-pointer"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>
      )}
      {(secondIdx ?? firstIdx) < pages.length - 1 && (
        <button
          type="button"
          onClick={direction === "rtl" ? onPrevSpread : onNextSpread}
          className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-14 rounded-xl bg-zinc-900/70 hover:bg-zinc-800 border border-zinc-700/60 text-zinc-200 flex items-center justify-center opacity-50 hover:opacity-100 transition-all cursor-pointer"
        >
          <ChevronRight className="w-6 h-6" />
        </button>
      )}
    </div>
  );
};
