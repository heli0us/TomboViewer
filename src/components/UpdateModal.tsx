import React, { useState } from "react";
import { relaunch } from "@tauri-apps/plugin-process";
import type { Update } from "@tauri-apps/plugin-updater";
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { formatBytes } from "../types";

interface UpdateModalProps {
  currentVersion: string;
  update: Update | null;
  isChecking: boolean;
  checkError: string | null;
  onCheckAgain: () => Promise<void>;
  onClose: () => void;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  currentVersion,
  update,
  isChecking,
  checkError,
  onCheckAgain,
  onClose,
}) => {
  const [installing, setInstalling] = useState(false);
  const [downloaded, setDownloaded] = useState(0);
  const [contentLength, setContentLength] = useState<number | null>(null);
  const [phase, setPhase] = useState<"idle" | "downloading" | "installing" | "restarting">("idle");
  const [installError, setInstallError] = useState<string | null>(null);

  const handleInstall = async () => {
    if (!update || installing) return;
    setInstalling(true);
    setInstallError(null);
    setDownloaded(0);
    setContentLength(null);
    setPhase("downloading");

    try {
      let totalDownloaded = 0;
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          setContentLength(event.data.contentLength ?? null);
        } else if (event.event === "Progress") {
          totalDownloaded += event.data.chunkLength;
          setDownloaded(totalDownloaded);
        } else if (event.event === "Finished") {
          setPhase("installing");
        }
      });
      setPhase("restarting");
      await relaunch();
    } catch (err) {
      setInstallError(String(err));
      setInstalling(false);
      setPhase("idle");
    }
  };

  const percent =
    contentLength && contentLength > 0
      ? Math.min(100, Math.round((downloaded / contentLength) * 100))
      : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4 no-print"
      onClick={() => !installing && onClose()}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-zinc-900 border border-zinc-700/80 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-sky-400" />
            ソフトウェアアップデート
          </h2>
          <button
            type="button"
            disabled={installing}
            onClick={onClose}
            className="p-1 rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer disabled:opacity-30"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {isChecking ? (
            <div className="py-6 flex flex-col items-center justify-center gap-2 text-xs text-zinc-400">
              <Loader2 className="w-6 h-6 text-sky-400 animate-spin" />
              <span>最新バージョンを確認しています...</span>
            </div>
          ) : update ? (
            <>
              <div className="rounded-xl bg-sky-500/10 border border-sky-500/30 p-3.5 flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold text-sky-300">
                    新しいバージョンが利用可能です
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-sm font-mono font-bold text-zinc-100">
                    <span className="text-zinc-400">v{currentVersion}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-sky-400" />
                    <span className="text-sky-300">v{update.version}</span>
                  </div>
                </div>
                {update.date && (
                  <span className="text-[11px] font-mono text-zinc-400">
                    {update.date.slice(0, 10)}
                  </span>
                )}
              </div>

              {update.body && (
                <div className="rounded-xl bg-zinc-950/75 border border-zinc-800 p-3 max-h-44 overflow-y-auto">
                  <div className="text-[11px] font-semibold text-zinc-400 mb-1.5">
                    リリースノート
                  </div>
                  <pre className="text-xs text-zinc-300 whitespace-pre-wrap font-sans leading-relaxed">
                    {update.body}
                  </pre>
                </div>
              )}

              {installing && (
                <div className="rounded-lg bg-zinc-950 border border-zinc-800 p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs text-zinc-200">
                    <span className="flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin" />
                      {phase === "downloading"
                        ? "アップデートをダウンロード中..."
                        : phase === "installing"
                          ? "インストール適用中..."
                          : "アプリを再起動しています..."}
                    </span>
                    <span className="font-mono text-sky-300">
                      {percent !== null ? `${percent}%` : formatBytes(downloaded)}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-sky-400 transition-all duration-150"
                      style={{ width: `${percent ?? 35}%` }}
                    />
                  </div>
                  {contentLength && (
                    <div className="text-[10px] font-mono text-zinc-500 text-right">
                      {formatBytes(downloaded)} / {formatBytes(contentLength)}
                    </div>
                  )}
                </div>
              )}

              {installError && (
                <div className="rounded-lg bg-rose-950/70 border border-rose-500/40 p-2.5 text-xs text-rose-200">
                  更新に失敗しました: {installError}
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2 border-t border-zinc-800">
                <button
                  type="button"
                  disabled={installing}
                  onClick={onClose}
                  className="h-9 px-4 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer disabled:opacity-40"
                >
                  あとで
                </button>
                <button
                  type="button"
                  disabled={installing}
                  onClick={handleInstall}
                  className="h-9 px-4 rounded-lg bg-sky-500 hover:bg-sky-400 text-zinc-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Download className="w-4 h-4" />
                  {installing ? "更新中..." : "今すぐ更新して再起動"}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="py-3 flex flex-col items-center text-center gap-2">
                <CheckCircle2 className="w-9 h-9 text-emerald-400" />
                <div className="text-sm font-semibold text-zinc-100">
                  TomboViewer v{currentVersion} は最新です
                </div>
                {checkError && (
                  <div className="mt-1 w-full rounded-lg bg-zinc-950 border border-zinc-800 p-2.5 text-[11px] text-zinc-400 text-left break-all space-y-1">
                    {checkError.includes("fallback platforms") ? (
                      <div className="text-amber-300 font-medium">
                        お使いのOS向けパッケージがまだビルド・公開処理中です。数分後に「再確認」をお試しください。
                      </div>
                    ) : null}
                    <div>確認詳細: {checkError}</div>
                  </div>
                )}
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={onCheckAgain}
                  className="h-8 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  再確認
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-8 px-4 rounded-lg bg-sky-500 hover:bg-sky-400 text-zinc-950 font-semibold text-xs cursor-pointer"
                >
                  閉じる
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
