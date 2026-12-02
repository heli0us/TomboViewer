import React, { useState } from "react";
import { FolderOutput, Save, Scissors, X } from "lucide-react";
import type { DocumentSnapshot, ExportCompression } from "../types";

const COMPRESSION_OPTIONS: { value: ExportCompression; label: string; desc: string }[] = [
  {
    value: "uncompressed",
    label: "非圧縮 (最高互換・標準)",
    desc: "古いOffice・Windows標準ツールを含め最も確実に開けます",
  },
  {
    value: "lzw",
    label: "LZW (互換・軽量)",
    desc: "高い互換性を保ちつつファイルサイズを抑えます",
  },
  {
    value: "packbits",
    label: "PackBits",
    desc: "TIFF 6.0 標準の軽量圧縮（書き出し高速）",
  },
  {
    value: "deflate",
    label: "Deflate (高圧縮)",
    desc: "最小サイズですが一部古いソフトでは開けない場合があります",
  },
];

interface SplitModalProps {
  doc: DocumentSnapshot;
  currentIndex: number;
  selectedIds: string[];
  defaultCompression: ExportCompression;
  onClose: () => void;
  onExecuteExtract: (compression: ExportCompression) => Promise<void>;
  onExecuteSplitAt: (
    splitIndex: number,
    baseName: string,
    compression: ExportCompression
  ) => Promise<void>;
  onExecuteSplitEveryN: (
    n: number,
    baseName: string,
    compression: ExportCompression
  ) => Promise<void>;
}

export const SplitModal: React.FC<SplitModalProps> = ({
  doc,
  currentIndex,
  selectedIds,
  defaultCompression,
  onClose,
  onExecuteExtract,
  onExecuteSplitAt,
  onExecuteSplitEveryN,
}) => {
  const defaultStem = (doc.fileName ?? "document").replace(/\.(tiff?|TIFF?)$/, "");
  const [mode, setMode] = useState<"at" | "extract" | "every">(
    selectedIds.length > 0 && selectedIds.length < doc.pages.length ? "extract" : "at"
  );
  const [splitAfterPage, setSplitAfterPage] = useState(
    Math.max(1, Math.min(doc.pages.length - 1, currentIndex + 1))
  );
  const [everyN, setEveryN] = useState(1);
  const [baseName, setBaseName] = useState(defaultStem);
  const [compression, setCompression] = useState<ExportCompression>(defaultCompression);
  const [submitting, setSubmitting] = useState(false);

  const handleRun = async () => {
    setSubmitting(true);
    try {
      if (mode === "extract") {
        await onExecuteExtract(compression);
      } else if (mode === "at") {
        await onExecuteSplitAt(splitAfterPage, baseName, compression);
      } else {
        await onExecuteSplitEveryN(everyN, baseName, compression);
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const canSplitAt = doc.pages.length >= 2;

  return (
    <ModalShell
      title="マルチページTIFFの分割・抽出保存"
      icon={<Scissors className="w-4 h-4 text-amber-400" />}
      onClose={onClose}
    >
      {/* 分割モード選択タブ */}
      <div className="grid grid-cols-3 gap-1.5 bg-zinc-950 p-1 rounded-lg border border-zinc-800 mb-4">
        <TabButton active={mode === "extract"} onClick={() => setMode("extract")}>
          選択頁を抽出 ({selectedIds.length})
        </TabButton>
        <TabButton active={mode === "at"} onClick={() => setMode("at")}>
          指定位置で2分割
        </TabButton>
        <TabButton active={mode === "every"} onClick={() => setMode("every")}>
          連番一括分割
        </TabButton>
      </div>

      {mode === "extract" && (
        <div className="rounded-lg bg-zinc-950/70 border border-zinc-800 p-3.5 text-xs text-zinc-300 space-y-1.5 mb-4">
          <div className="font-medium text-zinc-100">
            選択中の <span className="text-sky-300">{selectedIds.length} ページ</span>{" "}
            を1つの新しいマルチページTIFFとして保存します。
          </div>
          <p className="text-zinc-400">
            元のドキュメントからは削除されません。一覧編集モードで複数ページを選んで抽出すると便利です。
          </p>
        </div>
      )}

      {mode === "at" && (
        <div className="rounded-lg bg-zinc-950/70 border border-zinc-800 p-3.5 space-y-3 mb-4">
          {!canSplitAt ? (
            <p className="text-xs text-rose-300">2分割するには2ページ以上必要です。</p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <label className="text-xs text-zinc-300">分割する境界（前半の最終ページ）</label>
                <input
                  type="number"
                  min={1}
                  max={doc.pages.length - 1}
                  value={splitAfterPage}
                  onChange={(e) =>
                    setSplitAfterPage(
                      Math.max(1, Math.min(doc.pages.length - 1, Number(e.target.value) || 1))
                    )
                  }
                  className="w-24 h-8 px-2.5 rounded bg-zinc-900 border border-zinc-700 text-xs font-mono text-zinc-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                <div className="p-2 rounded bg-zinc-900 border border-zinc-800 text-sky-300">
                  前半: P.1 〜 P.{splitAfterPage} ({splitAfterPage}頁)
                </div>
                <div className="p-2 rounded bg-zinc-900 border border-zinc-800 text-emerald-300">
                  後半: P.{splitAfterPage + 1} 〜 P.{doc.pages.length} (
                  {doc.pages.length - splitAfterPage}頁)
                </div>
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">出力ファイル名ベース</label>
                <input
                  type="text"
                  value={baseName}
                  onChange={(e) => setBaseName(e.target.value)}
                  className="w-full h-8 px-2.5 rounded bg-zinc-900 border border-zinc-700 text-xs text-zinc-100"
                />
              </div>
            </>
          )}
        </div>
      )}

      {mode === "every" && (
        <div className="rounded-lg bg-zinc-950/70 border border-zinc-800 p-3.5 space-y-3 mb-4">
          <div className="flex items-center justify-between gap-3">
            <label className="text-xs text-zinc-300">1ファイルあたりのページ数</label>
            <div className="flex items-center gap-1.5">
              {[1, 2, 5, 10].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setEveryN(preset)}
                  className={`px-2 h-7 rounded text-xs font-mono cursor-pointer ${
                    everyN === preset
                      ? "bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/50"
                      : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {preset}頁
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={doc.pages.length}
                value={everyN}
                onChange={(e) => setEveryN(Math.max(1, Number(e.target.value) || 1))}
                className="w-16 h-7 px-2 rounded bg-zinc-900 border border-zinc-700 text-xs font-mono text-zinc-100"
              />
            </div>
          </div>
          <div className="text-[11px] text-zinc-400 font-mono">
            出力予定ファイル数: <span className="text-sky-300">{Math.ceil(doc.pages.length / Math.max(1, everyN))}</span>{" "}
            ファイル（合計 {doc.pages.length} ページ）
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">出力ファイル名ベース</label>
            <input
              type="text"
              value={baseName}
              onChange={(e) => setBaseName(e.target.value)}
              className="w-full h-8 px-2.5 rounded bg-zinc-900 border border-zinc-700 text-xs text-zinc-100"
            />
          </div>
        </div>
      )}

      {/* 圧縮方式 */}
      <CompressionSelector value={compression} onChange={setCompression} />

      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="h-9 px-4 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer"
        >
          キャンセル
        </button>
        <button
          type="button"
          disabled={
            submitting ||
            (mode === "extract" && selectedIds.length === 0) ||
            (mode === "at" && !canSplitAt)
          }
          onClick={handleRun}
          className="h-9 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <FolderOutput className="w-4 h-4" />
          {submitting
            ? "書き出し中..."
            : mode === "extract"
              ? "保存先を選んで抽出"
              : "出力フォルダを選んで分割"}
        </button>
      </div>
    </ModalShell>
  );
};

interface SaveModalProps {
  doc: DocumentSnapshot;
  defaultCompression: ExportCompression;
  onClose: () => void;
  onSaveOverwrite: (compression: ExportCompression) => Promise<void>;
  onSaveAs: (compression: ExportCompression) => Promise<void>;
}

export const SaveModal: React.FC<SaveModalProps> = ({
  doc,
  defaultCompression,
  onClose,
  onSaveOverwrite,
  onSaveAs,
}) => {
  const [compression, setCompression] = useState<ExportCompression>(defaultCompression);
  const [submitting, setSubmitting] = useState(false);

  const run = async (fn: (c: ExportCompression) => Promise<void>) => {
    setSubmitting(true);
    try {
      await fn(compression);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      title="マルチページTIFFの保存設定"
      icon={<Save className="w-4 h-4 text-sky-400" />}
      onClose={onClose}
    >
      <div className="text-xs text-zinc-400 mb-3">
        全 <span className="text-zinc-100 font-semibold">{doc.pages.length} ページ</span>{" "}
        （並び替え・削除・回転・結合結果を反映）を保存します。
      </div>

      <CompressionSelector value={compression} onChange={setCompression} />

      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="h-9 px-4 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer"
        >
          キャンセル
        </button>
        {doc.filePath && (
          <button
            type="button"
            disabled={submitting}
            onClick={() => run(onSaveOverwrite)}
            className="h-9 px-4 rounded-lg bg-zinc-700 hover:bg-zinc-600 text-xs font-medium text-zinc-100 cursor-pointer disabled:opacity-40"
          >
            {submitting ? "保存中..." : "上書き保存"}
          </button>
        )}
        <button
          type="button"
          disabled={submitting}
          onClick={() => run(onSaveAs)}
          className="h-9 px-4 rounded-lg bg-sky-500 hover:bg-sky-400 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
        >
          <Save className="w-4 h-4" />
          {submitting ? "保存中..." : "別名で保存..."}
        </button>
      </div>
    </ModalShell>
  );
};

export const ShortcutsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const groups = [
    {
      title: "高速回覧・ナビゲーション",
      items: [
        ["→ / ↓ / J / Space", "次のページ（見開き時は2頁送り）"],
        ["← / ↑ / K / Shift+Space", "前のページ"],
        ["Home / End", "最初のページ / 最後のページ"],
        ["1 / 2 / 3", "単頁 / 見開き / 一覧編集モード切替"],
        ["+ / - / 0 / W", "拡大 / 縮小 / 画面フィット / 幅合わせ"],
        ["Cmd/Ctrl + ホイール", "カーソル中心スムーズズーム"],
        ["B / I", "サムネイルサイドバー / 詳細情報パネル切替"],
      ],
    },
    {
      title: "マルチページ編集・ファイル操作",
      items: [
        ["R / L", "選択ページを右90° / 左90° 回転"],
        ["Alt/Option + 矢印", "選択ページを1つ前 / 後ろへ移動"],
        ["Alt/Option + Home / End", "選択ページを先頭 / 末尾へ移動"],
        ["D", "選択ページを複製"],
        ["Delete / Backspace", "選択ページを削除"],
        ["Cmd/Ctrl + A", "全ページ選択（一覧・サイドバー）"],
        ["Cmd/Ctrl + Z / Shift+Z", "元に戻す / やり直す"],
        ["Cmd/Ctrl + O / M", "TIFFを開く / 別TIFFを結合"],
        ["Cmd/Ctrl + S / Shift+S", "上書き保存 / 分割・抽出メニュー"],
        ["Cmd/Ctrl + P", "マルチページ印刷 / PDF保存"],
      ],
    },
  ];

  return (
    <ModalShell title="キーボードショートカット" onClose={onClose}>
      <div className="space-y-4">
        {groups.map((g) => (
          <div key={g.title}>
            <h4 className="text-xs font-semibold text-sky-300 mb-2">{g.title}</h4>
            <div className="space-y-1">
              {g.items.map(([key, desc]) => (
                <div
                  key={key}
                  className="flex items-center justify-between text-xs py-1 border-b border-zinc-800/70"
                >
                  <span className="text-zinc-300">{desc}</span>
                  <kbd className="px-2 py-0.5 rounded bg-zinc-950 border border-zinc-700 font-mono text-[11px] text-zinc-200">
                    {key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </ModalShell>
  );
};

const CompressionSelector: React.FC<{
  value: ExportCompression;
  onChange: (v: ExportCompression) => void;
}> = ({ value, onChange }) => (
  <div>
    <div className="text-xs font-medium text-zinc-300 mb-2">TIFF 圧縮方式</div>
    <div className="grid grid-cols-2 gap-2">
      {COMPRESSION_OPTIONS.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          className={`text-left p-2.5 rounded-lg border transition-all cursor-pointer ${
            value === opt.value
              ? "bg-sky-500/15 border-sky-400/80 text-zinc-100"
              : "bg-zinc-950/60 border-zinc-800 text-zinc-400 hover:border-zinc-700"
          }`}
        >
          <div className="text-xs font-semibold text-zinc-100">{opt.label}</div>
          <div className="text-[11px] text-zinc-400 mt-0.5 leading-snug">{opt.desc}</div>
        </button>
      ))}
    </div>
  </div>
);

const TabButton: React.FC<{
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ active, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className={`h-8 rounded-md text-xs font-medium transition-colors cursor-pointer ${
      active ? "bg-zinc-800 text-sky-300" : "text-zinc-400 hover:text-zinc-200"
    }`}
  >
    {children}
  </button>
);

const ModalShell: React.FC<{
  title: string;
  icon?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ title, icon, onClose, children }) => (
  <div
    className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
    onClick={onClose}
  >
    <div
      className="w-full max-w-lg rounded-2xl bg-zinc-900 border border-zinc-700/80 shadow-2xl overflow-hidden"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
          {icon}
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="p-5">{children}</div>
    </div>
  </div>
);
