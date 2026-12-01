import React from "react";
import { FileImage, FolderOpen } from "lucide-react";

interface EmptyStateProps {
  onOpenFiles: () => void;
  isBusy: boolean;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  onOpenFiles,
  isBusy,
}) => {
  return (
    <div className="flex-1 viewer-canvas-bg flex items-center justify-center p-8">
      <div className="max-w-md w-full rounded-2xl bg-zinc-900/70 border border-dashed border-zinc-700/80 px-8 py-12 text-center backdrop-blur-sm">
        <div className="w-12 h-12 mx-auto rounded-xl bg-zinc-800/90 border border-zinc-700/70 flex items-center justify-center mb-4">
          <FileImage className="w-6 h-6 text-sky-400" />
        </div>

        <h1 className="text-base font-semibold text-zinc-100">
          TIFFファイルをドロップ
        </h1>
        <p className="mt-1.5 text-xs text-zinc-400">
          複数のファイルを選択してまとめて開くこともできます
        </p>

        <div className="mt-6">
          <button
            type="button"
            disabled={isBusy}
            onClick={onOpenFiles}
            className="h-9 px-5 rounded-lg bg-sky-500 hover:bg-sky-400 text-zinc-950 font-semibold text-xs inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-40"
          >
            <FolderOpen className="w-4 h-4" />
            ファイルを開く
          </button>
        </div>
      </div>
    </div>
  );
};
