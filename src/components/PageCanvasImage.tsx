import React, { useEffect, useState } from "react";
import { AlertCircle, Loader2, RefreshCw } from "lucide-react";
import { getPageImageUrl, getThumbImageUrl } from "../api";
import { getDisplayDimensions, type PageItem } from "../types";

interface PageCanvasImageProps {
  page: PageItem;
  /** 回転後の表示幅 (px) */
  displayWidth: number;
  /** 回転後の表示高さ (px) */
  displayHeight: number;
  /** サムネイル専用モードにするか */
  thumbOnly?: boolean;
  thumbSize?: number;
  className?: string;
}

/**
 * 回転 (0/90/180/270) を 0ms で正確に描画する画像コンポーネント。
 * フル表示時はサムネイルを即座に背景プレースホルダー表示しつつフル解像度を重ね、
 * 読み込み中のみ上品なローディング表示を出し、エラー時は再試行UIへ切り替えて無限ロードを防ぐ。
 */
export const PageCanvasImage: React.FC<PageCanvasImageProps> = React.memo(
  ({
    page,
    displayWidth,
    displayHeight,
    thumbOnly = false,
    thumbSize = 360,
    className = "",
  }) => {
    const [retryCount, setRetryCount] = useState(0);
    const baseFullUrl = getPageImageUrl(page.sourceId, page.sourcePageIndex);
    const fullUrl =
      retryCount > 0
        ? `${baseFullUrl}${baseFullUrl.includes("?") ? "&" : "?"}r=${retryCount}`
        : baseFullUrl;
    const thumbUrl = getThumbImageUrl(page.sourceId, page.sourcePageIndex, thumbSize);

    const [fullLoadedUrl, setFullLoadedUrl] = useState<string | null>(null);
    const [fullErrorUrl, setFullErrorUrl] = useState<string | null>(null);
    const [thumbLoadedUrl, setThumbLoadedUrl] = useState<string | null>(null);
    const [showSpinner, setShowSpinner] = useState(false);

    useEffect(() => {
      setRetryCount(0);
    }, [page.sourceId, page.sourcePageIndex]);

    useEffect(() => {
      if (thumbOnly) return;
      setFullLoadedUrl((prev) => (prev === fullUrl ? prev : null));
      setFullErrorUrl((prev) => (prev === fullUrl ? prev : null));
    }, [fullUrl, thumbOnly]);

    useEffect(() => {
      setThumbLoadedUrl((prev) => (prev === thumbUrl ? prev : null));
    }, [thumbUrl]);

    const isFullReady = !thumbOnly && fullLoadedUrl === fullUrl;
    const isFullError = !thumbOnly && fullErrorUrl === fullUrl;
    const isThumbReady = thumbLoadedUrl === thumbUrl;

    // 80ms以内にキャッシュから即表示できた場合はスピナーを出さずチラつきを防止
    useEffect(() => {
      if (thumbOnly || isFullReady || isFullError) {
        setShowSpinner(false);
        return;
      }
      const timer = window.setTimeout(() => setShowSpinner(true), 80);
      return () => window.clearTimeout(timer);
    }, [thumbOnly, isFullReady, isFullError, fullUrl]);

    const swapped = page.rotation % 180 === 90;
    const innerWidth = swapped ? displayHeight : displayWidth;
    const innerHeight = swapped ? displayWidth : displayHeight;

    return (
      <div
        className={`relative overflow-hidden bg-white select-none ${className}`}
        style={{
          width: `${Math.max(1, Math.round(displayWidth))}px`,
          height: `${Math.max(1, Math.round(displayHeight))}px`,
        }}
      >
        <div
          className="absolute top-1/2 left-1/2 flex items-center justify-center"
          style={{
            width: `${Math.max(1, Math.round(innerWidth))}px`,
            height: `${Math.max(1, Math.round(innerHeight))}px`,
            transform: `translate(-50%, -50%) rotate(${page.rotation}deg)`,
            transformOrigin: "center center",
          }}
        >
          {/* 即時表示用サムネイル（thumbOnly時はこれが本体） */}
          <img
            src={thumbUrl}
            alt={`Page ${page.sourcePageIndex + 1}`}
            draggable={false}
            loading="lazy"
            decoding="async"
            onLoad={() => setThumbLoadedUrl(thumbUrl)}
            className="w-full h-full object-contain block pointer-events-none"
            style={{
              opacity: isFullReady ? 0 : 1,
            }}
          />

          {/* フル解像度レイヤー */}
          {!thumbOnly && (
            <img
              src={fullUrl}
              alt={`Page ${page.sourcePageIndex + 1}`}
              draggable={false}
              decoding="async"
              onLoad={() => setFullLoadedUrl(fullUrl)}
              onError={() => setFullErrorUrl(fullUrl)}
              className="absolute inset-0 w-full h-full object-contain block pointer-events-none"
              style={{
                opacity: isFullReady ? 1 : 0,
              }}
            />
          )}
        </div>

        {/* 読み込みエラー表示（無限スピナーを防止し再試行を可能に） */}
        {isFullError && (
          <div className="absolute inset-0 bg-zinc-900/65 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="px-4 py-3 rounded-xl bg-zinc-900/95 border border-rose-500/40 text-zinc-100 shadow-xl flex flex-col items-center gap-2 text-xs">
              <div className="flex items-center gap-1.5 text-rose-300 font-medium">
                <AlertCircle className="w-4 h-4" />
                <span>画像の読み込みに失敗しました</span>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setRetryCount((c) => c + 1);
                }}
                className="h-7 px-3 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-100 flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                再試行
              </button>
            </div>
          </div>
        )}

        {/* 初回読み込み中インジケータ（サムネイル未着時は中央、到着後は右下に控えめ表示） */}
        {showSpinner && !isFullReady && !isFullError && (
          isThumbReady ? (
            <div className="absolute bottom-2.5 right-2.5 px-2 py-1 rounded-full bg-zinc-900/75 text-zinc-100 backdrop-blur-sm flex items-center gap-1.5 text-[11px] pointer-events-none shadow-md">
              <Loader2 className="w-3 h-3 animate-spin text-sky-400" />
              <span>読み込み中...</span>
            </div>
          ) : (
            <div className="absolute inset-0 bg-zinc-900/15 backdrop-blur-[1px] flex items-center justify-center pointer-events-none">
              <div className="px-3.5 py-2 rounded-xl bg-zinc-900/85 border border-zinc-700/80 text-zinc-100 shadow-lg flex items-center gap-2 text-xs backdrop-blur-md">
                <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                <span>読み込み中...</span>
              </div>
            </div>
          )
        )}
      </div>
    );
  }
);

PageCanvasImage.displayName = "PageCanvasImage";

/** 指定ボックスに収まる回転後サイズを計算 */
export function fitPageDimensions(
  page: PageItem,
  boxWidth: number,
  boxHeight: number
): { width: number; height: number } {
  const { width: pw, height: ph } = getDisplayDimensions(page);
  if (pw <= 0 || ph <= 0 || boxWidth <= 0 || boxHeight <= 0) {
    return { width: 100, height: 140 };
  }
  const scale = Math.min(boxWidth / pw, boxHeight / ph);
  return {
    width: pw * scale,
    height: ph * scale,
  };
}
