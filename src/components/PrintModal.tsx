import React, { useMemo, useState } from "react";
import { Loader2, Printer, X } from "lucide-react";
import { getPageImageUrl, getThumbImageUrl } from "../api";
import type { DocumentSnapshot, PageItem } from "../types";

export type PaperSize = "A4" | "A3" | "B5" | "Letter";
export type PaperOrientation = "portrait" | "landscape";
export type PrintMargin = "normal" | "narrow" | "none";

export interface PreparedPrintJob {
  pages: {
    id: string;
    pageNumber: number;
    blobUrl: string;
  }[];
  paperSize: PaperSize;
  orientation: PaperOrientation;
  margin: PrintMargin;
  showPageNumber: boolean;
}

interface PrintModalProps {
  doc: DocumentSnapshot;
  currentIndex: number;
  selectedIds: string[];
  onClose: () => void;
  onStartPrint: (job: PreparedPrintJob) => Promise<void>;
}

const PAPER_SIZES: { value: PaperSize; label: string; mm: string }[] = [
  { value: "A4", label: "A4", mm: "210 × 297 mm" },
  { value: "A3", label: "A3", mm: "297 × 420 mm" },
  { value: "B5", label: "B5", mm: "182 × 257 mm" },
  { value: "Letter", label: "Letter", mm: "216 × 279 mm" },
];

/** "1-3, 5, 8-10" のような範囲文字列を 0始まりの重複なしインデックス配列へパース */
function parsePageRanges(input: string, total: number): number[] {
  const result = new Set<number>();
  const parts = input.split(/[,、\s]+/).filter(Boolean);
  for (const part of parts) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) continue;
    const start = Math.max(1, Math.min(total, parseInt(m[1], 10)));
    const end = m[2] ? Math.max(1, Math.min(total, parseInt(m[2], 10))) : start;
    const lo = Math.min(start, end);
    const hi = Math.max(start, end);
    for (let p = lo; p <= hi; p++) {
      result.add(p - 1);
    }
  }
  return Array.from(result).sort((a, b) => a - b);
}

export const PrintModal: React.FC<PrintModalProps> = ({
  doc,
  currentIndex,
  selectedIds,
  onClose,
  onStartPrint,
}) => {
  const [scope, setScope] = useState<"all" | "current" | "selected" | "custom">(
    selectedIds.length > 1 ? "selected" : "all"
  );
  const [customRange, setCustomRange] = useState(
    doc.pages.length > 1 ? `1-${doc.pages.length}` : "1"
  );
  const [paperSize, setPaperSize] = useState<PaperSize>("A4");

  // 初期向きは最初のページの縦横に自動合わせ
  const firstPage = doc.pages[currentIndex] ?? doc.pages[0];
  const initialLandscape = firstPage
    ? (firstPage.rotation % 180 === 90
        ? firstPage.height > firstPage.width
        : firstPage.width > firstPage.height)
    : false;
  const [orientation, setOrientation] = useState<PaperOrientation>(
    initialLandscape ? "landscape" : "portrait"
  );
  const [margin, setMargin] = useState<PrintMargin>("normal");
  const [showPageNumber, setShowPageNumber] = useState(false);

  const [preparing, setPreparing] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const targetEntries = useMemo(() => {
    const selectedSet = new Set(selectedIds);
    const entries: { page: PageItem; pageNumber: number }[] = [];
    if (scope === "all") {
      doc.pages.forEach((p, idx) => entries.push({ page: p, pageNumber: idx + 1 }));
    } else if (scope === "current") {
      const p = doc.pages[currentIndex];
      if (p) entries.push({ page: p, pageNumber: currentIndex + 1 });
    } else if (scope === "selected") {
      doc.pages.forEach((p, idx) => {
        if (selectedSet.has(p.id)) entries.push({ page: p, pageNumber: idx + 1 });
      });
    } else {
      const indices = parsePageRanges(customRange, doc.pages.length);
      indices.forEach((idx) => {
        const p = doc.pages[idx];
        if (p) entries.push({ page: p, pageNumber: idx + 1 });
      });
    }
    return entries;
  }, [scope, customRange, doc.pages, currentIndex, selectedIds]);

  const handlePrint = async () => {
    if (targetEntries.length === 0) return;
    setPreparing(true);
    setErrorMsg(null);
    setProgress({ done: 0, total: targetEntries.length });

    const createdUrls: string[] = [];
    try {
      const prepared: PreparedPrintJob["pages"] = new Array(targetEntries.length);
      let completed = 0;

      // 4並列で回転適用済みフル解像度PNGをプリロード＆デコード完了させて白紙印刷を防止
      const concurrency = 4;
      let cursor = 0;

      const worker = async () => {
        while (cursor < targetEntries.length) {
          const i = cursor++;
          const { page, pageNumber } = targetEntries[i];
          const url = getPageImageUrl(page.sourceId, page.sourcePageIndex, page.rotation);
          const res = await fetch(url);
          if (!res.ok) {
            throw new Error(`P.${pageNumber} の読み込みに失敗しました (${res.status})`);
          }
          const blob = await res.blob();
          const blobUrl = URL.createObjectURL(blob);
          createdUrls.push(blobUrl);

          // ブラウザ側デコードまで事前完了させる
          const img = new Image();
          img.src = blobUrl;
          await img.decode().catch(() => {});

          prepared[i] = {
            id: `${page.id}-${i}`,
            pageNumber,
            blobUrl,
          };
          completed += 1;
          setProgress({ done: completed, total: targetEntries.length });
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, targetEntries.length) }, () => worker())
      );

      await onStartPrint({
        pages: prepared,
        paperSize,
        orientation,
        margin,
        showPageNumber,
      });
      onClose();
    } catch (err) {
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
      setErrorMsg(String(err));
    } finally {
      setPreparing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4 no-print"
      onClick={() => !preparing && onClose()}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-zinc-900 border border-zinc-700/80 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <Printer className="w-4 h-4 text-sky-400" />
            マルチページ TIFF 印刷
          </h2>
          <button
            type="button"
            disabled={preparing}
            onClick={onClose}
            className="p-1 rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer disabled:opacity-30"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* 印刷対象ページ */}
          <div>
            <div className="text-xs font-medium text-zinc-300 mb-2">印刷するページ</div>
            <div className="grid grid-cols-4 gap-1.5 bg-zinc-950 p-1 rounded-lg border border-zinc-800">
              <ScopeTab active={scope === "all"} onClick={() => setScope("all")}>
                全頁 ({doc.pages.length})
              </ScopeTab>
              <ScopeTab active={scope === "current"} onClick={() => setScope("current")}>
                現在頁 (P.{currentIndex + 1})
              </ScopeTab>
              <ScopeTab
                active={scope === "selected"}
                onClick={() => setScope("selected")}
                disabled={selectedIds.length === 0}
              >
                選択頁 ({selectedIds.length})
              </ScopeTab>
              <ScopeTab active={scope === "custom"} onClick={() => setScope("custom")}>
                範囲指定
              </ScopeTab>
            </div>

            {scope === "custom" && (
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="text"
                  value={customRange}
                  onChange={(e) => setCustomRange(e.target.value)}
                  placeholder="例: 1-5, 8, 12-15"
                  className="flex-1 h-8 px-3 rounded-lg bg-zinc-950 border border-zinc-700 text-xs font-mono text-zinc-100 focus:outline-none focus:border-sky-500"
                />
                <span className="text-xs font-mono text-sky-300 shrink-0">
                  {targetEntries.length} 枚
                </span>
              </div>
            )}
          </div>

          {/* 印刷対象プレビューストリップ */}
          <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3">
            <div className="flex items-center justify-between text-[11px] text-zinc-400 mb-2">
              <span>印刷プレビュー（回転補正を自動反映）</span>
              <span className="font-mono text-sky-300">計 {targetEntries.length} ページ</span>
            </div>
            {targetEntries.length === 0 ? (
              <div className="h-20 flex items-center justify-center text-xs text-rose-300">
                印刷対象ページがありません。範囲を確認してください。
              </div>
            ) : (
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {targetEntries.slice(0, 8).map(({ page, pageNumber }) => (
                  <div
                    key={`${page.id}-${pageNumber}`}
                    className="shrink-0 w-16 flex flex-col items-center"
                  >
                    <div
                      className={`w-14 ${
                        orientation === "landscape" ? "h-11" : "h-20"
                      } bg-white rounded-xs shadow flex items-center justify-center overflow-hidden p-1`}
                    >
                      <img
                        src={getThumbImageUrl(page.sourceId, page.sourcePageIndex, 160)}
                        alt={`P.${pageNumber}`}
                        className="max-w-full max-h-full object-contain"
                        style={{ transform: `rotate(${page.rotation}deg)` }}
                      />
                    </div>
                    <span className="mt-1 text-[10px] font-mono text-zinc-400">
                      P.{pageNumber}
                    </span>
                  </div>
                ))}
                {targetEntries.length > 8 && (
                  <div className="shrink-0 px-2.5 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-[11px] font-mono text-zinc-400">
                    +{targetEntries.length - 8} 頁
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 用紙サイズ＆向き */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="text-xs font-medium text-zinc-300 mb-1.5">用紙サイズ</div>
              <div className="grid grid-cols-2 gap-1.5">
                {PAPER_SIZES.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => setPaperSize(p.value)}
                    className={`px-2.5 py-1.5 rounded-lg border text-left cursor-pointer transition-colors ${
                      paperSize === p.value
                        ? "bg-sky-500/15 border-sky-400/80 text-zinc-100"
                        : "bg-zinc-950/60 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                    }`}
                  >
                    <div className="text-xs font-semibold">{p.label}</div>
                    <div className="text-[10px] text-zinc-500 font-mono">{p.mm}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <div className="text-xs font-medium text-zinc-300 mb-1.5">用紙の向き</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <OptionChip
                    active={orientation === "portrait"}
                    onClick={() => setOrientation("portrait")}
                  >
                    縦 (Portrait)
                  </OptionChip>
                  <OptionChip
                    active={orientation === "landscape"}
                    onClick={() => setOrientation("landscape")}
                  >
                    横 (Landscape)
                  </OptionChip>
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-zinc-300 mb-1.5">余白・フィット</div>
                <div className="grid grid-cols-3 gap-1">
                  <OptionChip active={margin === "normal"} onClick={() => setMargin("normal")}>
                    標準
                  </OptionChip>
                  <OptionChip active={margin === "narrow"} onClick={() => setMargin("narrow")}>
                    狭め
                  </OptionChip>
                  <OptionChip active={margin === "none"} onClick={() => setMargin("none")}>
                    余白なし
                  </OptionChip>
                </div>
              </div>
            </div>
          </div>

          {/* オプション */}
          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showPageNumber}
              onChange={(e) => setShowPageNumber(e.target.checked)}
              className="rounded accent-sky-500 cursor-pointer"
            />
            <span>各ページの下部にページ番号（P.X / N）を印字する</span>
          </label>

          {/* 進捗・エラー表示 */}
          {preparing && (
            <div className="rounded-lg bg-sky-950/50 border border-sky-500/30 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-sky-200">
                <span className="flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  高解像度印刷データを準備中...
                </span>
                <span className="font-mono">
                  {progress.done} / {progress.total} 頁
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-sky-400 transition-all duration-150"
                  style={{
                    width: `${
                      progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-lg bg-rose-950/70 border border-rose-500/40 p-2.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* フッターボタン */}
          <div className="pt-2 flex items-center justify-between gap-2 border-t border-zinc-800">
            <span className="text-[11px] text-zinc-500">
              ※ macOS 印刷パネル左下の「PDF」から PDF 保存も可能です
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={preparing}
                onClick={onClose}
                className="h-9 px-4 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer disabled:opacity-40"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={preparing || targetEntries.length === 0}
                onClick={handlePrint}
                className="h-9 px-4 rounded-lg bg-sky-500 hover:bg-sky-400 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Printer className="w-4 h-4" />
                {preparing ? "準備中..." : "印刷ダイアログを開く"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/** `@media print` 時のみ画面に出現する印刷シート本体 */
export const PrintSheet: React.FC<{ job: PreparedPrintJob | null }> = ({ job }) => {
  if (!job) return null;

  const padMm = job.margin === "normal" ? "10mm" : job.margin === "narrow" ? "4mm" : "0mm";
  const pageRule = `@page { size: ${job.paperSize} ${job.orientation}; margin: 0; }`;

  return (
    <div className="print-only">
      <style>{pageRule}</style>
      {job.pages.map((p, idx) => (
        <div
          key={p.id}
          className="print-page"
          style={{
            padding: padMm,
            paddingBottom: job.showPageNumber
              ? job.margin === "none"
                ? "10mm"
                : "12mm"
              : padMm,
          }}
        >
          <img src={p.blobUrl} alt={`Page ${p.pageNumber}`} />
          {job.showPageNumber && (
            <div className="print-page-footer">
              {idx + 1} / {job.pages.length} (P.{p.pageNumber})
            </div>
          )}
        </div>
      ))}
    </div>
  );
};

const ScopeTab: React.FC<{
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ active, disabled, onClick, children }) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    className={`h-7 rounded-md text-xs font-medium transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
      active ? "bg-zinc-800 text-sky-300" : "text-zinc-400 hover:text-zinc-200"
    }`}
  >
    {children}
  </button>
);

const OptionChip: React.FC<{
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ active, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className={`h-8 px-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
      active
        ? "bg-sky-500/15 border-sky-400/80 text-sky-200"
        : "bg-zinc-950/60 border-zinc-800 text-zinc-400 hover:border-zinc-700"
    }`}
  >
    {children}
  </button>
);
