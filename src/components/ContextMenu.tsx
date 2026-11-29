import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

export type ContextMenuItem =
  | {
      type: "separator";
      id: string;
    }
  | {
      type: "label";
      id: string;
      text: string;
    }
  | {
      type?: "action";
      id: string;
      label: string;
      shortcut?: string;
      icon?: React.ReactNode;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    };

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  onClose: () => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({ menu, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // 画面端からはみ出さないように表示座標を自動補正
  useLayoutEffect(() => {
    if (!menu) {
      setPos(null);
      return;
    }
    const el = ref.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = el?.offsetWidth ?? 230;
    const h = el?.offsetHeight ?? 260;
    const pad = 8;

    const left = Math.max(pad, Math.min(menu.x, vw - w - pad));
    const top = Math.max(pad, Math.min(menu.y, vh - h - pad));
    setPos({ left, top });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const handleBlurOrResize = () => onClose();

    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleBlurOrResize);
    window.addEventListener("blur", handleBlurOrResize);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleBlurOrResize);
      window.removeEventListener("blur", handleBlurOrResize);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  return (
    <div
      ref={ref}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        left: `${pos?.left ?? menu.x}px`,
        top: `${pos?.top ?? menu.y}px`,
        visibility: pos ? "visible" : "hidden",
      }}
      className="fixed z-70 min-w-[220px] max-w-[280px] py-1.5 rounded-xl bg-zinc-900/95 border border-zinc-700/80 shadow-2xl backdrop-blur-md select-none no-print"
    >
      {menu.items.map((item) => {
        if (item.type === "separator") {
          return <div key={item.id} className="my-1 h-px bg-zinc-800 mx-2" />;
        }
        if (item.type === "label") {
          return (
            <div
              key={item.id}
              className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 truncate"
            >
              {item.text}
            </div>
          );
        }

        return (
          <button
            key={item.id}
            type="button"
            disabled={item.disabled}
            onClick={() => {
              if (item.disabled) return;
              onClose();
              item.onSelect();
            }}
            className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
              item.danger
                ? "text-rose-300 hover:bg-rose-500/20"
                : "text-zinc-200 hover:bg-sky-500/20 hover:text-sky-200"
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <span className="w-4 h-4 flex items-center justify-center shrink-0 opacity-85">
                {item.icon}
              </span>
              <span className="truncate">{item.label}</span>
            </span>
            {item.shortcut && (
              <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                {item.shortcut}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
