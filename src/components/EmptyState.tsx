import React from "react";
import { FilePlus2, FolderOpen, Layers, Sparkles, Zap } from "lucide-react";

interface EmptyStateProps {
  onOpenFiles: () => void;
  onCreateSample: () => void;
  isBusy: boolean;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  onOpenFiles,
  onCreateSample,
  isBusy,
}) => {
  return (
    <div className="flex-1 viewer-canvas-bg flex items-center justify-center p-8">
      <div className="max-w-xl w-full rounded-2xl bg-zinc-900/85 border border-zinc-800 p-8 text-center shadow-2xl backdrop-blur-sm">
        <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-sky-500/25 to-cyan-500/10 border border-sky-400/30 flex items-center justify-center mb-5">
          <Layers className="w-8 h-8 text-sky-400" />
        </div>

        <h1 className="text-2xl font-bold tracking-tight text-zinc-100">TomboViewer</h1>
        <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
          Rust並列デコード＆先読みキャッシュ搭載の超高速マルチページTIFFビューワー＆エディター。
          <br />
          TIFFファイルをここへドラッグ＆ドロップするか、ボタンから開いてください。
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={isBusy}
            onClick={onOpenFiles}
            className="h-10 px-5 rounded-xl bg-sky-500 hover:bg-sky-400 text-zinc-950 font-semibold text-sm flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-40"
          >
            <FolderOpen className="w-4 h-4" />
            TIFFファイルを開く（複数結合可）
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={onCreateSample}
            className="h-10 px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-100 font-medium text-sm flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-40"
          >
            <Sparkles className="w-4 h-4 text-amber-400" />
            {isBusy ? "生成中..." : "20頁サンプルTIFFを生成して試す"}
          </button>
        </div>

        <div className="mt-7 pt-5 border-t border-zinc-800/80 grid grid-cols-3 gap-3 text-left">
          <FeatureCard
            icon={<Zap className="w-4 h-4 text-sky-400" />}
            title="体感0ms回覧"
            desc="IFD遅延スキャン＋並列先読み＋ゼロBase64配信"
          />
          <FeatureCard
            icon={<Layers className="w-4 h-4 text-emerald-400" />}
            title="即時ページ編集"
            desc="D&D並び替え・回転・削除・複製・Undo/Redo対応"
          />
          <FeatureCard
            icon={<FilePlus2 className="w-4 h-4 text-amber-400" />}
            title="自由な結合＆分割"
            desc="複数TIFF結合・抽出・2分割・連番一括分割"
          />
        </div>
      </div>
    </div>
  );
};

const FeatureCard: React.FC<{
  icon: React.ReactNode;
  title: string;
  desc: string;
}> = ({ icon, title, desc }) => (
  <div className="p-3 rounded-xl bg-zinc-950/60 border border-zinc-800/80">
    <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200 mb-1">
      {icon}
      {title}
    </div>
    <p className="text-[11px] text-zinc-500 leading-relaxed">{desc}</p>
  </div>
);
