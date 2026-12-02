import React, { useState } from "react";
import {
  CheckCircle2,
  Download,
  Info,
  Keyboard,
  Loader2,
  Monitor,
  Moon,
  RefreshCw,
  Settings,
  Sliders,
  Sun,
  X,
} from "lucide-react";
import type {
  AppSettings,
  DefaultZoomSetting,
  ExportCompression,
  ReadingDirection,
  ThemeMode,
} from "../types";

export type SettingsTab = "general" | "shortcuts" | "about";

interface SettingsModalProps {
  initialTab?: SettingsTab;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  appVersion: string;
  availableUpdateVersion: string | null;
  isCheckingUpdate: boolean;
  onCheckUpdate: () => void;
  onOpenUpdateModal: () => void;
  onClose: () => void;
}

const SHORTCUT_GROUPS = [
  {
    title: "回覧・表示",
    items: [
      ["→ / ↓ / J / Space", "次のページ"],
      ["← / ↑ / K / Shift+Space", "前のページ"],
      ["Home / End", "先頭 / 末尾ページ"],
      ["1 / 2 / 3", "単頁 / 見開き / 一覧編集"],
      ["+ / - / 0 / W", "拡大 / 縮小 / フィット / 幅合わせ"],
      ["Cmd/Ctrl + ホイール", "スムーズズーム"],
      ["B / I", "サイドバー / 詳細情報パネル"],
    ],
  },
  {
    title: "編集・ファイル",
    items: [
      ["R / L", "右 90° / 左 90° 回転"],
      ["Alt/Option + 矢印", "選択ページを前 / 後ろへ移動"],
      ["Alt/Option + Home / End", "選択ページを先頭 / 末尾へ移動"],
      ["D", "選択ページを複製"],
      ["Delete / Backspace", "選択ページを削除"],
      ["Cmd/Ctrl + Z / Shift+Z", "元に戻す / やり直す"],
      ["Cmd/Ctrl + O / M", "開く / 別TIFFを結合"],
      ["Cmd/Ctrl + S / Shift+S", "保存 / 分割・抽出"],
      ["Cmd/Ctrl + P", "印刷 / PDF保存"],
      ["Cmd/Ctrl + ,", "設定を開く"],
    ],
  },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  initialTab = "general",
  settings,
  onUpdateSettings,
  appVersion,
  availableUpdateVersion,
  isCheckingUpdate,
  onCheckUpdate,
  onOpenUpdateModal,
  onClose,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4 no-print"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl h-[520px] max-h-[85vh] rounded-2xl bg-zinc-900 border border-zinc-700/80 shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ヘッダー */}
        <div className="h-12 shrink-0 px-5 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <Settings className="w-4 h-4 text-sky-400" />
            設定
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 本体（左ナビ＋右コンテンツ） */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <nav className="w-44 shrink-0 bg-zinc-950/60 border-r border-zinc-800 p-2.5 space-y-1">
            <NavItem
              active={tab === "general"}
              onClick={() => setTab("general")}
              icon={<Sliders className="w-4 h-4" />}
              label="一般・表示"
            />
            <NavItem
              active={tab === "shortcuts"}
              onClick={() => setTab("shortcuts")}
              icon={<Keyboard className="w-4 h-4" />}
              label="ショートカット"
            />
            <NavItem
              active={tab === "about"}
              onClick={() => setTab("about")}
              icon={<Info className="w-4 h-4" />}
              label="アップデート"
              badge={Boolean(availableUpdateVersion)}
            />
          </nav>

          <div className="flex-1 overflow-y-auto p-5">
            {tab === "general" && (
              <div className="space-y-5">
                {/* 外観テーマ */}
                <Section title="外観テーマ" desc="ライト・ダーク、または OS 設定に連動します">
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { v: "system", label: "システム連動", icon: <Monitor className="w-3.5 h-3.5" /> },
                        { v: "light", label: "ライト", icon: <Sun className="w-3.5 h-3.5" /> },
                        { v: "dark", label: "ダーク", icon: <Moon className="w-3.5 h-3.5" /> },
                      ] as { v: ThemeMode; label: string; icon: React.ReactNode }[]
                    ).map((opt) => (
                      <ChoiceBtn
                        key={opt.v}
                        active={settings.themeMode === opt.v}
                        onClick={() => onUpdateSettings({ themeMode: opt.v })}
                      >
                        {opt.icon}
                        <span>{opt.label}</span>
                      </ChoiceBtn>
                    ))}
                  </div>
                </Section>

                {/* 初期表示倍率 */}
                <Section title="ファイルを開いた時の表示サイズ">
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { v: "fit", label: "画面全体に合わせる" },
                        { v: "width", label: "横幅に合わせる" },
                        { v: "100", label: "100% 実寸" },
                      ] as { v: DefaultZoomSetting; label: string }[]
                    ).map((opt) => (
                      <ChoiceBtn
                        key={opt.v}
                        active={settings.defaultZoom === opt.v}
                        onClick={() => onUpdateSettings({ defaultZoom: opt.v })}
                      >
                        <span>{opt.label}</span>
                      </ChoiceBtn>
                    ))}
                  </div>
                </Section>

                {/* 見開き設定 */}
                <Section title="見開き表示">
                  <div className="grid grid-cols-2 gap-2 mb-2.5">
                    {(
                      [
                        { v: "ltr", label: "左綴じ (左 → 右)" },
                        { v: "rtl", label: "右綴じ (右 → 左)" },
                      ] as { v: ReadingDirection; label: string }[]
                    ).map((opt) => (
                      <ChoiceBtn
                        key={opt.v}
                        active={settings.readingDirection === opt.v}
                        onClick={() => onUpdateSettings({ readingDirection: opt.v })}
                      >
                        <span>{opt.label}</span>
                      </ChoiceBtn>
                    ))}
                  </div>
                  <label className="flex items-center justify-between px-3 py-2 rounded-lg bg-zinc-950/60 border border-zinc-800 text-xs text-zinc-300 cursor-pointer">
                    <span>1ページ目（表紙）を単独で表示する</span>
                    <input
                      type="checkbox"
                      checked={settings.coverSingle}
                      onChange={(e) =>
                        onUpdateSettings({ coverSingle: e.target.checked })
                      }
                      className="rounded accent-sky-500 cursor-pointer"
                    />
                  </label>
                </Section>

                {/* 保存時のデフォルト圧縮 */}
                <Section
                  title="保存時のデフォルト圧縮方式"
                  desc="古いOffice等との互換性重視なら「非圧縮」または「LZW」がおすすめです"
                >
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      [
                        { v: "uncompressed", label: "非圧縮" },
                        { v: "lzw", label: "LZW" },
                        { v: "packbits", label: "PackBits" },
                        { v: "deflate", label: "Deflate" },
                      ] as { v: ExportCompression; label: string }[]
                    ).map((opt) => (
                      <ChoiceBtn
                        key={opt.v}
                        active={settings.defaultCompression === opt.v}
                        onClick={() =>
                          onUpdateSettings({ defaultCompression: opt.v })
                        }
                      >
                        <span>{opt.label}</span>
                      </ChoiceBtn>
                    ))}
                  </div>
                </Section>
              </div>
            )}

            {tab === "shortcuts" && (
              <div className="space-y-5">
                {SHORTCUT_GROUPS.map((g) => (
                  <div key={g.title}>
                    <h3 className="text-xs font-semibold text-sky-300 mb-2">
                      {g.title}
                    </h3>
                    <div className="space-y-1">
                      {g.items.map(([key, desc]) => (
                        <div
                          key={key}
                          className="flex items-center justify-between text-xs py-1.5 border-b border-zinc-800/70"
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
            )}

            {tab === "about" && (
              <div className="space-y-4">
                <div className="rounded-xl bg-zinc-950/70 border border-zinc-800 p-4 flex items-center justify-between">
                  <div>
                    <div className="text-sm font-bold text-zinc-100">TomboViewer</div>
                    <div className="text-xs font-mono text-zinc-400 mt-0.5">
                      バージョン v{appVersion}
                    </div>
                  </div>
                  {availableUpdateVersion ? (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenUpdateModal();
                      }}
                      className="h-8 px-3 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      v{availableUpdateVersion} へ更新
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isCheckingUpdate}
                      onClick={onCheckUpdate}
                      className="h-8 px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                    >
                      {isCheckingUpdate ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      {isCheckingUpdate ? "確認中..." : "アップデートを確認"}
                    </button>
                  )}
                </div>

                {!availableUpdateVersion && !isCheckingUpdate && (
                  <div className="flex items-center gap-2 text-xs text-zinc-400 px-1">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>現在のバージョンは最新です（GitHub Releases 経由で更新）</span>
                  </div>
                )}

                <label className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-zinc-950/60 border border-zinc-800 text-xs text-zinc-300 cursor-pointer">
                  <div>
                    <div className="font-medium text-zinc-200">起動時に自動でアップデートを確認</div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">
                      新しいバージョンがある場合に通知します
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.autoCheckUpdate}
                    onChange={(e) =>
                      onUpdateSettings({ autoCheckUpdate: e.target.checked })
                    }
                    className="rounded accent-sky-500 cursor-pointer"
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const NavItem: React.FC<{
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  badge?: boolean;
}> = ({ active, onClick, icon, label, badge }) => (
  <button
    type="button"
    onClick={onClick}
    className={`w-full h-9 px-3 rounded-lg text-xs font-medium flex items-center justify-between transition-colors cursor-pointer ${
      active
        ? "bg-sky-500/15 text-sky-300"
        : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
    }`}
  >
    <span className="flex items-center gap-2">
      {icon}
      <span>{label}</span>
    </span>
    {badge && <span className="w-2 h-2 rounded-full bg-emerald-400" />}
  </button>
);

const Section: React.FC<{
  title: string;
  desc?: string;
  children: React.ReactNode;
}> = ({ title, desc, children }) => (
  <div>
    <div className="mb-2">
      <div className="text-xs font-semibold text-zinc-200">{title}</div>
      {desc && <div className="text-[11px] text-zinc-500 mt-0.5">{desc}</div>}
    </div>
    {children}
  </div>
);

const ChoiceBtn: React.FC<{
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ active, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className={`h-8 px-2.5 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
      active
        ? "bg-sky-500/15 border-sky-400/80 text-sky-200"
        : "bg-zinc-950/60 border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
    }`}
  >
    {children}
  </button>
);
