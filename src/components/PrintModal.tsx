import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Printer, RefreshCw, Send, SlidersHorizontal, X } from "lucide-react";
import { api, getPageImageUrl, getThumbImageUrl } from "../api";
import type {
  DirectPrintResult,
  DocumentSnapshot,
  PageItem,
  PrintAlignment,
  PrintDuplex,
  PrinterInfo,
} from "../types";

export type PaperSize = "A4" | "A3" | "B5" | "Letter";
export type PaperOrientation = "auto" | "portrait" | "landscape";
export type PrintMargin = "normal" | "narrow" | "none";

export interface PreparedPrintJob {
  pages: {
    id: string;
    pageNumber: number;
    blobUrl: string;
  }[];
  paperSize: PaperSize;
  orientation: "portrait" | "landscape";
  margin: PrintMargin;
  alignment: PrintAlignment;
  showPageNumber: boolean;
}

interface PrintModalProps {
  doc: DocumentSnapshot;
  currentIndex: number;
  selectedIds: string[];
  onClose: () => void;
  onStartDialogPrint: (job: PreparedPrintJob) => Promise<void>;
  onDirectPrintDone: (res: DirectPrintResult) => void;
}

const LAST_PRINTER_KEY = "tomboviewer-last-printer";
const LAST_ALIGNMENT_KEY = "tomboviewer-print-alignment";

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
  onStartDialogPrint,
  onDirectPrintDone,
}) => {
  const [scope, setScope] = useState<"all" | "current" | "selected" | "custom">(
    selectedIds.length > 1 ? "selected" : "all"
  );
  const [customRange, setCustomRange] = useState(
    doc.pages.length > 1 ? `1-${doc.pages.length}` : "1"
  );
  const [paperSize, setPaperSize] = useState<PaperSize>("A4");
  const [orientation, setOrientation] = useState<PaperOrientation>("auto");
  const [margin, setMargin] = useState<PrintMargin>("normal");
  const [alignment, setAlignment] = useState<PrintAlignment>(() => {
    try {
      const saved = localStorage.getItem(LAST_ALIGNMENT_KEY);
      if (saved === "center" || saved === "top_left") return saved;
    } catch {
      // ignore
    }
    return "center";
  });
  const [copies, setCopies] = useState(1);
  const [duplex, setDuplex] = useState<PrintDuplex>("none");
  const [showPageNumber, setShowPageNumber] = useState(false);

  const updateAlignment = useCallback((next: PrintAlignment) => {
    setAlignment(next);
    try {
      localStorage.setItem(LAST_ALIGNMENT_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  // プリンタ一覧
  const [printers, setPrinters] = useState<PrinterInfo[]>([]);
  const [selectedPrinter, setSelectedPrinter] = useState("");
  const [loadingPrinters, setLoadingPrinters] = useState(true);

  const [busyMode, setBusyMode] = useState<null | "direct" | "dialog">(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchPrinters = useCallback(async () => {
    setLoadingPrinters(true);
    try {
      const list = await api.listPrinters();
      setPrinters(list);
      if (list.length > 0) {
        let saved = "";
        try {
          saved = localStorage.getItem(LAST_PRINTER_KEY) ?? "";
        } catch {
          // ignore
        }
        const matchedSaved = list.find((p) => p.name === saved);
        const def = list.find((p) => p.isDefault);
        setSelectedPrinter(matchedSaved?.name ?? def?.name ?? list[0].name);
      } else {
        setSelectedPrinter("");
      }
    } catch {
      setPrinters([]);
    } finally {
      setLoadingPrinters(false);
    }
  }, []);

  useEffect(() => {
    fetchPrinters();
  }, [fetchPrinters]);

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

  /** ダイアログを介さずプリンタのスプーラーへ直接送信 */
  const handleDirectPrint = async () => {
    if (targetEntries.length === 0 || !selectedPrinter) return;
    setBusyMode("direct");
    setErrorMsg(null);
    try {
      try {
        localStorage.setItem(LAST_PRINTER_KEY, selectedPrinter);
      } catch {
        // ignore
      }
      const res = await api.printDirect({
        printerName: selectedPrinter,
        pageIds: targetEntries.map((e) => e.page.id),
        paperSize,
        orientation,
        margin,
        alignment,
        copies: Math.max(1, Math.min(99, copies)),
        duplex,
        jobTitle: doc.fileName ?? "TomboViewer",
      });
      onDirectPrintDone(res);
      onClose();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setBusyMode(null);
    }
  };

  /** OS標準の印刷ダイアログ（詳細ドライバ設定 / macOS PDF保存用） */
  const handleDialogPrint = async () => {
    if (targetEntries.length === 0) return;
    setBusyMode("dialog");
    setErrorMsg(null);
    setProgress({ done: 0, total: targetEntries.length });

    const createdUrls: string[] = [];
    try {
      const prepared: PreparedPrintJob["pages"] = new Array(targetEntries.length);
      let completed = 0;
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

      const first = targetEntries[0].page;
      const autoLandscape =
        first.rotation % 180 === 90
          ? first.height > first.width
          : first.width > first.height;
      const resolvedOrient: "portrait" | "landscape" =
        orientation === "auto"
          ? autoLandscape
            ? "landscape"
            : "portrait"
          : orientation;

      await onStartDialogPrint({
        pages: prepared,
        paperSize,
        orientation: resolvedOrient,
        margin,
        alignment,
        showPageNumber,
      });
      onClose();
    } catch (err) {
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
      setErrorMsg(String(err));
    } finally {
      setBusyMode(null);
    }
  };

  const isBusy = busyMode !== null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4 no-print"
      onClick={() => !isBusy && onClose()}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-zinc-900 border border-zinc-700/80 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <Printer className="w-4 h-4 text-sky-400" />
            印刷
          </h2>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="p-1 rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer disabled:opacity-30"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* 送信先プリンタ＆部数 */}
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_92px] gap-3">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-zinc-300">
                  送信先プリンタ（直接印刷）
                </label>
                <button
                  type="button"
                  disabled={loadingPrinters || isBusy}
                  onClick={fetchPrinters}
                  className="text-[11px] text-zinc-400 hover:text-sky-300 flex items-center gap-1 cursor-pointer disabled:opacity-40"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingPrinters ? "animate-spin" : ""}`} />
                  更新
                </button>
              </div>
              {loadingPrinters ? (
                <div className="h-9 px-3 rounded-lg bg-zinc-950 border border-zinc-800 flex items-center gap-2 text-xs text-zinc-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                  プリンタを検索中...
                </div>
              ) : printers.length === 0 ? (
                <div className="h-9 px-3 rounded-lg bg-zinc-950 border border-zinc-800 flex items-center text-xs text-zinc-500">
                  登録されたプリンタが見つかりません（OS印刷ダイアログを使用できます）
                </div>
              ) : (
                <select
                  value={selectedPrinter}
                  onChange={(e) => setSelectedPrinter(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-zinc-100 focus:outline-none focus:border-sky-500 cursor-pointer"
                >
                  {printers.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                      {p.isDefault ? "（既定）" : ""}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">部数</label>
              <input
                type="number"
                min={1}
                max={99}
                value={copies}
                onChange={(e) =>
                  setCopies(Math.max(1, Math.min(99, Number(e.target.value) || 1)))
                }
                className="w-full h-9 px-3 rounded-lg bg-zinc-950 border border-zinc-700 text-xs font-mono text-zinc-100 focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          {/* 印刷対象ページ */}
          <div>
            <div className="text-xs font-medium text-zinc-300 mb-1.5">印刷するページ</div>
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
              <span>対象プレビュー</span>
              <span className="font-mono text-sky-300">
                {targetEntries.length} 頁 × {copies} 部
              </span>
            </div>
            {targetEntries.length === 0 ? (
              <div className="h-16 flex items-center justify-center text-xs text-rose-300">
                印刷対象ページがありません。範囲を確認してください。
              </div>
            ) : (
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {targetEntries.slice(0, 8).map(({ page, pageNumber }) => {
                  const pageIsLandscape =
                    page.rotation % 180 === 90
                      ? page.height > page.width
                      : page.width > page.height;
                  const boxLandscape =
                    orientation === "landscape" ||
                    (orientation === "auto" && pageIsLandscape);
                  return (
                    <div
                      key={`${page.id}-${pageNumber}`}
                      className="shrink-0 w-16 flex flex-col items-center"
                    >
                      <div
                        className={`w-14 ${
                          boxLandscape ? "h-11" : "h-18"
                        } bg-white rounded-xs shadow flex ${
                          alignment === "center"
                            ? "items-center justify-center"
                            : "items-start justify-start"
                        } overflow-hidden ${
                          margin === "none" ? "p-0" : margin === "narrow" ? "p-0.5" : "p-1.5"
                        }`}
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
                  );
                })}
                {targetEntries.length > 8 && (
                  <div className="shrink-0 px-2.5 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-[11px] font-mono text-zinc-400">
                    +{targetEntries.length - 8} 頁
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 用紙サイズ＆向き・余白・両面 */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-3">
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

              <div>
                <div className="text-xs font-medium text-zinc-300 mb-1.5">両面印刷</div>
                <div className="grid grid-cols-3 gap-1">
                  <OptionChip active={duplex === "none"} onClick={() => setDuplex("none")}>
                    片面
                  </OptionChip>
                  <OptionChip
                    active={duplex === "long_edge"}
                    onClick={() => setDuplex("long_edge")}
                  >
                    長辺とじ
                  </OptionChip>
                  <OptionChip
                    active={duplex === "short_edge"}
                    onClick={() => setDuplex("short_edge")}
                  >
                    短辺とじ
                  </OptionChip>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <div className="text-xs font-medium text-zinc-300 mb-1.5">用紙の向き</div>
                <div className="grid grid-cols-3 gap-1">
                  <OptionChip
                    active={orientation === "auto"}
                    onClick={() => setOrientation("auto")}
                  >
                    自動
                  </OptionChip>
                  <OptionChip
                    active={orientation === "portrait"}
                    onClick={() => setOrientation("portrait")}
                  >
                    縦
                  </OptionChip>
                  <OptionChip
                    active={orientation === "landscape"}
                    onClick={() => setOrientation("landscape")}
                  >
                    横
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
                    なし
                  </OptionChip>
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-zinc-300 mb-1.5">配置</div>
                <div className="grid grid-cols-2 gap-1">
                  <OptionChip
                    active={alignment === "center"}
                    onClick={() => updateAlignment("center")}
                  >
                    中央寄せ
                  </OptionChip>
                  <OptionChip
                    active={alignment === "top_left"}
                    onClick={() => updateAlignment("top_left")}
                  >
                    左上寄せ
                  </OptionChip>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-zinc-400 cursor-pointer select-none pt-0.5">
                <input
                  type="checkbox"
                  checked={showPageNumber}
                  onChange={(e) => setShowPageNumber(e.target.checked)}
                  className="rounded accent-sky-500 cursor-pointer"
                />
                <span>ダイアログ印刷時に頁番号を印字</span>
              </label>
            </div>
          </div>

          {/* 進捗・エラー表示 */}
          {busyMode === "direct" && (
            <div className="rounded-lg bg-sky-950/50 border border-sky-500/30 p-3 flex items-center gap-2 text-xs text-sky-200">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>
                「{selectedPrinter}」へ {targetEntries.length} ページを送信しています...
              </span>
            </div>
          )}

          {busyMode === "dialog" && (
            <div className="rounded-lg bg-sky-950/50 border border-sky-500/30 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-sky-200">
                <span className="flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  印刷データを準備中...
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
          <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800">
            <button
              type="button"
              disabled={isBusy || targetEntries.length === 0}
              onClick={handleDialogPrint}
              title="詳細なプリンタドライバ設定や macOS の PDF 保存を使う場合"
              className="h-9 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              OS印刷ダイアログ...
            </button>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isBusy}
                onClick={onClose}
                className="h-9 px-4 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer disabled:opacity-40"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={isBusy || targetEntries.length === 0 || !selectedPrinter}
                onClick={handleDirectPrint}
                className="h-9 px-4 rounded-lg bg-sky-500 hover:bg-sky-400 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Send className="w-3.5 h-3.5" />
                {busyMode === "direct" ? "送信中..." : "そのまま印刷"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/** `@media print` 時のみ画面に出現する印刷シート本体（OS印刷ダイアログ用） */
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
            alignItems: job.alignment === "center" ? "center" : "flex-start",
            justifyContent: job.alignment === "center" ? "center" : "flex-start",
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
