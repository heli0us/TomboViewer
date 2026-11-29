import React, { useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  FileStack,
  Layers,
  RotateCw,
  Scissors,
  Trash2,
} from "lucide-react";
import { formatBytes, getDisplayDimensions, type DocumentSnapshot, type PageItem } from "../types";

interface InspectorPanelProps {
  doc: DocumentSnapshot;
  page: PageItem | null;
  pageIndex: number;
  selectedCount: number;
  onJumpToPage: (index: number) => void;
  onShiftSelected: (delta: -1 | 1) => void;
  onRotateRight: () => void;
  onOpenSplitModal: () => void;
  onDeleteSelected: () => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  doc,
  page,
  pageIndex,
  selectedCount,
  onJumpToPage,
  onShiftSelected,
  onRotateRight,
  onOpenSplitModal,
  onDeleteSelected,
}) => {
  const [jumpInput, setJumpInput] = useState("");

  if (!page) return null;
  const display = getDisplayDimensions(page);

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseInt(jumpInput, 10);
    if (!Number.isNaN(num) && num >= 1 && num <= doc.pages.length) {
      onJumpToPage(num - 1);
      setJumpInput("");
    }
  };

  return (
    <aside className="w-64 shrink-0 bg-zinc-900/85 border-l border-zinc-800 p-3.5 overflow-y-auto space-y-4">
      <div>
        <h3 className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold flex items-center gap-1.5 mb-2">
          <FileStack className="w-3.5 h-3.5 text-sky-400" />
          ドキュメント情報
        </h3>
        <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/90 p-2.5 space-y-1.5 text-xs">
          <Row label="ファイル名" value={doc.fileName ?? "新規ドキュメント"} truncate />
          <Row label="総ページ数" value={`${doc.pages.length} ページ`} mono />
          <Row label="元ファイルサイズ" value={formatBytes(doc.fileSize)} mono />
          <Row
            label="状態"
            value={doc.dirty ? "未保存の変更あり" : "保存済み"}
            highlight={doc.dirty ? "amber" : "emerald"}
          />
        </div>
      </div>

      <div>
        <h3 className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold flex items-center gap-1.5 mb-2">
          <Layers className="w-3.5 h-3.5 text-sky-400" />
          現在のページ (P.{pageIndex + 1})
        </h3>
        <div className="rounded-lg bg-zinc-950/75 border border-zinc-800/90 p-2.5 space-y-1.5 text-xs">
          <Row label="表示解像度" value={`${display.width} × ${display.height} px`} mono />
          <Row label="元解像度" value={`${page.width} × ${page.height} px`} mono />
          <Row
            label="DPI"
            value={
              page.xDpi
                ? page.yDpi && page.yDpi !== page.xDpi
                  ? `${page.xDpi} × ${page.yDpi} dpi`
                  : `${page.xDpi} dpi`
                : "未設定"
            }
            mono
          />
          <Row label="カラー形式" value={page.colorType} />
          <Row label="元圧縮方式" value={page.compression} />
          <Row label="回転補正" value={`${page.rotation}°`} mono />
          <Row
            label="参照元"
            value={`${page.sourceFileName} #${page.sourcePageIndex + 1}`}
            truncate
          />
        </div>
      </div>

      {/* ページジャンプ */}
      <div>
        <h3 className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold mb-2">
          ページジャンプ
        </h3>
        <form onSubmit={handleJumpSubmit} className="flex gap-1.5">
          <input
            type="number"
            min={1}
            max={doc.pages.length}
            value={jumpInput}
            onChange={(e) => setJumpInput(e.target.value)}
            placeholder={`1 〜 ${doc.pages.length}`}
            className="flex-1 h-8 px-2.5 rounded-md bg-zinc-950 border border-zinc-700 text-xs text-zinc-100 font-mono focus:outline-none focus:border-sky-500"
          />
          <button
            type="submit"
            className="h-8 px-2.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs flex items-center gap-1 cursor-pointer"
          >
            移動
            <ArrowRight className="w-3 h-3" />
          </button>
        </form>
      </div>

      {/* クイック編集 */}
      <div className="space-y-1.5 pt-1 border-t border-zinc-800">
        <div className="text-[11px] text-zinc-500 mb-1.5">
          クイック操作（選択: {selectedCount} 頁）
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onShiftSelected(-1)}
            title="Alt/Option + ↑ / ←"
            className="h-8 px-2 rounded-md bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 flex items-center justify-center gap-1 cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5 text-sky-400" />
            前へ移動
          </button>
          <button
            type="button"
            onClick={() => onShiftSelected(1)}
            title="Alt/Option + ↓ / →"
            className="h-8 px-2 rounded-md bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 flex items-center justify-center gap-1 cursor-pointer"
          >
            <ArrowDown className="w-3.5 h-3.5 text-sky-400" />
            後へ移動
          </button>
        </div>
        <button
          type="button"
          onClick={onRotateRight}
          className="w-full h-8 px-3 rounded-md bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 flex items-center gap-2 cursor-pointer"
        >
          <RotateCw className="w-3.5 h-3.5 text-sky-400" />
          選択ページを90°右回転
        </button>
        <button
          type="button"
          onClick={onOpenSplitModal}
          className="w-full h-8 px-3 rounded-md bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 flex items-center gap-2 cursor-pointer"
        >
          <Scissors className="w-3.5 h-3.5 text-amber-400" />
          ここで分割 / 抽出保存...
        </button>
        <button
          type="button"
          onClick={onDeleteSelected}
          className="w-full h-8 px-3 rounded-md bg-rose-500/15 hover:bg-rose-500/25 text-xs text-rose-200 flex items-center gap-2 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5 text-rose-400" />
          選択ページを削除
        </button>
      </div>
    </aside>
  );
};

const Row: React.FC<{
  label: string;
  value: string;
  mono?: boolean;
  truncate?: boolean;
  highlight?: "amber" | "emerald";
}> = ({ label, value, mono, truncate, highlight }) => {
  const color =
    highlight === "amber"
      ? "text-amber-300"
      : highlight === "emerald"
        ? "text-emerald-300"
        : "text-zinc-200";
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-zinc-500 shrink-0">{label}</span>
      <span
        title={truncate ? value : undefined}
        className={`${color} ${mono ? "font-mono" : ""} ${
          truncate ? "truncate text-right" : "text-right"
        }`}
      >
        {value}
      </span>
    </div>
  );
};
