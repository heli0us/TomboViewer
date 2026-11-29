import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { getDisplayDimensions, type PageItem, type ZoomMode } from "../types";
import { PageCanvasImage } from "./PageCanvasImage";

interface SingleViewerProps {
  page: PageItem;
  pageIndex: number;
  totalPages: number;
  zoomMode: ZoomMode;
  zoomScale: number;
  onChangeZoom: (mode: ZoomMode, scale?: number) => void;
  onPrevPage: () => void;
  onNextPage: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

export const SingleViewer: React.FC<SingleViewerProps> = ({
  page,
  pageIndex,
  totalPages,
  zoomMode,
  zoomScale,
  onChangeZoom,
  onPrevPage,
  onNextPage,
  onContextMenu,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: 900, height: 700 });
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const wheelCooldownRef = useRef(0);

  // ビューポートサイズ監視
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

  // ページ切替やフィット変更時にパンをリセット
  useEffect(() => {
    setPan({ x: 0, y: 0 });
  }, [page.id, zoomMode]);

  const { width: natW, height: natH } = getDisplayDimensions(page);
  const padX = 48;
  const padY = 40;
  const availW = Math.max(200, viewport.width - padX);
  const availH = Math.max(200, viewport.height - padY);

  let effectiveScale = zoomScale;
  if (zoomMode === "fit") {
    effectiveScale = Math.min(availW / natW, availH / natH);
  } else if (zoomMode === "width") {
    effectiveScale = availW / natW;
  }

  const displayW = natW * effectiveScale;
  const displayH = natH * effectiveScale;
  const canPan = displayW > viewport.width - 8 || displayH > viewport.height - 8;

  // マウスホイール: Ctrl/Cmd+ホイールでスムーズズーム、フィット時は高速ページめくり、拡大時はスクロール/パン
  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      const next = Math.min(8, Math.max(0.1, effectiveScale * factor));
      onChangeZoom("custom", next);
      return;
    }

    if (canPan) {
      e.preventDefault();
      setPan((prev) => ({
        x: clampPan(prev.x - e.deltaX, displayW, viewport.width),
        y: clampPan(prev.y - e.deltaY, displayH, viewport.height),
      }));
      return;
    }

    // 全体表示時はホイールでサクサクページ送り（適度なクールダウンで暴走防止）
    const now = performance.now();
    if (now - wheelCooldownRef.current < 130) return;
    if (Math.abs(e.deltaY) >= 18) {
      wheelCooldownRef.current = now;
      if (e.deltaY > 0) onNextPage();
      else onPrevPage();
    }
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 || !canPan) return;
    setIsDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setPan({
      x: clampPan(dragStartRef.current.panX + dx, displayW, viewport.width),
      y: clampPan(dragStartRef.current.panY + dy, displayH, viewport.height),
    });
  };

  const handleMouseUp = () => setIsDragging(false);

  const handleDoubleClick = () => {
    if (zoomMode === "fit") {
      onChangeZoom("custom", Math.max(effectiveScale * 1.8, 1.0));
    } else {
      onChangeZoom("fit");
    }
  };

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onDoubleClick={handleDoubleClick}
      onContextMenu={onContextMenu}
      className={`relative flex-1 overflow-hidden viewer-canvas-bg flex items-center justify-center ${
        canPan ? (isDragging ? "cursor-grabbing" : "cursor-grab") : "cursor-default"
      }`}
    >
      {/* ページ本体 */}
      <div
        className="will-change-transform"
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
        }}
      >
        <PageCanvasImage
          page={page}
          displayWidth={displayW}
          displayHeight={displayH}
          className="page-paper-shadow rounded-[2px]"
        />
      </div>

      {/* 前ページナビゲーションボタン */}
      {pageIndex > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPrevPage();
          }}
          title="前のページ (← / K)"
          className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-14 rounded-xl bg-zinc-900/65 hover:bg-zinc-800/95 border border-zinc-700/60 text-zinc-200 hover:text-zinc-100 flex items-center justify-center opacity-40 hover:opacity-100 transition-all cursor-pointer backdrop-blur-sm"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>
      )}

      {/* 次ページナビゲーションボタン */}
      {pageIndex < totalPages - 1 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onNextPage();
          }}
          title="次のページ (→ / J / Space)"
          className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-14 rounded-xl bg-zinc-900/65 hover:bg-zinc-800/95 border border-zinc-700/60 text-zinc-200 hover:text-zinc-100 flex items-center justify-center opacity-40 hover:opacity-100 transition-all cursor-pointer backdrop-blur-sm"
        >
          <ChevronRight className="w-6 h-6" />
        </button>
      )}

      {/* ページ番号フローティングピル */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-zinc-900/80 border border-zinc-700/70 text-xs font-mono text-zinc-200 backdrop-blur-md pointer-events-none flex items-center gap-2">
        <span>
          {pageIndex + 1} / {totalPages}
        </span>
        <span className="text-zinc-500">•</span>
        <span className="text-zinc-400">{Math.round(effectiveScale * 100)}%</span>
        {page.rotation !== 0 && (
          <>
            <span className="text-zinc-500">•</span>
            <span className="text-amber-300">{page.rotation}°</span>
          </>
        )}
      </div>
    </div>
  );
};

function clampPan(value: number, contentSize: number, viewportSize: number): number {
  const maxOffset = Math.max(0, (contentSize - viewportSize) / 2 + 64);
  return Math.max(-maxOffset, Math.min(maxOffset, value));
}
