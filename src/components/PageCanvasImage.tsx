import React, { useEffect, useState } from "react";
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
 * フル表示時はサムネイルを即座に背景プレースホルダー表示しつつフル解像度を重ねるためチラつきゼロ。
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
    const fullUrl = getPageImageUrl(page.sourceId, page.sourcePageIndex);
    const thumbUrl = getThumbImageUrl(page.sourceId, page.sourcePageIndex, thumbSize);
    const [fullLoadedUrl, setFullLoadedUrl] = useState<string | null>(null);

    useEffect(() => {
      if (thumbOnly) return;
      // 既にブラウザキャッシュ済みの場合は即座にロード完了になる
      setFullLoadedUrl((prev) => (prev === fullUrl ? prev : null));
    }, [fullUrl, thumbOnly]);

    const swapped = page.rotation % 180 === 90;
    const innerWidth = swapped ? displayHeight : displayWidth;
    const innerHeight = swapped ? displayWidth : displayHeight;

    const isFullReady = !thumbOnly && fullLoadedUrl === fullUrl;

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
              className="absolute inset-0 w-full h-full object-contain block pointer-events-none"
              style={{
                opacity: isFullReady ? 1 : 0,
              }}
            />
          )}
        </div>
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
